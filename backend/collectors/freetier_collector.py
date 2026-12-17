import logging
from typing import Any, Dict, List, Optional
from botocore.exceptions import BotoCoreError, ClientError

try:
    from collectors.base import AWSBaseCollector
except ImportError:
    from backend.collectors.base import AWSBaseCollector

logger = logging.getLogger("finops.collectors.freetier")


def _extract_error_details(err: Exception) -> Dict[str, str]:
    if isinstance(err, ClientError):
        err_info = err.response.get("Error", {})
        return {
            "error_code": err_info.get("Code", "ClientError"),
            "message": err_info.get("Message", str(err)),
        }
    return {
        "error_code": type(err).__name__,
        "message": str(err),
    }


def _build_permission_hint(service: str, operation: str, error_code: str, message: str) -> str:
    lowered = f"{error_code} {message}".lower()
    if any(tok in lowered for tok in ("accessdenied", "unauthorized", "not authorized", "explicit deny", "insufficientprivileges")):
        if service == "freetier":
            return "Grant freetier:GetFreeTierUsage and freetier:GetAccountPlanState, and activate IAM access to Billing in Account Settings."
        if service == "budgets":
            return "Grant budgets:ViewBudget (and sts:GetCallerIdentity), and activate IAM access to Billing in Account Settings."
        return f"Grant {service}:{operation} IAM permission."
    if any(tok in lowered for tok in ("unknownoperation", "unsupported", "invalidaction", "notimplemented", "attributeerror")):
        return f"{service}:{operation} is not supported in this botocore version or account plan."
    return f"Non-fatal error calling {service}:{operation}."


class FreeTierCollector(AWSBaseCollector):
    """
    Collects AWS Free Tier usage, account plan state (Free/Paid credits),
    and AWS Budgets from us-east-1 using read-only, zero-cost APIs.
    """

    FREETIER_REGION = "us-east-1"

    def collect(self) -> Dict[str, Any]:
        service_errors: List[Dict[str, Any]] = []
        free_tier_usage = self.collect_free_tier_usage(service_errors=service_errors)
        account_plan = self.collect_account_plan_state(service_errors=service_errors)
        budgets = self.collect_budgets(service_errors=service_errors)

        near_limit_count = sum(1 for item in free_tier_usage if item["utilization_pct"] >= 80.0)
        exceeded_count = sum(1 for item in free_tier_usage if item["utilization_pct"] >= 100.0)

        return {
            "free_tier_usage": free_tier_usage,
            "account_plan": account_plan,
            "budgets": budgets,
            "service_errors": service_errors,
            "summary": {
                "total_free_tier_items": len(free_tier_usage),
                "near_limit_count": near_limit_count,
                "exceeded_count": exceeded_count,
                "total_budgets": len(budgets),
            },
        }

    def collect_free_tier_usage(
        self, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        """
        Paginates freetier:GetFreeTierUsage in us-east-1 and normalizes limits,
        actual usage, forecasted usage, unit, freeTierType, and utilization percentage.
        """
        raw_items: List[Dict[str, Any]] = []
        try:
            client = self.get_client("freetier", custom_region=self.FREETIER_REGION)
            used_paginator = False
            if hasattr(client, "get_paginator"):
                try:
                    paginator = client.get_paginator("get_free_tier_usage")
                    pages = list(paginator.paginate())
                    if pages:
                        used_paginator = True
                        for page in pages:
                            if isinstance(page, dict):
                                raw_items.extend(page.get("freeTierUsages", []) or [])
                except (ClientError, BotoCoreError):
                    raise
                except Exception:
                    used_paginator = False

            if not used_paginator:
                next_token: Optional[str] = None
                while True:
                    kwargs: Dict[str, Any] = {}
                    if next_token:
                        kwargs["nextToken"] = next_token
                    resp = client.get_free_tier_usage(**kwargs)
                    if not isinstance(resp, dict):
                        break
                    raw_items.extend(resp.get("freeTierUsages", []) or [])
                    next_token = resp.get("nextToken")
                    if not next_token:
                        break
        except (ClientError, BotoCoreError, AttributeError) as err:
            self._record_error(service_errors, "freetier", "get_free_tier_usage", err)
            return []
        except Exception as err:
            self._record_error(service_errors, "freetier", "get_free_tier_usage", err)
            return []

        return [self._normalize_free_tier_item(item) for item in raw_items if isinstance(item, dict)]

    def collect_account_plan_state(
        self, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> Optional[Dict[str, Any]]:
        """
        Calls freetier:GetAccountPlanState in us-east-1, gracefully handling
        unsupported accounts/SDKs or AccessDeniedException.
        """
        try:
            client = self.get_client("freetier", custom_region=self.FREETIER_REGION)
            if not hasattr(client, "get_account_plan_state"):
                raise AttributeError("get_account_plan_state not available on freetier client")
            resp = client.get_account_plan_state()
            if not isinstance(resp, dict):
                return None

            credits_raw = resp.get("accountPlanRemainingCredits")
            remaining_credits = None
            if isinstance(credits_raw, dict):
                remaining_credits = {
                    "amount": round(float(credits_raw.get("amount") or 0.0), 4),
                    "unit": credits_raw.get("unit", "USD"),
                }

            exp = resp.get("accountPlanExpirationDate")
            expiration_date = exp.isoformat() if hasattr(exp, "isoformat") else exp

            return {
                "account_id": resp.get("accountId"),
                "plan_type": resp.get("accountPlanType"),
                "plan_status": resp.get("accountPlanStatus"),
                "remaining_credits": remaining_credits,
                "expiration_date": expiration_date,
            }
        except (ClientError, BotoCoreError, AttributeError) as err:
            self._record_error(service_errors, "freetier", "get_account_plan_state", err)
            return None
        except Exception as err:
            self._record_error(service_errors, "freetier", "get_account_plan_state", err)
            return None

    def collect_budgets(
        self, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        """
        Resolves STS AccountId and queries budgets:DescribeBudgets in us-east-1.
        """
        account_id = self._get_account_id(service_errors=service_errors)
        if not account_id:
            return []

        raw_budgets: List[Dict[str, Any]] = []
        try:
            client = self.get_client("budgets", custom_region=self.FREETIER_REGION)
            used_paginator = False
            if hasattr(client, "get_paginator"):
                try:
                    paginator = client.get_paginator("describe_budgets")
                    pages = list(paginator.paginate(AccountId=account_id))
                    if pages:
                        used_paginator = True
                        for page in pages:
                            if isinstance(page, dict):
                                raw_budgets.extend(page.get("Budgets", []) or [])
                except (ClientError, BotoCoreError):
                    raise
                except Exception:
                    used_paginator = False

            if not used_paginator:
                next_token: Optional[str] = None
                while True:
                    kwargs: Dict[str, Any] = {"AccountId": account_id}
                    if next_token:
                        kwargs["NextToken"] = next_token
                    resp = client.describe_budgets(**kwargs)
                    if not isinstance(resp, dict):
                        break
                    raw_budgets.extend(resp.get("Budgets", []) or [])
                    next_token = resp.get("NextToken")
                    if not next_token:
                        break
        except (ClientError, BotoCoreError, AttributeError) as err:
            self._record_error(service_errors, "budgets", "describe_budgets", err)
            return []
        except Exception as err:
            self._record_error(service_errors, "budgets", "describe_budgets", err)
            return []

        return [self._normalize_budget(b) for b in raw_budgets if isinstance(b, dict)]

    def _get_account_id(
        self, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> Optional[str]:
        try:
            sts = self.get_client("sts", custom_region=self.FREETIER_REGION)
            ident = sts.get_caller_identity()
            if isinstance(ident, dict):
                return ident.get("Account")
            return None
        except (ClientError, BotoCoreError, AttributeError) as err:
            self._record_error(service_errors, "sts", "get_caller_identity", err)
            return None
        except Exception as err:
            self._record_error(service_errors, "sts", "get_caller_identity", err)
            return None

    @staticmethod
    def _normalize_free_tier_item(item: Dict[str, Any]) -> Dict[str, Any]:
        limit = float(item.get("limit") or 0.0)
        actual = float(item.get("actualUsageAmount") or 0.0)
        forecasted = float(item.get("forecastedUsageAmount") or 0.0)
        utilization_pct = round((actual / limit) * 100.0, 2) if limit > 0 else 0.0
        forecast_utilization_pct = round((forecasted / limit) * 100.0, 2) if limit > 0 else 0.0
        free_tier_type = item.get("freeTierType", "UNKNOWN")

        return {
            "service": item.get("service", "Unknown"),
            "operation": item.get("operation", ""),
            "usage_type": item.get("usageType", ""),
            "region": item.get("region", "global"),
            "description": item.get("description", ""),
            "limit": round(limit, 4),
            "actual_usage": round(actual, 4),
            "forecasted_usage": round(forecasted, 4),
            "unit": item.get("unit", ""),
            "free_tier_type": free_tier_type,
            "utilization_pct": utilization_pct,
            "forecast_utilization_pct": forecast_utilization_pct,
            "is_near_limit": utilization_pct >= 80.0,
            "is_exceeded": utilization_pct >= 100.0,
            "is_forecast_exceeded": forecast_utilization_pct >= 100.0,
        }

    @staticmethod
    def _normalize_budget(budget: Dict[str, Any]) -> Dict[str, Any]:
        limit_obj = budget.get("BudgetLimit") or {}
        limit_amount = float(limit_obj.get("Amount") or 0.0)
        unit = limit_obj.get("Unit", "USD")

        calc = budget.get("CalculatedSpend") or {}
        actual_obj = calc.get("ActualSpend") or {}
        forecast_obj = calc.get("ForecastedSpend") or {}
        actual_spend = float(actual_obj.get("Amount") or 0.0)
        forecasted_spend = float(forecast_obj.get("Amount") or 0.0)

        utilization_pct = round((actual_spend / limit_amount) * 100.0, 2) if limit_amount > 0 else 0.0
        last_updated = budget.get("LastUpdatedTime")

        return {
            "budget_name": budget.get("BudgetName", "Unnamed Budget"),
            "budget_type": budget.get("BudgetType", "COST"),
            "time_unit": budget.get("TimeUnit", "MONTHLY"),
            "limit_amount": round(limit_amount, 2),
            "unit": unit,
            "actual_spend": round(actual_spend, 2),
            "forecasted_spend": round(forecasted_spend, 2),
            "utilization_pct": utilization_pct,
            "health_status": budget.get("HealthStatus"),
            "last_updated_time": last_updated.isoformat() if hasattr(last_updated, "isoformat") else last_updated,
        }

    def _record_error(
        self,
        service_errors: Optional[List[Dict[str, Any]]],
        service: str,
        operation: str,
        err: Exception,
    ) -> None:
        details = _extract_error_details(err)
        hint = _build_permission_hint(service, operation, details["error_code"], details["message"])
        logger.debug(f"Non-fatal {service}:{operation} notice: {details['error_code']} - {details['message']}")
        if service_errors is not None:
            service_errors.append({
                "service": service,
                "operation": operation,
                "region": self.FREETIER_REGION,
                "error_code": details["error_code"],
                "message": details["message"],
                "hint": hint,
            })
