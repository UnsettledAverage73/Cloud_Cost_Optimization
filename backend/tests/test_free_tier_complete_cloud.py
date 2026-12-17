"""
Tests for AWS Free Tier Collector, Universal Multi-Region Inventory Collector,
Cost Explorer safety gating, Orchestrator integration, and Analytics endpoints.
"""

from datetime import datetime, timezone
from unittest.mock import MagicMock, patch
import boto3
from botocore.exceptions import ClientError
from fastapi.testclient import TestClient

try:
    from collectors.freetier_collector import FreeTierCollector
    from collectors.universal_inventory_collector import UniversalInventoryCollector
    from collectors.orchestrator import AWSDataIngestionOrchestrator
    from main import app
except ImportError:
    from backend.collectors.freetier_collector import FreeTierCollector
    from backend.collectors.universal_inventory_collector import UniversalInventoryCollector
    from backend.collectors.orchestrator import AWSDataIngestionOrchestrator
    from backend.main import app


def _client_error(code: str, message: str, op: str = "Operation") -> ClientError:
    return ClientError({"Error": {"Code": code, "Message": message}}, op)


class _SimplePaginator:
    def __init__(self, pages):
        self._pages = pages

    def paginate(self, **kwargs):
        return iter(self._pages)


def _make_mock_session(region_clients=None):
    """
    Creates a mock boto3.Session where session.client(service, region_name=..., config=...)
    dispatches to a provided map or default empty MagicMock clients.
    """
    region_clients = region_clients or {}
    session = MagicMock(spec=boto3.Session)
    session.region_name = "us-east-1"

    def _client_factory(service_name, region_name=None, config=None):
        reg = region_name or "us-east-1"
        if (service_name, reg) in region_clients:
            return region_clients[(service_name, reg)]
        if service_name in region_clients:
            return region_clients[service_name]
        # Safe default mock client returning empty dicts / empty paginators
        m = MagicMock()
        m.get_paginator.side_effect = lambda op: _SimplePaginator([{}])
        m.describe_regions.return_value = {"Regions": [{"RegionName": "us-east-1"}]}
        m.describe_images.return_value = {"Images": []}
        m.describe_snapshots.return_value = {"Snapshots": []}
        m.describe_addresses.return_value = {"Addresses": []}
        m.list_buckets.return_value = {"Buckets": []}
        m.list_distributions.return_value = {"DistributionList": {"Items": [], "IsTruncated": False}}
        m.get_metric_statistics.return_value = {"Datapoints": []}
        return m

    session.client.side_effect = _client_factory
    return session


# =============================================================================
# 1. FreeTierCollector Tests
# =============================================================================

def test_freetier_collector_pagination_plan_and_budgets():
    ft_client = MagicMock()
    ft_client.get_paginator.return_value = _SimplePaginator([
        {
            "freeTierUsages": [
                {
                    "service": "AmazonEC2",
                    "operation": "RunInstances",
                    "usageType": "BoxUsage:t2.micro",
                    "region": "us-east-1",
                    "actualUsageAmount": 600.0,
                    "forecastedUsageAmount": 744.0,
                    "limit": 750.0,
                    "unit": "Hrs",
                    "description": "750 hours per month of t2.micro",
                    "freeTierType": "12MonthsFree",
                }
            ],
            "nextToken": "page-2",
        },
        {
            "freeTierUsages": [
                {
                    "service": "AmazonS3",
                    "operation": "TimedStorage-ByteHrs",
                    "usageType": "TimedStorage-ByteHrs",
                    "region": "global",
                    "actualUsageAmount": 5.5,
                    "forecastedUsageAmount": 6.0,
                    "limit": 5.0,
                    "unit": "GB-Mo",
                    "description": "5 GB Standard Storage",
                    "freeTierType": "12MonthsFree",
                }
            ],
        },
    ])
    ft_client.get_account_plan_state.return_value = {
        "accountId": "111122223333",
        "accountPlanType": "FREE",
        "accountPlanStatus": "ACTIVE",
        "accountPlanRemainingCredits": {"amount": 95.5, "unit": "USD"},
        "accountPlanExpirationDate": datetime(2027, 1, 1, tzinfo=timezone.utc),
    }

    sts_client = MagicMock()
    sts_client.get_caller_identity.return_value = {"Account": "111122223333"}

    budgets_client = MagicMock()
    budgets_client.get_paginator.return_value = _SimplePaginator([
        {
            "Budgets": [
                {
                    "BudgetName": "ZeroSpendAlert",
                    "BudgetType": "COST",
                    "TimeUnit": "MONTHLY",
                    "BudgetLimit": {"Amount": "1.0", "Unit": "USD"},
                    "CalculatedSpend": {
                        "ActualSpend": {"Amount": "0.25", "Unit": "USD"},
                        "ForecastedSpend": {"Amount": "0.50", "Unit": "USD"},
                    },
                    "HealthStatus": {"Status": "HEALTHY"},
                }
            ]
        }
    ])

    session = _make_mock_session({
        ("freetier", "us-east-1"): ft_client,
        ("sts", "us-east-1"): sts_client,
        ("budgets", "us-east-1"): budgets_client,
    })

    collector = FreeTierCollector(session, region="ap-south-1")
    result = collector.collect()

    assert result["service_errors"] == []
    assert len(result["free_tier_usage"]) == 2
    ec2_item = result["free_tier_usage"][0]
    assert ec2_item["service"] == "AmazonEC2"
    assert ec2_item["utilization_pct"] == 80.0
    assert ec2_item["is_near_limit"] is True
    assert ec2_item["is_exceeded"] is False
    assert ec2_item["free_tier_type"] == "12MonthsFree"

    s3_item = result["free_tier_usage"][1]
    assert s3_item["utilization_pct"] == 110.0
    assert s3_item["is_exceeded"] is True

    assert result["account_plan"]["plan_type"] == "FREE"
    assert result["account_plan"]["remaining_credits"]["amount"] == 95.5
    assert len(result["budgets"]) == 1
    assert result["budgets"][0]["budget_name"] == "ZeroSpendAlert"
    assert result["budgets"][0]["utilization_pct"] == 25.0
    assert result["summary"]["near_limit_count"] == 2
    assert result["summary"]["exceeded_count"] == 1


def test_freetier_collector_graceful_access_denied_and_unsupported():
    ft_client = MagicMock()
    ft_client.get_paginator.side_effect = _client_error("AccessDeniedException", "Not authorized for freetier", "GetFreeTierUsage")
    ft_client.get_account_plan_state.side_effect = _client_error("UnknownOperationException", "Unsupported operation", "GetAccountPlanState")

    sts_client = MagicMock()
    sts_client.get_caller_identity.return_value = {"Account": "111122223333"}

    budgets_client = MagicMock()
    budgets_client.get_paginator.side_effect = _client_error("AccessDeniedException", "Billing access disabled", "DescribeBudgets")

    session = _make_mock_session({
        ("freetier", "us-east-1"): ft_client,
        ("sts", "us-east-1"): sts_client,
        ("budgets", "us-east-1"): budgets_client,
    })

    result = FreeTierCollector(session, "us-west-2").collect()
    assert result["free_tier_usage"] == []
    assert result["account_plan"] is None
    assert result["budgets"] == []
    assert len(result["service_errors"]) == 3
    services = {e["service"] for e in result["service_errors"]}
    assert services == {"freetier", "budgets"}
    assert all(e["hint"] for e in result["service_errors"])


# =============================================================================
# 2. UniversalInventoryCollector Tests
# =============================================================================

def test_universal_inventory_multi_region_and_global():
    ec2_east = MagicMock()
    ec2_east.describe_regions.return_value = {
        "Regions": [
            {"RegionName": "us-east-1", "OptInStatus": "opt-in-not-required"},
            {"RegionName": "eu-west-1", "OptInStatus": "opted-in"},
        ]
    }

    rgt_east = MagicMock()
    rgt_east.get_paginator.return_value = _SimplePaginator([
        {
            "ResourceTagMappingList": [
                {
                    "ResourceARN": "arn:aws:sqs:us-east-1:111122223333:orders-queue",
                    "Tags": [{"Key": "Env", "Value": "prod"}],
                }
            ]
        }
    ])

    rgt_eu = MagicMock()
    rgt_eu.get_paginator.return_value = _SimplePaginator([
        {
            "ResourceTagMappingList": [
                {
                    "ResourceARN": "arn:aws:sns:eu-west-1:111122223333:alerts-topic",
                    "Tags": [{"Key": "Team", "Value": "finops"}],
                }
            ]
        }
    ])

    re2_east = MagicMock()
    re2_east.get_paginator.side_effect = _client_error("ResourceNotFoundException", "No default view exists", "Search")

    lambda_east = MagicMock()
    lambda_east.get_paginator.return_value = _SimplePaginator([
        {"Functions": [{"FunctionName": "billing-ingest", "Runtime": "python3.12", "MemorySize": 256}]}
    ])
    lambda_eu = MagicMock()
    lambda_eu.get_paginator.return_value = _SimplePaginator([{"Functions": []}])

    ddb_east = MagicMock()
    ddb_east.get_paginator.return_value = _SimplePaginator([{"TableNames": ["finops_locks"]}])
    ddb_eu = MagicMock()
    ddb_eu.get_paginator.return_value = _SimplePaginator([{"TableNames": ["eu_sessions"]}])

    ecs_east = MagicMock()
    ecs_east.get_paginator.return_value = _SimplePaginator([
        {"clusterArns": ["arn:aws:ecs:us-east-1:111122223333:cluster/core-api"]}
    ])
    ecs_eu = MagicMock()
    ecs_eu.get_paginator.return_value = _SimplePaginator([{"clusterArns": []}])

    cf_global = MagicMock()
    cf_global.get_paginator.return_value = _SimplePaginator([
        {"DistributionList": {"Items": [{"Id": "E12345CF", "DomainName": "d111.cloudfront.net", "Enabled": True}]}}
    ])

    r53_global = MagicMock()
    r53_global.get_paginator.return_value = _SimplePaginator([
        {"HostedZones": [{"Id": "/hostedzone/Z123", "Name": "cloudpulse.io.", "ResourceRecordSetCount": 5, "Config": {"PrivateZone": False}}]}
    ])

    session = _make_mock_session({
        ("ec2", "us-east-1"): ec2_east,
        ("resourcegroupstaggingapi", "us-east-1"): rgt_east,
        ("resourcegroupstaggingapi", "eu-west-1"): rgt_eu,
        ("resource-explorer-2", "us-east-1"): re2_east,
        ("lambda", "us-east-1"): lambda_east,
        ("lambda", "eu-west-1"): lambda_eu,
        ("dynamodb", "us-east-1"): ddb_east,
        ("dynamodb", "eu-west-1"): ddb_eu,
        ("ecs", "us-east-1"): ecs_east,
        ("ecs", "eu-west-1"): ecs_eu,
        ("cloudfront", "us-east-1"): cf_global,
        ("route53", "us-east-1"): r53_global,
    })

    collector = UniversalInventoryCollector(session, region="us-east-1", include_all_regions=True)
    res = collector.collect()

    assert res["scanned_regions"] == ["us-east-1", "eu-west-1"]
    assert len(res["universal_inventory"]) == 2
    assert {r["service"] for r in res["universal_inventory"]} == {"sqs", "sns"}
    assert len(res["lambda_functions"]) == 1
    assert res["lambda_functions"][0]["function_name"] == "billing-ingest"
    assert len(res["dynamodb_tables"]) == 2
    assert len(res["ecs_clusters"]) == 1
    assert res["ecs_clusters"][0]["cluster_name"] == "core-api"
    assert len(res["cloudfront_distributions"]) == 1
    assert len(res["route53_zones"]) == 1
    # Resource Explorer missing default view recorded non-fatally
    assert any(e["service"] == "resource-explorer-2" for e in res["service_errors"])


# =============================================================================
# 3. Orchestrator Multi-Region + Cost Explorer Safe Mode Tests
# =============================================================================

def test_orchestrator_skips_cost_explorer_in_free_tier_safe_mode():
    ce_client = MagicMock()
    ec2_client = MagicMock()
    ec2_client.describe_regions.return_value = {
        "Regions": [
            {"RegionName": "us-east-1"},
            {"RegionName": "us-west-2"},
        ]
    }
    ec2_client.get_paginator.return_value = _SimplePaginator([{}])
    ec2_client.describe_images.return_value = {"Images": []}
    ec2_client.describe_snapshots.return_value = {"Snapshots": []}
    ec2_client.describe_addresses.return_value = {"Addresses": []}

    session = _make_mock_session({
        ("ce", "us-east-1"): ce_client,
        ("ec2", "us-east-1"): ec2_client,
    })

    # Backward-compatible 2-arg instantiation defaults to free_tier_safe_mode=True, enable_cost_explorer=False
    orch = AWSDataIngestionOrchestrator(session, "us-east-1")
    result = orch.execute_full_pipeline()

    ce_client.get_cost_and_usage.assert_not_called()
    ce_client.get_rightsizing_recommendation.assert_not_called()
    assert result["metadata"]["cost_explorer_skipped_for_free_tier"] is True
    assert result["metadata"]["cost_explorer_enabled"] is False
    assert result["metadata"]["free_tier_safe_mode"] is True
    assert result["scanned_regions"] == ["us-east-1", "us-west-2"]
    for key in [
        "free_tier_usage",
        "account_plan",
        "budgets",
        "universal_inventory",
        "lambda_functions",
        "dynamodb_tables",
        "ecs_clusters",
        "cloudfront_distributions",
        "route53_zones",
        "scanned_regions",
        "service_errors",
    ]:
        assert key in result


def test_orchestrator_runs_cost_explorer_when_explicitly_enabled():
    ce_client = MagicMock()
    ce_client.get_cost_and_usage.return_value = {
        "ResultsByTime": [
            {
                "TimePeriod": {"Start": "2026-12-01"},
                "Total": {"UnblendedCost": {"Amount": "1.25", "Unit": "USD"}},
                "Groups": [
                    {"Keys": ["AmazonEC2"], "Metrics": {"UnblendedCost": {"Amount": "1.25"}}}
                ],
            }
        ]
    }
    ce_client.get_rightsizing_recommendation.return_value = {"RightsizingRecommendations": []}

    session = _make_mock_session({
        ("ce", "us-east-1"): ce_client,
    })

    orch = AWSDataIngestionOrchestrator(
        session,
        region="us-east-1",
        include_all_regions=False,
        free_tier_safe_mode=True,
        enable_cost_explorer=True,
    )
    result = orch.execute_full_pipeline()

    assert ce_client.get_cost_and_usage.call_count == 2
    assert result["metadata"]["cost_explorer_skipped_for_free_tier"] is False
    assert result["metadata"]["cost_explorer_enabled"] is True
    assert result["scanned_regions"] == ["us-east-1"]
    assert len(result["daily_spend"]) == 1
    assert len(result["service_breakdown"]) == 1


def test_orchestrator_never_uses_paid_cloudwatch_get_metric_data():
    cw_client = MagicMock()
    cw_client.get_metric_statistics.return_value = {"Datapoints": [{"Average": 12.0, "Maximum": 24.0}]}
    cw_client.get_paginator.return_value = _SimplePaginator([{}])

    ec2_client = MagicMock()
    ec2_client.describe_regions.return_value = {"Regions": [{"RegionName": "us-east-1"}]}
    ec2_client.get_paginator.side_effect = lambda op: (
        _SimplePaginator([
            {"Reservations": [{"Instances": [{"InstanceId": "i-ft1", "InstanceType": "t3.micro", "State": {"Name": "running"}}]}]}
        ])
        if op == "describe_instances"
        else _SimplePaginator([{}])
    )
    ec2_client.describe_images.return_value = {"Images": []}
    ec2_client.describe_snapshots.return_value = {"Snapshots": []}
    ec2_client.describe_addresses.return_value = {"Addresses": []}

    session = _make_mock_session({
        ("cloudwatch", "us-east-1"): cw_client,
        ("logs", "us-east-1"): cw_client,
        ("ec2", "us-east-1"): ec2_client,
    })

    orch = AWSDataIngestionOrchestrator(session, "us-east-1", include_all_regions=False)
    result = orch.execute_full_pipeline()

    assert len(result["instances"]) == 1
    cw_client.get_metric_statistics.assert_called()
    cw_client.get_metric_data.assert_not_called()


# =============================================================================
# 4. Analytics Endpoints Tests
# =============================================================================

def test_analytics_free_tier_and_complete_inventory_endpoints():
    client = TestClient(app)

    fake_db = {
        "nodes": [{"instance_id": "i-0abc123", "name": "free-tier-vm", "state": "running", "region": "us-east-1"}],
        "ebs_volumes": [{"volume_id": "vol-1", "size_gb": 8, "volume_type": "gp3", "is_orphaned": False}],
        "s3_buckets": [{"bucket_name": "my-ft-bucket", "region": "us-east-1"}],
        "rds_instances": [],
        "load_balancers": [],
        "nat_gateways": [],
        "free_tier_usage": [{"service": "AmazonEC2", "limit": 750.0, "actual_usage": 120.0, "utilization_pct": 16.0}],
        "account_plan": {"plan_type": "FREE", "plan_status": "ACTIVE"},
        "budgets": [{"budget_name": "ZeroSpend", "limit_amount": 1.0, "actual_spend": 0.0}],
        "scanned_regions": ["us-east-1", "us-west-2"],
        "universal_inventory": [{"arn": "arn:aws:sqs:us-east-1:111:q", "service": "sqs"}],
        "lambda_functions": [{"function_name": "fn-1", "region": "us-east-1"}],
        "dynamodb_tables": [{"table_name": "tbl-1", "region": "us-west-2"}],
        "ecs_clusters": [{"cluster_name": "cluster-1", "region": "us-east-1"}],
        "cloudfront_distributions": [{"distribution_id": "E123", "region": "global"}],
        "route53_zones": [{"hosted_zone_id": "/hostedzone/Z1", "name": "example.com."}],
        "service_errors": [{"service": "resource-explorer-2", "error_code": "ResourceNotFoundException"}],
        "summary": {"total_instances": 1, "scanned_regions_count": 2},
        "metadata": {
            "region": "us-east-1",
            "scanned_regions": ["us-east-1", "us-west-2"],
            "free_tier_safe_mode": True,
            "cost_explorer_enabled": False,
        },
    }

    with patch("microservices.analytics_service._ensure_live_aws_state") as mock_ensure, \
         patch("microservices.analytics_service._db", return_value=fake_db):
        res_ft = client.get("/api/v1/cloud/free-tier")
        assert res_ft.status_code == 200
        ft_data = res_ft.json()
        assert ft_data["free_tier_usage"] == fake_db["free_tier_usage"]
        assert ft_data["account_plan"] == fake_db["account_plan"]
        assert ft_data["budgets"] == fake_db["budgets"]
        assert ft_data["free_tier_safe_mode"] is True
        assert ft_data["cost_explorer_enabled"] is False
        assert ft_data["service_errors"] == fake_db["service_errors"]
        assert ft_data["metadata"] == fake_db["metadata"]

        res_inv = client.get("/api/v1/cloud/inventory/complete")
        assert res_inv.status_code == 200
        inv_data = res_inv.json()
        assert inv_data["scanned_regions"] == ["us-east-1", "us-west-2"]
        assert inv_data["universal_inventory"] == fake_db["universal_inventory"]
        assert inv_data["lambda_functions"] == fake_db["lambda_functions"]
        assert inv_data["dynamodb_tables"] == fake_db["dynamodb_tables"]
        assert inv_data["ecs_clusters"] == fake_db["ecs_clusters"]
        assert inv_data["cloudfront_distributions"] == fake_db["cloudfront_distributions"]
        assert inv_data["route53_zones"] == fake_db["route53_zones"]
        assert inv_data["s3_buckets"] == fake_db["s3_buckets"]
        assert inv_data["ec2_instances"] == fake_db["nodes"]
        assert inv_data["ebs_volumes"] == fake_db["ebs_volumes"]
        assert inv_data["rds_instances"] == fake_db["rds_instances"]
        assert inv_data["load_balancers"] == fake_db["load_balancers"]
        assert inv_data["nat_gateways"] == fake_db["nat_gateways"]
        assert inv_data["summary"] == fake_db["summary"]
        assert inv_data["service_errors"] == fake_db["service_errors"]
        assert mock_ensure.call_count == 2
