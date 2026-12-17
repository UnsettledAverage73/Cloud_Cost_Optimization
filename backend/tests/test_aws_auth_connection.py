"""
Unit & API tests for AWS authentication methods, STS validation,
Cross-Account AssumeRole, IAM Identity Center (SSO OIDC), CloudFormation permissions,
and zero uncached Cost Explorer calls in _frontend_spend.
"""

from datetime import datetime, timezone, timedelta
from unittest.mock import MagicMock, patch
import pytest
from botocore.exceptions import ClientError
from fastapi.testclient import TestClient

try:
    from main import app
    from schemas import CloudConnectRequest
    from microservices import shared_state
    from onboarding.assume_role import CrossAccountRoleManager
    from onboarding.cloudformation import (
        DEFAULT_PLACEHOLDER_SAAS_ACCOUNT_ID,
        generate_cloudformation_yaml,
        get_onboarding_package,
        get_saas_account_id,
    )
except ImportError:
    from backend.main import app
    from backend.schemas import CloudConnectRequest
    from backend.microservices import shared_state
    from backend.onboarding.assume_role import CrossAccountRoleManager
    from backend.onboarding.cloudformation import (
        DEFAULT_PLACEHOLDER_SAAS_ACCOUNT_ID,
        generate_cloudformation_yaml,
        get_onboarding_package,
        get_saas_account_id,
    )

client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_shared_auth_state(tmp_path, monkeypatch):
    """Isolates shared_state persistence, AWS env vars, and in-memory globals per test."""
    for env_var in (
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_SESSION_TOKEN",
        "CLOUDPULSE_BASE_AWS_ACCESS_KEY_ID",
        "CLOUDPULSE_BASE_AWS_SECRET_ACCESS_KEY",
        "CLOUDPULSE_BASE_AWS_SESSION_TOKEN",
    ):
        monkeypatch.delenv(env_var, raising=False)
    monkeypatch.setattr(shared_state, "STATE_FILE", tmp_path / ".cloudpulse_state.json")
    shared_state.active_credentials.clear()
    shared_state.connected_accounts.clear()
    shared_state.is_demo_mode = False
    shared_state.last_live_error = ""
    shared_state._last_live_refresh_time = 0.0
    shared_state.role_manager._credential_cache.clear()
    db = shared_state._db()
    db["nodes"] = []
    db["daily_spend"] = []
    db["spend"] = []
    yield
    shared_state.active_credentials.clear()
    shared_state.connected_accounts.clear()
    shared_state.is_demo_mode = False
    shared_state.role_manager._credential_cache.clear()


def _make_client_error(code: str, message: str) -> ClientError:
    return ClientError(
        {"Error": {"Code": code, "Message": message}},
        "TestOperation",
    )


def test_connect_builder_id_returns_400_with_actionable_guidance():
    res = client.post(
        "/api/v1/connect-cloud",
        json={
            "provider": "AWS",
            "account_name": "Personal Builder ID",
            "auth_method": "builder_id",
            "region": "us-east-1",
        },
    )
    assert res.status_code == 400
    detail = res.json()["detail"]
    assert "AWS Builder ID" in detail
    assert "Free Tier" in detail or "IAM Identity Center" in detail
    assert not shared_state.active_credentials


def test_connect_invalid_keys_fails_sts_before_saving():
    mock_session = MagicMock()
    mock_sts = MagicMock()
    mock_sts.get_caller_identity.side_effect = _make_client_error(
        "InvalidClientTokenId",
        "The security token included in the request is invalid.",
    )
    mock_session.client.return_value = mock_sts

    with patch("microservices.fleet_service._build_session_from_credentials", return_value=mock_session):
        res = client.post(
            "/api/v1/connect-cloud",
            json={
                "provider": "AWS",
                "account_name": "Bad Keys Account",
                "auth_method": "keys",
                "access_key": "AKIAINVALIDKEY000001",
                "secret_key": "invalid-secret-key-0000000001",
                "region": "us-east-1",
            },
        )

    assert res.status_code == 401
    assert "InvalidClientTokenId" in res.json()["detail"]
    assert "default" not in shared_state.active_credentials
    assert len(shared_state.connected_accounts) == 0


def test_connect_learner_lab_requires_non_empty_session_token():
    res = client.post(
        "/api/v1/connect-cloud",
        json={
            "provider": "AWS",
            "account_name": "Learner Lab Missing Token",
            "auth_method": "learner_lab",
            "access_key": "ASIA1234567890123456",
            "secret_key": "secret-key-value-1234567890",
            "session_token": "   ",
            "region": "us-east-1",
        },
    )
    assert res.status_code == 400
    assert "session_token" in res.json()["detail"]
    assert "default" not in shared_state.active_credentials


def test_connect_keys_valid_sts_masks_secrets_in_response_and_state():
    mock_session = MagicMock()
    mock_sts = MagicMock()
    mock_sts.get_caller_identity.return_value = {
        "Account": "111122223333",
        "Arn": "arn:aws:iam::111122223333:user/finops-readonly",
        "UserId": "AIDA1234567890",
    }
    mock_session.client.return_value = mock_sts

    with patch("microservices.fleet_service._build_session_from_credentials", return_value=mock_session), \
         patch("microservices.fleet_service._refresh_live_aws_state", return_value=True):
        res = client.post(
            "/api/v1/connect-cloud",
            json={
                "provider": "AWS",
                "account_name": "Free Tier ReadOnly",
                "auth_method": "keys",
                "access_key": "AKIAIOSFODNN7EXAMPLE",
                "secret_key": "super-secret-value-never-expose",
                "region": "us-east-1",
                "free_tier_safe_mode": True,
                "include_all_regions": True,
                "enable_cost_explorer": False,
            },
        )

    assert res.status_code == 200
    body = res.json()
    assert body["aws_account_id"] == "111122223333"
    conn = body["connection"]
    assert conn["connected"] is True
    assert conn["access_key_last4"] == "MPLE"
    assert conn["secret_key_present"] is True
    assert "secret_key" not in conn
    assert "session_token" not in conn
    assert "super-secret-value-never-expose" not in res.text

    state_res = client.get("/api/v1/connect-cloud/state")
    assert state_res.status_code == 200
    state_body = state_res.json()
    assert "super-secret-value-never-expose" not in state_res.text
    assert state_body["connected_accounts"][0]["access_key_last4"] == "MPLE"
    assert "secret_key" not in state_body["connected_accounts"][0]
    assert "session_token" not in state_body["connected_accounts"][0]


def test_iam_role_assume_role_with_external_id_and_account_switch():
    mock_base_sts = MagicMock()
    mock_base_sts.assume_role.return_value = {
        "Credentials": {
            "AccessKeyId": "ASIATEMPKEY123456789",
            "SecretAccessKey": "temp-secret-key-abcdefg",
            "SessionToken": "temp-session-token-xyz",
            "Expiration": datetime.now(timezone.utc) + timedelta(hours=1),
        }
    }

    mock_assumed_sts = MagicMock()
    mock_assumed_sts.get_caller_identity.return_value = {
        "Account": "444455556666",
        "Arn": "arn:aws:sts::444455556666:assumed-role/CloudPulseFinOpsRole/CloudPulseFinOpsSession",
        "UserId": "AROA123:CloudPulseFinOpsSession",
    }

    def fake_boto3_client(service_name, **kwargs):
        if service_name == "sts":
            return mock_base_sts
        return MagicMock()

    mock_assumed_session = MagicMock()
    mock_assumed_session.region_name = "us-west-2"
    mock_assumed_session.client.return_value = mock_assumed_sts

    with patch("onboarding.assume_role.boto3.client", side_effect=fake_boto3_client), \
         patch("onboarding.assume_role.boto3.Session", return_value=mock_assumed_session), \
         patch("microservices.fleet_service._refresh_live_aws_state", return_value=True):
        res = client.post(
            "/api/v1/connect-cloud",
            json={
                "provider": "AWS",
                "account_name": "Free Tier Role Account",
                "auth_method": "iam_role",
                "role_arn": "arn:aws:iam::444455556666:role/CloudPulseFinOpsRole",
                "external_id": "cp-ext-123456",
                "region": "us-west-2",
            },
        )

    assert res.status_code == 200
    mock_base_sts.assume_role.assert_called_once()
    call_kwargs = mock_base_sts.assume_role.call_args.kwargs
    assert call_kwargs["RoleArn"] == "arn:aws:iam::444455556666:role/CloudPulseFinOpsRole"
    assert call_kwargs["ExternalId"] == "cp-ext-123456"

    # Second call should use cached temporary credentials
    cached_creds = shared_state.role_manager.get_assumed_credentials(
        role_arn="arn:aws:iam::444455556666:role/CloudPulseFinOpsRole",
        external_id="cp-ext-123456",
    )
    assert cached_creds["aws_access_key_id"] == "ASIATEMPKEY123456789"
    assert mock_base_sts.assume_role.call_count == 1

    # Switch to saved iam_role account WITHOUT static access_key/secret_key
    with patch("microservices.fleet_service._refresh_live_aws_state", return_value=True):
        switch_res = client.post(
            "/api/v1/connect-cloud/switch",
            json={
                "provider": "AWS",
                "account_name": "Free Tier Role Account",
                "region": "us-west-2",
                "role_arn": "arn:aws:iam::444455556666:role/CloudPulseFinOpsRole",
            },
        )
    assert switch_res.status_code == 200
    assert switch_res.json()["matched_account"]["auth_method"] == "iam_role"


def test_sso_oidc_start_poll_and_connect_flow():
    mock_oidc_client = MagicMock()
    mock_oidc_client.register_client.return_value = {
        "clientId": "oidc-client-123",
        "clientSecret": "oidc-secret-456",
    }
    mock_oidc_client.start_device_authorization.return_value = {
        "deviceCode": "dev-code-789",
        "userCode": "ABCD-EFGH",
        "verificationUri": "https://device.sso.us-east-1.amazonaws.com/",
        "verificationUriComplete": "https://device.sso.us-east-1.amazonaws.com/?user_code=ABCD-EFGH",
        "expiresIn": 600,
        "interval": 5,
    }
    mock_oidc_client.create_token.side_effect = [
        _make_client_error("AuthorizationPendingException", "Pending user authorization"),
        {"accessToken": "sso-access-token-xyz", "expiresIn": 3600},
    ]

    mock_sso_client = MagicMock()
    mock_sso_client.list_accounts.return_value = {
        "accountList": [
            {
                "accountId": "777788889999",
                "accountName": "Sandbox Free Tier",
                "emailAddress": "dev@example.com",
            }
        ]
    }
    mock_sso_client.list_account_roles.return_value = {
        "roleList": [{"roleName": "ReadOnlyAccess", "accountId": "777788889999"}]
    }
    mock_sso_client.get_role_credentials.return_value = {
        "roleCredentials": {
            "accessKeyId": "ASIASSOACCESSKEY1234",
            "secretAccessKey": "sso-temp-secret-key-567890",
            "sessionToken": "sso-temp-session-token-abcdef",
            "expiration": 1893456000000,
        }
    }

    def fake_unsigned(service_name, sso_region):
        return mock_oidc_client if service_name == "sso-oidc" else mock_sso_client

    mock_sts = MagicMock()
    mock_sts.get_caller_identity.return_value = {
        "Account": "777788889999",
        "Arn": "arn:aws:sts::777788889999:assumed-role/AWSReservedSSO_ReadOnlyAccess/user",
        "UserId": "AROA999:user",
    }
    mock_session = MagicMock()
    mock_session.region_name = "us-east-1"
    mock_session.client.return_value = mock_sts

    with patch("onboarding.sso_oidc._unsigned_client", side_effect=fake_unsigned):
        start_res = client.post(
            "/api/v1/connect-cloud/sso/start",
            json={"sso_start_url": "https://d-1234567890.awsapps.com/start", "sso_region": "us-east-1"},
        )
        assert start_res.status_code == 200
        start_data = start_res.json()
        assert start_data["user_code"] == "ABCD-EFGH"

        pending_res = client.post(
            "/api/v1/connect-cloud/sso/poll",
            json={
                "client_id": start_data["client_id"],
                "client_secret": start_data["client_secret"],
                "device_code": start_data["device_code"],
                "sso_region": "us-east-1",
            },
        )
        assert pending_res.status_code == 200
        assert pending_res.json()["status"] == "authorization_pending"

        auth_res = client.post(
            "/api/v1/connect-cloud/sso/poll",
            json={
                "client_id": start_data["client_id"],
                "client_secret": start_data["client_secret"],
                "device_code": start_data["device_code"],
                "sso_region": "us-east-1",
            },
        )
        assert auth_res.status_code == 200
        auth_data = auth_res.json()
        assert auth_data["authorized"] is True
        assert auth_data["accounts"][0]["account_id"] == "777788889999"

    with patch("onboarding.sso_oidc._unsigned_client", side_effect=fake_unsigned), \
         patch("microservices.fleet_service._build_session_from_credentials", return_value=mock_session), \
         patch("microservices.fleet_service._refresh_live_aws_state", return_value=True):
        connect_res = client.post(
            "/api/v1/connect-cloud/sso/connect",
            json={
                "account_name": "Sandbox Free Tier",
                "access_token": auth_data["access_token"],
                "account_id": "777788889999",
                "role_name": "ReadOnlyAccess",
                "sso_start_url": "https://d-1234567890.awsapps.com/start",
                "sso_region": "us-east-1",
                "region": "us-east-1",
            },
        )

    assert connect_res.status_code == 200
    conn = connect_res.json()["connection"]
    assert conn["auth_method"] == "sso"
    assert conn["sso_account_id"] == "777788889999"
    assert conn["sso_role_name"] == "ReadOnlyAccess"
    assert conn["session_token_present"] is True
    assert "sso-temp-session-token-abcdef" not in connect_res.text

    # Ensure SSO account can be re-activated without static keys
    with patch("microservices.fleet_service._refresh_live_aws_state", return_value=True):
        sw_res = client.post(
            "/api/v1/connect-cloud/switch",
            json={
                "provider": "AWS",
                "account_name": "Sandbox Free Tier",
                "region": "us-east-1",
                "access_key_last4": "1234",
            },
        )
    assert sw_res.status_code == 200


def test_frontend_spend_uses_cached_daily_spend_never_calls_ce():
    mock_session = MagicMock()
    mock_ce_client = MagicMock()
    mock_session.client.return_value = mock_ce_client

    shared_state._save_active_credentials(
        CloudConnectRequest(
            provider="AWS",
            account_name="Cached Spend Account",
            auth_method="keys",
            access_key="AKIA1234567890ABCDEF",
            secret_key="secret-1234567890-abcdefgh",
            region="us-east-1",
        )
    )
    db = shared_state._db()
    db["nodes"] = [{"instance_id": "i-1", "state": "running"}]
    db["daily_spend"] = [
        {"date": "2026-12-15", "amount": 1.25},
        {"date": "2026-12-16", "amount": 2.50},
    ]
    shared_state._last_live_refresh_time = 9999999999.0  # fresh cache

    with patch("microservices.shared_state._build_aws_session", return_value=mock_session):
        rows = shared_state._frontend_spend()

    assert rows == [
        {"day": "2026-12-15", "aws": 1.25, "gcp": 0.0, "azure": 0.0},
        {"day": "2026-12-16", "aws": 2.5, "gcp": 0.0, "azure": 0.0},
    ]
    mock_session.client.assert_not_called()
    mock_ce_client.get_cost_and_usage.assert_not_called()


def test_refresh_live_aws_state_stores_free_tier_and_complete_inventory():
    mock_session = MagicMock()
    mock_session.region_name = "us-east-1"

    class FakeExtendedOrchestrator:
        def __init__(
            self,
            session,
            region=None,
            include_all_regions=True,
            free_tier_safe_mode=True,
            enable_cost_explorer=False,
        ):
            self.kwargs = {
                "include_all_regions": include_all_regions,
                "free_tier_safe_mode": free_tier_safe_mode,
                "enable_cost_explorer": enable_cost_explorer,
            }

        def execute_full_pipeline(self):
            return {
                "metadata": {"region": "us-east-1", "cost_explorer_skipped_for_free_tier": True},
                "nodes": [{"instance_id": "i-free1", "state": "running", "cost": 0.0}],
                "ebs_volumes": [],
                "ebs_snapshots": [],
                "s3_buckets": [],
                "elastic_ips": [],
                "nat_gateways": [],
                "vpc_endpoints": [],
                "network_interfaces": [],
                "security_groups": [],
                "amis": [],
                "cloudwatch_log_groups": [],
                "daily_spend": [{"date": "2026-12-16", "amount": 0.0}],
                "service_breakdown": [],
                "summary": {"total_instances": 1},
                "free_tier_usage": [{"service": "AmazonEC2", "actual_usage": 100.0, "limit": 750.0}],
                "account_plan": {"accountPlanType": "FREE"},
                "budgets": [{"budget_name": "ZeroSpendBudget", "limit_amount": 0.01}],
                "universal_inventory": [{"arn": "arn:aws:lambda:us-east-1:123:function:fn"}],
                "lambda_functions": [{"function_name": "fn"}],
                "dynamodb_tables": [{"table_name": "tbl"}],
                "ecs_clusters": ["arn:aws:ecs:us-east-1:123:cluster/main"],
                "cloudfront_distributions": [],
                "route53_zones": [{"id": "/hostedzone/Z123", "name": "example.com."}],
                "scanned_regions": ["us-east-1", "us-west-2"],
                "service_errors": [],
            }

    shared_state._save_active_credentials(
        CloudConnectRequest(
            provider="AWS",
            account_name="Free Tier Account",
            auth_method="keys",
            access_key="AKIA1234567890ABCDEF",
            secret_key="secret-1234567890-abcdefgh",
            region="us-east-1",
            free_tier_safe_mode=True,
            include_all_regions=True,
            enable_cost_explorer=False,
        )
    )

    with patch("microservices.shared_state._build_aws_session", return_value=mock_session), \
         patch("microservices.shared_state.AWSDataIngestionOrchestrator", FakeExtendedOrchestrator):
        ok = shared_state._refresh_live_aws_state(force=True)

    assert ok is True
    db = shared_state._db()
    assert db["free_tier_usage"][0]["service"] == "AmazonEC2"
    assert db["account_plan"] == {"accountPlanType": "FREE"}
    assert db["budgets"][0]["budget_name"] == "ZeroSpendBudget"
    assert len(db["universal_inventory"]) == 1
    assert db["lambda_functions"][0]["function_name"] == "fn"
    assert db["dynamodb_tables"][0]["table_name"] == "tbl"
    assert len(db["ecs_clusters"]) == 1
    assert db["cloudfront_distributions"] == []
    assert db["route53_zones"][0]["name"] == "example.com."
    assert db["scanned_regions"] == ["us-east-1", "us-west-2"]
    assert db["service_errors"] == []


def test_cloudformation_template_includes_free_tier_safe_permissions_and_saas_account(monkeypatch):
    monkeypatch.setenv("CLOUDPULSE_SAAS_ACCOUNT_ID", "999888777666")
    assert get_saas_account_id() == "999888777666"

    pkg = get_onboarding_package(org_id="org-1", external_id="cp-custom-ext")
    assert pkg["saas_account_id"] == "999888777666"
    assert pkg["saas_account_configured"] is True
    assert pkg["external_id"] == "cp-custom-ext"

    yaml_text = generate_cloudformation_yaml(external_id="cp-custom-ext")
    for perm in [
        "freetier:Get*",
        "budgets:DescribeBudgets",
        "tag:GetResources",
        "resource-explorer-2:Search",
        "resource-explorer-2:List*",
        "ec2:DescribeRegions",
        "lambda:List*",
        "dynamodb:List*",
        "ecs:List*",
        "cloudfront:List*",
        "route53:List*",
    ]:
        assert perm in yaml_text

    monkeypatch.setenv("CLOUDPULSE_SAAS_ACCOUNT_ID", "invalid-acct")
    assert get_saas_account_id() == DEFAULT_PLACEHOLDER_SAAS_ACCOUNT_ID


def test_connect_capabilities_endpoint():
    res = client.get("/api/v1/connect-cloud/capabilities")
    assert res.status_code == 200
    data = res.json()
    method_ids = {m["id"] for m in data["auth_methods"]}
    assert {"iam_role", "sso", "keys", "learner_lab", "builder_id"}.issubset(method_ids)
    assert data["defaults"]["free_tier_safe_mode"] is True
    assert data["defaults"]["enable_cost_explorer"] is False
