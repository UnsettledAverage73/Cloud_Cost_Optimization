"""
CloudPulse Envelope Encryption & Secret Vault
Encrypts sensitive cloud credentials and tokens before persistence so plaintext
secrets are never written to disk state files or database text columns.
"""

import base64
import hashlib
import logging
import os
from typing import Any, Dict, Iterable, Optional

from cryptography.fernet import Fernet, InvalidToken

logger = logging.getLogger("cloudpulse.core.secrets")

ENCRYPTED_PREFIX = "enc:v1:"
SENSITIVE_CREDENTIAL_FIELDS = ("access_key", "secret_key", "session_token", "external_id")


def _derive_fernet_key(raw_secret: str) -> bytes:
    """Derives a URL-safe 32-byte Fernet key deterministically from configured secret material."""
    digest = hashlib.sha256(raw_secret.encode("utf-8")).digest()
    return base64.urlsafe_b64encode(digest)


class SecretVault:
    """
    Encrypts and decrypts secret fields using Fernet envelope encryption,
    with optional AWS KMS data-key wrapping when CLOUDPULSE_KMS_KEY_ID is configured.
    """

    def __init__(
        self,
        encryption_key: Optional[str] = None,
        secret_key: Optional[str] = None,
        kms_key_id: Optional[str] = None,
    ):
        self.kms_key_id = kms_key_id or os.getenv("CLOUDPULSE_KMS_KEY_ID")
        self._fernet = self._build_fernet(encryption_key, secret_key)

    def _build_fernet(
        self,
        encryption_key: Optional[str],
        secret_key: Optional[str],
    ) -> Fernet:
        explicit_key = (encryption_key or os.getenv("CLOUDPULSE_ENCRYPTION_KEY") or "").strip()
        if explicit_key:
            try:
                return Fernet(explicit_key.encode("utf-8"))
            except Exception:
                return Fernet(_derive_fernet_key(explicit_key))

        fallback_secret = (
            secret_key
            or os.getenv("SECRET_KEY")
            or "cloudpulse-dev-secret-change-in-prod"
        )
        return Fernet(_derive_fernet_key(f"cloudpulse-vault:{fallback_secret}"))

    def encrypt_value(self, plaintext: Optional[str]) -> Optional[str]:
        """Encrypts a non-empty string if not already encrypted."""
        if plaintext is None:
            return None
        val = str(plaintext)
        if not val:
            return val
        if val.startswith(ENCRYPTED_PREFIX):
            return val

        if self.kms_key_id:
            try:
                import boto3

                kms = boto3.client("kms")
                resp = kms.encrypt(KeyId=self.kms_key_id, Plaintext=val.encode("utf-8"))
                blob = base64.urlsafe_b64encode(resp["CiphertextBlob"]).decode("ascii")
                return f"enc:kms:{blob}"
            except Exception as exc:
                logger.warning(f"KMS encryption unavailable, falling back to local Fernet vault: {exc}")

        token = self._fernet.encrypt(val.encode("utf-8")).decode("ascii")
        return f"{ENCRYPTED_PREFIX}{token}"

    def decrypt_value(self, stored: Optional[str]) -> Optional[str]:
        """Decrypts an encrypted secret value or returns legacy plaintext transparently."""
        if stored is None:
            return None
        val = str(stored)
        if not val:
            return val

        if val.startswith("enc:kms:"):
            try:
                import boto3

                kms = boto3.client("kms")
                raw = base64.urlsafe_b64decode(val[len("enc:kms:"):].encode("ascii"))
                resp = kms.decrypt(CiphertextBlob=raw)
                return resp["Plaintext"].decode("utf-8")
            except Exception as exc:
                logger.error(f"Failed to decrypt KMS secret: {exc}")
                return ""

        if val.startswith(ENCRYPTED_PREFIX):
            token = val[len(ENCRYPTED_PREFIX):].encode("ascii")
            try:
                return self._fernet.decrypt(token).decode("utf-8")
            except InvalidToken:
                logger.error("Failed to decrypt vault secret with current key.")
                return ""

        # Legacy unencrypted string on disk
        return val

    def encrypt_dict_fields(
        self,
        record: Dict[str, Any],
        fields: Iterable[str] = SENSITIVE_CREDENTIAL_FIELDS,
    ) -> Dict[str, Any]:
        """Returns a shallow copy of record with sensitive fields encrypted."""
        cloned = dict(record)
        for field in fields:
            if cloned.get(field):
                cloned[field] = self.encrypt_value(cloned[field])
        return cloned

    def decrypt_dict_fields(
        self,
        record: Dict[str, Any],
        fields: Iterable[str] = SENSITIVE_CREDENTIAL_FIELDS,
    ) -> Dict[str, Any]:
        """Returns a shallow copy of record with sensitive fields decrypted."""
        cloned = dict(record)
        for field in fields:
            if cloned.get(field):
                cloned[field] = self.decrypt_value(cloned[field])
        return cloned


secret_vault = SecretVault()
