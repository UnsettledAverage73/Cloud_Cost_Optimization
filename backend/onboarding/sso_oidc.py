"""
AWS IAM Identity Center (SSO OIDC) Device Authorization Flow Helper.
Supports:
1. Client registration + device authorization start (`sso-oidc`)
2. Token polling + AWS account/role enumeration (`sso-oidc` + `sso`)
3. Role STS credential issuance (`sso:GetRoleCredentials`)
"""

import logging
from typing import Any, Dict, List
import boto3
from botocore import UNSIGNED
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

logger = logging.getLogger("cloudpulse.onboarding.sso_oidc")

UNSIGNED_SSO_CONFIG = Config(
    signature_version=UNSIGNED,
    connect_timeout=5,
    read_timeout=10,
    retries={"max_attempts": 1, "mode": "standard"},
)


class SSOOIDCError(Exception):
    """Structured error raised by IAM Identity Center OIDC operations."""

    def __init__(self, message: str, status_code: int = 400, error_code: str = "SSOError"):
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.error_code = error_code


def _unsigned_client(service_name: str, sso_region: str):
    return boto3.client(
        service_name,
        region_name=(sso_region or "us-east-1").strip(),
        config=UNSIGNED_SSO_CONFIG,
    )


def start_sso_device_authorization(
    sso_start_url: str,
    sso_region: str = "us-east-1",
    client_name: str = "CloudPulseFinOps",
) -> Dict[str, Any]:
    """
    Registers a public OIDC client with AWS IAM Identity Center and initiates
    the OAuth 2.0 Device Authorization Grant flow.
    """
    clean_url = (sso_start_url or "").strip()
    clean_region = (sso_region or "us-east-1").strip()
    if not clean_url or not (clean_url.startswith("https://") or clean_url.startswith("http://")):
        raise SSOOIDCError(
            "A valid IAM Identity Center start URL is required (e.g. https://d-xxxxxxxxxx.awsapps.com/start).",
            status_code=400,
            error_code="InvalidStartUrl",
        )

    oidc = _unsigned_client("sso-oidc", clean_region)
    try:
        reg = oidc.register_client(
            clientName=client_name,
            clientType="public",
        )
        auth = oidc.start_device_authorization(
            clientId=reg["clientId"],
            clientSecret=reg["clientSecret"],
            startUrl=clean_url,
        )
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "SSOOIDCClientError")
        msg = exc.response.get("Error", {}).get("Message", str(exc))
        raise SSOOIDCError(
            f"IAM Identity Center start failed [{code}]: {msg}",
            status_code=400,
            error_code=code,
        )
    except BotoCoreError as exc:
        raise SSOOIDCError(f"IAM Identity Center connection error: {exc}", status_code=502, error_code="BotoCoreError")

    return {
        "status": "pending",
        "sso_start_url": clean_url,
        "sso_region": clean_region,
        "client_id": reg["clientId"],
        "client_secret": reg["clientSecret"],
        "device_code": auth["deviceCode"],
        "user_code": auth["userCode"],
        "verification_uri": auth.get("verificationUri"),
        "verification_uri_complete": auth.get("verificationUriComplete") or auth.get("verificationUri"),
        "expires_in": auth.get("expiresIn", 600),
        "interval": auth.get("interval", 5),
    }


def _list_sso_accounts_and_roles(sso_client, access_token: str) -> List[Dict[str, Any]]:
    accounts: List[Dict[str, Any]] = []
    next_token = None
    while True:
        kwargs: Dict[str, Any] = {"accessToken": access_token}
        if next_token:
            kwargs["nextToken"] = next_token
        resp = sso_client.list_accounts(**kwargs)
        for acct in resp.get("accountList", []):
            account_id = acct["accountId"]
            roles: List[str] = []
            role_next_token = None
            while True:
                role_kwargs: Dict[str, Any] = {
                    "accessToken": access_token,
                    "accountId": account_id,
                }
                if role_next_token:
                    role_kwargs["nextToken"] = role_next_token
                role_resp = sso_client.list_account_roles(**role_kwargs)
                roles.extend(
                    r["roleName"]
                    for r in role_resp.get("roleList", [])
                    if r.get("roleName")
                )
                role_next_token = role_resp.get("nextToken")
                if not role_next_token:
                    break

            accounts.append(
                {
                    "account_id": account_id,
                    "account_name": acct.get("accountName") or account_id,
                    "email_address": acct.get("emailAddress"),
                    "roles": roles,
                }
            )
        next_token = resp.get("nextToken")
        if not next_token:
            break
    return accounts


def poll_sso_device_token(
    client_id: str,
    client_secret: str,
    device_code: str,
    sso_region: str = "us-east-1",
) -> Dict[str, Any]:
    """
    Polls `sso-oidc:CreateToken` for device authorization completion.
    When authorized, enumerates accessible AWS accounts and permission set roles.
    """
    clean_region = (sso_region or "us-east-1").strip()
    if not (client_id and client_secret and device_code):
        raise SSOOIDCError("client_id, client_secret, and device_code are required.", status_code=400)

    oidc = _unsigned_client("sso-oidc", clean_region)
    try:
        token_resp = oidc.create_token(
            clientId=client_id,
            clientSecret=client_secret,
            grantType="urn:ietf:params:oauth:grant-type:device_code",
            deviceCode=device_code,
        )
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "SSOOIDCError")
        msg = exc.response.get("Error", {}).get("Message", str(exc))
        if code == "AuthorizationPendingException":
            return {"status": "authorization_pending", "authorized": False, "accounts": []}
        if code == "SlowDownException":
            return {"status": "slow_down", "authorized": False, "accounts": []}
        if code == "ExpiredTokenException":
            raise SSOOIDCError(
                "SSO device authorization expired. Restart IAM Identity Center sign-in.",
                status_code=400,
                error_code=code,
            )
        if code == "AccessDeniedException":
            raise SSOOIDCError("SSO authorization was denied.", status_code=403, error_code=code)
        raise SSOOIDCError(f"SSO token exchange failed [{code}]: {msg}", status_code=400, error_code=code)
    except BotoCoreError as exc:
        raise SSOOIDCError(f"SSO token polling connection error: {exc}", status_code=502, error_code="BotoCoreError")

    access_token = token_resp.get("accessToken")
    if not access_token:
        raise SSOOIDCError("IAM Identity Center did not return an access token.", status_code=502)

    sso_client = _unsigned_client("sso", clean_region)
    try:
        accounts = _list_sso_accounts_and_roles(sso_client, access_token)
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "SSOError")
        msg = exc.response.get("Error", {}).get("Message", str(exc))
        raise SSOOIDCError(
            f"Authorized SSO token, but failed to list AWS accounts [{code}]: {msg}",
            status_code=403 if "AccessDenied" in code else 400,
            error_code=code,
        )
    except BotoCoreError as exc:
        raise SSOOIDCError(f"SSO account listing error: {exc}", status_code=502, error_code="BotoCoreError")

    return {
        "status": "authorized",
        "authorized": True,
        "access_token": access_token,
        "expires_in": token_resp.get("expiresIn", 3600),
        "sso_region": clean_region,
        "accounts": accounts,
    }


def fetch_sso_role_credentials(
    access_token: str,
    account_id: str,
    role_name: str,
    sso_region: str = "us-east-1",
) -> Dict[str, Any]:
    """
    Exchanges an authorized IAM Identity Center access token for temporary STS credentials
    via `sso:GetRoleCredentials`.
    """
    clean_region = (sso_region or "us-east-1").strip()
    if not (access_token and account_id and role_name):
        raise SSOOIDCError("access_token, account_id, and role_name are required.", status_code=400)

    sso_client = _unsigned_client("sso", clean_region)
    try:
        resp = sso_client.get_role_credentials(
            roleName=role_name,
            accountId=account_id,
            accessToken=access_token,
        )
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "SSOError")
        msg = exc.response.get("Error", {}).get("Message", str(exc))
        status_code = 401 if code in {"UnauthorizedException", "ExpiredTokenException"} else 403 if "AccessDenied" in code else 400
        raise SSOOIDCError(
            f"Failed to retrieve SSO role credentials [{code}]: {msg}",
            status_code=status_code,
            error_code=code,
        )
    except BotoCoreError as exc:
        raise SSOOIDCError(f"SSO role credentials connection error: {exc}", status_code=502, error_code="BotoCoreError")

    role_creds = resp.get("roleCredentials") or {}
    if not (role_creds.get("accessKeyId") and role_creds.get("secretAccessKey") and role_creds.get("sessionToken")):
        raise SSOOIDCError("SSO did not return complete temporary STS credentials.", status_code=502)

    return {
        "access_key": role_creds["accessKeyId"],
        "secret_key": role_creds["secretAccessKey"],
        "session_token": role_creds["sessionToken"],
        "expiration": role_creds.get("expiration"),
    }
