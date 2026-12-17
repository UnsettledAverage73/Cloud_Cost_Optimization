import os
import boto3
import time
import logging
from typing import Dict, Any, Optional
from botocore.exceptions import BotoCoreError, ClientError, NoCredentialsError

logger = logging.getLogger("cloudpulse.onboarding.assume_role")


class CrossAccountRoleManager:
    """
    Enterprise-grade AWS Cross-Account AssumeRole manager with ExternalId validation,
    session caching, and automatic credential refresh.
    Prevents the Confused Deputy problem.
    """
    def __init__(self, default_session_duration: int = 3600):
        self.session_duration = default_session_duration
        self._credential_cache: Dict[str, Dict[str, Any]] = {}

    def _resolve_sts_client(
        self,
        base_session: Optional[boto3.Session] = None,
        region_name: Optional[str] = None,
    ):
        if base_session is not None:
            return base_session.client("sts", region_name=region_name) if region_name else base_session.client("sts")

        base_ak = os.environ.get("CLOUDPULSE_BASE_AWS_ACCESS_KEY_ID")
        base_sk = os.environ.get("CLOUDPULSE_BASE_AWS_SECRET_ACCESS_KEY")
        base_token = os.environ.get("CLOUDPULSE_BASE_AWS_SESSION_TOKEN")
        if base_ak and base_sk:
            session = boto3.Session(
                aws_access_key_id=base_ak,
                aws_secret_access_key=base_sk,
                aws_session_token=base_token,
                region_name=region_name or os.environ.get("AWS_DEFAULT_REGION", "us-east-1"),
            )
            return session.client("sts")

        return boto3.client("sts", region_name=region_name) if region_name else boto3.client("sts")

    def get_assumed_credentials(
        self,
        role_arn: str,
        external_id: Optional[str] = None,
        session_name: str = "CloudPulseFinOpsSession",
        force_refresh: bool = False,
        base_session: Optional[boto3.Session] = None,
        region_name: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Assumes the customer IAM role using optional ExternalId.
        Caches temporary credentials until 5 minutes prior to expiration.
        """
        clean_role_arn = (role_arn or "").strip()
        if not clean_role_arn:
            raise ValueError("role_arn is required for cross-account AssumeRole.")

        clean_external_id = (external_id or "").strip() or None
        cache_key = f"{clean_role_arn}::{clean_external_id or ''}"
        now = time.time()

        if not force_refresh and cache_key in self._credential_cache:
            cached = self._credential_cache[cache_key]
            # Refresh if within 300 seconds of expiry
            if cached["expiration_timestamp"] > now + 300:
                return cached["credentials"]

        logger.info(f"Assuming role {clean_role_arn} with ExternalId security validation...")
        sts_client = self._resolve_sts_client(base_session=base_session, region_name=region_name)

        assume_kwargs: Dict[str, Any] = {
            "RoleArn": clean_role_arn,
            "RoleSessionName": session_name,
            "DurationSeconds": self.session_duration,
        }
        if clean_external_id:
            assume_kwargs["ExternalId"] = clean_external_id

        try:
            response = sts_client.assume_role(**assume_kwargs)

            creds = response["Credentials"]
            expiration_raw = creds["Expiration"]
            expiration = expiration_raw.timestamp() if hasattr(expiration_raw, "timestamp") else float(expiration_raw)

            clean_creds = {
                "aws_access_key_id": creds["AccessKeyId"],
                "aws_secret_access_key": creds["SecretAccessKey"],
                "aws_session_token": creds["SessionToken"],
            }

            self._credential_cache[cache_key] = {
                "credentials": clean_creds,
                "expiration_timestamp": expiration,
            }

            return clean_creds

        except ClientError as e:
            error_code = e.response.get("Error", {}).get("Code", "Unknown")
            error_msg = e.response.get("Error", {}).get("Message", str(e))
            logger.error(f"Failed to assume role {clean_role_arn}: [{error_code}] {error_msg}")
            raise PermissionError(f"Cross-account AssumeRole failed: [{error_code}] {error_msg}")
        except NoCredentialsError:
            logger.error(f"Failed to assume role {clean_role_arn}: missing base AWS credentials")
            raise PermissionError(
                "Cross-account AssumeRole requires base AWS credentials on the CloudPulse host "
                "(set AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY, CLOUDPULSE_BASE_AWS_ACCESS_KEY_ID, "
                "an EC2/ECS instance role, or supply base IAM credentials alongside role_arn)."
            )
        except BotoCoreError as e:
            logger.error(f"Failed to assume role {clean_role_arn}: {e}")
            raise PermissionError(f"Cross-account AssumeRole failed: {e}")

    def create_boto3_session(
        self,
        role_arn: str,
        external_id: Optional[str] = None,
        region_name: str = "us-east-1",
        base_session: Optional[boto3.Session] = None,
    ) -> boto3.Session:
        """Returns a boto3.Session authenticated via the cross-account role."""
        creds = self.get_assumed_credentials(
            role_arn=role_arn,
            external_id=external_id,
            base_session=base_session,
            region_name=region_name,
        )
        return boto3.Session(
            aws_access_key_id=creds["aws_access_key_id"],
            aws_secret_access_key=creds["aws_secret_access_key"],
            aws_session_token=creds["aws_session_token"],
            region_name=region_name,
        )

    def validate_connection(
        self,
        role_arn: str,
        external_id: Optional[str] = None,
        region_name: str = "us-east-1",
        base_session: Optional[boto3.Session] = None,
    ) -> Dict[str, Any]:
        """
        Validates the IAM trust relationship by invoking sts:GetCallerIdentity.
        Returns account metadata or diagnostic error details.
        """
        try:
            session = self.create_boto3_session(
                role_arn=role_arn,
                external_id=external_id,
                region_name=region_name,
                base_session=base_session,
            )
            sts = session.client("sts")
            identity = sts.get_caller_identity()
            return {
                "valid": True,
                "target_account_id": identity["Account"],
                "caller_arn": identity["Arn"],
                "user_id": identity["UserId"],
                "error": None,
            }
        except Exception as e:
            logger.warning(f"Validation failed for role {role_arn}: {e}")
            return {
                "valid": False,
                "target_account_id": None,
                "caller_arn": None,
                "error": str(e),
            }
