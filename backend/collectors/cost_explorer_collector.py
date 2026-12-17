import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from botocore.exceptions import BotoCoreError, ClientError

try:
    from collectors.base import AWSBaseCollector
except ImportError:
    from backend.collectors.base import AWSBaseCollector

logger = logging.getLogger("finops.collectors.cost_explorer")


class CostExplorerCollector(AWSBaseCollector):
    """
    Collects actual unblended spend, daily burn rate, service breakdowns,
    and native rightsizing recommendations from AWS Cost Explorer.

    NOTE: AWS Cost Explorer API (ce:GetCostAndUsage, ce:GetRightsizingRecommendation)
    charges $0.01 per API request. Callers in Free Tier Safe Mode should only
    invoke collect() when explicitly opted in.
    """

    def collect(self, enabled: bool = True) -> Dict[str, Any]:
        if not enabled:
            return {
                "daily_spend": [],
                "service_breakdown": [],
                "native_rightsizing": [],
                "total_recent_spend": 0.0,
                "burn_rate_daily": 0.0,
                "projected_monthly_spend": 0.0,
                "skipped_for_free_tier": True,
                "service_errors": [],
            }

        service_errors: List[Dict[str, Any]] = []
        daily_spend = self.collect_daily_spend(days=14, service_errors=service_errors)
        service_breakdown = self.collect_service_breakdown(days=30, service_errors=service_errors)
        rightsizing = self.collect_native_rightsizing(service_errors=service_errors)

        total_recent_spend = round(sum(d["amount"] for d in daily_spend), 2)
        burn_rate_daily = round(total_recent_spend / len(daily_spend), 2) if daily_spend else 0.0

        return {
            "daily_spend": daily_spend,
            "service_breakdown": service_breakdown,
            "native_rightsizing": rightsizing,
            "total_recent_spend": total_recent_spend,
            "burn_rate_daily": burn_rate_daily,
            "projected_monthly_spend": round(burn_rate_daily * 30.5, 2),
            "skipped_for_free_tier": False,
            "service_errors": service_errors,
        }

    def collect_daily_spend(
        self, days: int = 14, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        end_date = datetime.now(timezone.utc).date()
        start_date = end_date - timedelta(days=days)

        resp = self._call_ce(
            "get_cost_and_usage",
            {
                "TimePeriod": {
                    "Start": start_date.strftime("%Y-%m-%d"),
                    "End": end_date.strftime("%Y-%m-%d"),
                },
                "Granularity": "DAILY",
                "Metrics": ["UnblendedCost"],
            },
            default={"ResultsByTime": []},
            service_errors=service_errors,
        )

        daily_spend: List[Dict[str, Any]] = []
        for period in resp.get("ResultsByTime", []):
            time_start = period.get("TimePeriod", {}).get("Start", "")
            cost_amount = float(
                period.get("Total", {}).get("UnblendedCost", {}).get("Amount", 0.0)
            )
            daily_spend.append({
                "date": time_start,
                "amount": round(cost_amount, 2),
                "unit": period.get("Total", {}).get("UnblendedCost", {}).get("Unit", "USD"),
            })

        return daily_spend

    def collect_service_breakdown(
        self, days: int = 30, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        end_date = datetime.now(timezone.utc).date()
        start_date = end_date - timedelta(days=days)

        resp = self._call_ce(
            "get_cost_and_usage",
            {
                "TimePeriod": {
                    "Start": start_date.strftime("%Y-%m-%d"),
                    "End": end_date.strftime("%Y-%m-%d"),
                },
                "Granularity": "MONTHLY",
                "Metrics": ["UnblendedCost"],
                "GroupBy": [{"Type": "DIMENSION", "Key": "SERVICE"}],
            },
            default={"ResultsByTime": []},
            service_errors=service_errors,
        )

        service_costs: List[Dict[str, Any]] = []
        for period in resp.get("ResultsByTime", []):
            for group in period.get("Groups", []):
                service_name = group.get("Keys", ["Other"])[0]
                amount = float(group.get("Metrics", {}).get("UnblendedCost", {}).get("Amount", 0.0))
                if amount > 0.01:
                    service_costs.append({
                        "service": service_name,
                        "amount": round(amount, 2),
                    })

        return sorted(service_costs, key=lambda s: s["amount"], reverse=True)

    def collect_native_rightsizing(
        self, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        try:
            client = self.get_client("ce", "us-east-1")
            resp = client.get_rightsizing_recommendation(Service="AmazonEC2")
        except (ClientError, BotoCoreError) as err:
            logger.debug(f"Cost Explorer rightsizing opt-in notice: {err}")
            self._record_ce_error(service_errors, "get_rightsizing_recommendation", err)
            return []
        except Exception as ex:
            logger.debug(f"Cost Explorer rightsizing notice: {ex}")
            self._record_ce_error(service_errors, "get_rightsizing_recommendation", ex)
            return []

        recommendations = []
        for rec in resp.get("RightsizingRecommendations", []):
            current = rec.get("CurrentInstance", {})
            action = rec.get("RightsizingType", "Modify")
            savings = float(
                rec.get("VolumeRecommendationDetail", {})
                .get("EstimatedMonthlySavings", 0.0)
            ) or 15.0

            recommendations.append({
                "resource_id": current.get("ResourceId", "unknown"),
                "instance_type": current.get("ResourceDetails", {}).get("EC2ResourceDetails", {}).get("InstanceType"),
                "action": action,
                "estimated_monthly_savings": round(savings, 2),
            })

        return recommendations

    def _call_ce(
        self,
        method_name: str,
        call_kwargs: Dict[str, Any],
        default: Dict[str, Any],
        service_errors: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        try:
            client = self.get_client("ce", "us-east-1")
            func = getattr(client, method_name)
            resp = func(**call_kwargs)
            return resp if isinstance(resp, dict) else default
        except (ClientError, BotoCoreError) as err:
            logger.debug(f"Cost Explorer {method_name} notice: {err}")
            self._record_ce_error(service_errors, method_name, err)
            return default
        except Exception as err:
            logger.debug(f"Unexpected Cost Explorer {method_name} notice: {err}")
            self._record_ce_error(service_errors, method_name, err)
            return default

    @staticmethod
    def _record_ce_error(
        service_errors: Optional[List[Dict[str, Any]]],
        operation: str,
        err: Exception,
    ) -> None:
        if service_errors is None:
            return
        if isinstance(err, ClientError):
            info = err.response.get("Error", {})
            code = info.get("Code", "ClientError")
            msg = info.get("Message", str(err))
        else:
            code = type(err).__name__
            msg = str(err)
        service_errors.append({
            "service": "ce",
            "operation": operation,
            "region": "us-east-1",
            "error_code": code,
            "message": msg,
            "hint": "Enable Cost Explorer in Billing Console (24h initial backfill) and grant ce:GetCostAndUsage / IAM Billing access.",
        })
