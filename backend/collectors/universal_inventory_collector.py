import logging
import os
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any, Dict, List, Optional, Tuple
import boto3
from botocore.exceptions import BotoCoreError, ClientError

try:
    from collectors.base import AWSBaseCollector, DEFAULT_AWS_CONFIG
except ImportError:
    from backend.collectors.base import AWSBaseCollector, DEFAULT_AWS_CONFIG

logger = logging.getLogger("finops.collectors.universal_inventory")


def _parse_arn(arn: str, fallback_region: str = "global") -> Dict[str, str]:
    """
    Parses an AWS ARN into service, region, resource_type, and resource_id.
    Format: arn:partition:service:region:account-id:resource
    """
    parts = (arn or "").split(":", 5)
    if len(parts) < 6:
        return {
            "service": "unknown",
            "region": fallback_region,
            "resource_type": "unknown",
            "resource_id": arn or "unknown",
        }
    service = parts[2] or "unknown"
    region = parts[3] or fallback_region
    resource_part = parts[5]
    if "/" in resource_part:
        resource_type, resource_id = resource_part.split("/", 1)
    elif ":" in resource_part:
        resource_type, resource_id = resource_part.split(":", 1)
    else:
        resource_type, resource_id = service, resource_part
    return {
        "service": service,
        "region": region,
        "resource_type": resource_type,
        "resource_id": resource_id,
    }


def _extract_error(err: Exception) -> Tuple[str, str]:
    if isinstance(err, ClientError):
        info = err.response.get("Error", {})
        return info.get("Code", "ClientError"), info.get("Message", str(err))
    return type(err).__name__, str(err)


class UniversalInventoryCollector(AWSBaseCollector):
    """
    Discovers all enabled AWS regions and collects complete cloud inventory
    using zero-cost control-plane APIs with bounded concurrency.
    """

    def __init__(
        self,
        session: boto3.Session,
        region: Optional[str] = None,
        include_all_regions: bool = True,
        max_workers: Optional[int] = None,
    ):
        super().__init__(session, region)
        self.include_all_regions = include_all_regions
        if max_workers is None:
            is_render = os.getenv("RENDER", "").strip().lower() in ("true", "1", "yes")
            max_workers = int(os.getenv("AWS_SCAN_MAX_WORKERS", "2" if is_render else "8"))
        self.max_workers = max(1, max_workers)
        self._client_lock = threading.Lock()
        self._error_lock = threading.Lock()

    def get_client(self, service_name: str, custom_region: Optional[str] = None) -> Any:
        reg = custom_region or self.region
        cache_key = f"{service_name}:{reg}"
        with self._client_lock:
            if cache_key not in self._clients:
                self._clients[cache_key] = self.session.client(
                    service_name,
                    region_name=reg,
                    config=DEFAULT_AWS_CONFIG,
                )
            return self._clients[cache_key]

    def discover_regions(
        self, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[str]:
        """
        Discovers enabled regions via ec2:DescribeRegions (opt-in-not-required, opted-in)
        when include_all_regions=True; otherwise returns [self.region].
        """
        if not self.include_all_regions:
            return [self.region]

        try:
            ec2 = self.get_client("ec2", custom_region=self.region)
            resp = ec2.describe_regions(
                Filters=[
                    {
                        "Name": "opt-in-status",
                        "Values": ["opt-in-not-required", "opted-in"],
                    }
                ]
            )
            regions = [
                r["RegionName"]
                for r in (resp.get("Regions", []) if isinstance(resp, dict) else [])
                if isinstance(r, dict) and r.get("RegionName")
            ]
            if not regions:
                return [self.region]
            ordered = [self.region] + sorted(r for r in set(regions) if r != self.region)
            return ordered
        except (ClientError, BotoCoreError, Exception) as err:
            self._record_error(service_errors, "ec2", "describe_regions", self.region, err)
            return [self.region]

    def collect(self, regions: Optional[List[str]] = None) -> Dict[str, Any]:
        service_errors: List[Dict[str, Any]] = []
        scanned_regions = regions if regions is not None else self.discover_regions(service_errors=service_errors)
        if not scanned_regions:
            scanned_regions = [self.region]

        tagged_resources: List[Dict[str, Any]] = []
        lambda_functions: List[Dict[str, Any]] = []
        dynamodb_tables: List[Dict[str, Any]] = []
        ecs_clusters: List[Dict[str, Any]] = []

        worker_count = min(self.max_workers, max(1, len(scanned_regions)))
        with ThreadPoolExecutor(max_workers=worker_count) as executor:
            futures = {
                executor.submit(self._collect_region, reg, service_errors): reg
                for reg in scanned_regions
            }
            for fut in as_completed(futures):
                reg_res = fut.result()
                tagged_resources.extend(reg_res["tagged_resources"])
                lambda_functions.extend(reg_res["lambda_functions"])
                dynamodb_tables.extend(reg_res["dynamodb_tables"])
                ecs_clusters.extend(reg_res["ecs_clusters"])

        # Optional Resource Explorer v2 universal search (graceful fallback if no index/view)
        re2_resources = self.collect_resource_explorer(service_errors=service_errors)

        # Global services (CloudFront & Route53)
        cloudfront_distributions = self.collect_cloudfront_distributions(service_errors=service_errors)
        route53_zones = self.collect_route53_zones(service_errors=service_errors)

        universal_inventory = self._merge_universal_inventory(tagged_resources, re2_resources)

        return {
            "scanned_regions": scanned_regions,
            "universal_inventory": universal_inventory,
            "lambda_functions": lambda_functions,
            "dynamodb_tables": dynamodb_tables,
            "ecs_clusters": ecs_clusters,
            "cloudfront_distributions": cloudfront_distributions,
            "route53_zones": route53_zones,
            "service_errors": service_errors,
            "summary": {
                "scanned_regions_count": len(scanned_regions),
                "total_universal_resources": len(universal_inventory),
                "total_lambda_functions": len(lambda_functions),
                "total_dynamodb_tables": len(dynamodb_tables),
                "total_ecs_clusters": len(ecs_clusters),
                "total_cloudfront_distributions": len(cloudfront_distributions),
                "total_route53_zones": len(route53_zones),
            },
        }

    def _collect_region(
        self, reg: str, service_errors: List[Dict[str, Any]]
    ) -> Dict[str, List[Dict[str, Any]]]:
        return {
            "tagged_resources": self.collect_tagged_resources(reg, service_errors=service_errors),
            "lambda_functions": self.collect_lambda_functions(reg, service_errors=service_errors),
            "dynamodb_tables": self.collect_dynamodb_tables(reg, service_errors=service_errors),
            "ecs_clusters": self.collect_ecs_clusters(reg, service_errors=service_errors),
        }

    def collect_tagged_resources(
        self, reg: str, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        raw = self._paginate_with_fallback(
            service_name="resourcegroupstaggingapi",
            operation_name="get_resources",
            result_key="ResourceTagMappingList",
            token_in="PaginationToken",
            token_out="PaginationToken",
            reg=reg,
            service_errors=service_errors,
        )
        items: List[Dict[str, Any]] = []
        for entry in raw:
            if not isinstance(entry, dict):
                continue
            arn = entry.get("ResourceARN", "")
            parsed = _parse_arn(arn, fallback_region=reg)
            items.append({
                "arn": arn,
                "service": parsed["service"],
                "resource_type": parsed["resource_type"],
                "resource_id": parsed["resource_id"],
                "region": parsed["region"],
                "tags": self.parse_tags(entry.get("Tags")),
                "source": "resourcegroupstaggingapi",
            })
        return items

    def collect_resource_explorer(
        self, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        """
        Optionally queries resource-explorer-2:Search in self.region.
        Gracefully falls back if no view/index exists or access is denied.
        """
        raw = self._paginate_with_fallback(
            service_name="resource-explorer-2",
            operation_name="search",
            result_key="Resources",
            token_in="NextToken",
            token_out="NextToken",
            reg=self.region,
            extra_kwargs={"QueryString": "*"},
            service_errors=service_errors,
        )
        items: List[Dict[str, Any]] = []
        for res in raw:
            if not isinstance(res, dict):
                continue
            arn = res.get("Arn", "")
            parsed = _parse_arn(arn, fallback_region=res.get("Region") or self.region)
            tags: Dict[str, str] = {}
            for prop in res.get("Properties", []) or []:
                if isinstance(prop, dict) and prop.get("Name") == "tags" and isinstance(prop.get("Data"), list):
                    tags = self.parse_tags(prop["Data"])
            items.append({
                "arn": arn,
                "service": res.get("Service") or parsed["service"],
                "resource_type": res.get("ResourceType") or parsed["resource_type"],
                "resource_id": parsed["resource_id"],
                "region": res.get("Region") or parsed["region"],
                "owning_account_id": res.get("OwningAccountId"),
                "tags": tags,
                "source": "resource-explorer-2",
            })
        return items

    def collect_lambda_functions(
        self, reg: str, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        raw = self._paginate_with_fallback(
            service_name="lambda",
            operation_name="list_functions",
            result_key="Functions",
            token_in="Marker",
            token_out="NextMarker",
            reg=reg,
            service_errors=service_errors,
        )
        functions: List[Dict[str, Any]] = []
        for fn in raw:
            if not isinstance(fn, dict):
                continue
            functions.append({
                "function_name": fn.get("FunctionName", "unknown"),
                "function_arn": fn.get("FunctionArn"),
                "runtime": fn.get("Runtime"),
                "memory_size": fn.get("MemorySize", 128),
                "timeout": fn.get("Timeout", 3),
                "code_size": fn.get("CodeSize", 0),
                "last_modified": fn.get("LastModified"),
                "role": fn.get("Role"),
                "region": reg,
            })
        return functions

    def collect_dynamodb_tables(
        self, reg: str, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        raw = self._paginate_with_fallback(
            service_name="dynamodb",
            operation_name="list_tables",
            result_key="TableNames",
            token_in="ExclusiveStartTableName",
            token_out="LastEvaluatedTableName",
            reg=reg,
            service_errors=service_errors,
        )
        return [{"table_name": name, "region": reg} for name in raw if isinstance(name, str)]

    def collect_ecs_clusters(
        self, reg: str, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        raw = self._paginate_with_fallback(
            service_name="ecs",
            operation_name="list_clusters",
            result_key="clusterArns",
            token_in="nextToken",
            token_out="nextToken",
            reg=reg,
            service_errors=service_errors,
        )
        clusters: List[Dict[str, Any]] = []
        for arn in raw:
            if not isinstance(arn, str):
                continue
            clusters.append({
                "cluster_arn": arn,
                "cluster_name": arn.split("/")[-1] if "/" in arn else arn,
                "region": reg,
            })
        return clusters

    def collect_cloudfront_distributions(
        self, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        """
        Lists CloudFront distributions globally (via us-east-1 endpoint).
        """
        raw_items: List[Dict[str, Any]] = []
        try:
            client = self.get_client("cloudfront", custom_region="us-east-1")
            used_paginator = False
            if hasattr(client, "get_paginator"):
                try:
                    paginator = client.get_paginator("list_distributions")
                    pages = list(paginator.paginate())
                    if pages:
                        used_paginator = True
                        for page in pages:
                            if isinstance(page, dict):
                                dist_list = page.get("DistributionList") or {}
                                raw_items.extend(dist_list.get("Items", []) or [])
                except (ClientError, BotoCoreError):
                    raise
                except Exception:
                    used_paginator = False

            if not used_paginator:
                marker: Optional[str] = None
                while True:
                    kwargs: Dict[str, Any] = {"Marker": marker} if marker else {}
                    resp = client.list_distributions(**kwargs)
                    if not isinstance(resp, dict):
                        break
                    dist_list = resp.get("DistributionList") or {}
                    raw_items.extend(dist_list.get("Items", []) or [])
                    if dist_list.get("IsTruncated") and dist_list.get("NextMarker"):
                        marker = dist_list["NextMarker"]
                    else:
                        break
        except (ClientError, BotoCoreError, Exception) as err:
            self._record_error(service_errors, "cloudfront", "list_distributions", "global", err)
            return []

        distributions: List[Dict[str, Any]] = []
        for dist in raw_items:
            if not isinstance(dist, dict):
                continue
            distributions.append({
                "distribution_id": dist.get("Id", "unknown"),
                "arn": dist.get("ARN"),
                "domain_name": dist.get("DomainName"),
                "status": dist.get("Status"),
                "enabled": dist.get("Enabled", True),
                "price_class": dist.get("PriceClass"),
                "region": "global",
            })
        return distributions

    def collect_route53_zones(
        self, service_errors: Optional[List[Dict[str, Any]]] = None
    ) -> List[Dict[str, Any]]:
        """
        Lists Route53 hosted zones globally (via us-east-1 endpoint).
        """
        raw = self._paginate_with_fallback(
            service_name="route53",
            operation_name="list_hosted_zones",
            result_key="HostedZones",
            token_in="Marker",
            token_out="NextMarker",
            reg="us-east-1",
            service_errors=service_errors,
            error_region="global",
        )
        zones: List[Dict[str, Any]] = []
        for zone in raw:
            if not isinstance(zone, dict):
                continue
            cfg = zone.get("Config") or {}
            zones.append({
                "hosted_zone_id": zone.get("Id", "unknown"),
                "name": zone.get("Name", ""),
                "resource_record_set_count": zone.get("ResourceRecordSetCount", 0),
                "is_private": bool(cfg.get("PrivateZone", False)),
                "region": "global",
            })
        return zones

    def _paginate_with_fallback(
        self,
        service_name: str,
        operation_name: str,
        result_key: str,
        token_in: str,
        token_out: str,
        reg: str,
        extra_kwargs: Optional[Dict[str, Any]] = None,
        service_errors: Optional[List[Dict[str, Any]]] = None,
        error_region: Optional[str] = None,
    ) -> List[Any]:
        items: List[Any] = []
        kwargs = dict(extra_kwargs or {})
        try:
            client = self.get_client(service_name, custom_region=reg)
            used_paginator = False
            if hasattr(client, "get_paginator"):
                try:
                    paginator = client.get_paginator(operation_name)
                    pages = list(paginator.paginate(**kwargs))
                    if pages:
                        used_paginator = True
                        for page in pages:
                            if isinstance(page, dict):
                                items.extend(page.get(result_key, []) or [])
                except (ClientError, BotoCoreError):
                    raise
                except Exception:
                    used_paginator = False

            if not used_paginator:
                token: Optional[str] = None
                method = getattr(client, operation_name)
                while True:
                    call_kwargs = dict(kwargs)
                    if token:
                        call_kwargs[token_in] = token
                    resp = method(**call_kwargs)
                    if not isinstance(resp, dict):
                        break
                    items.extend(resp.get(result_key, []) or [])
                    token = resp.get(token_out)
                    if not token:
                        break
        except (ClientError, BotoCoreError, Exception) as err:
            self._record_error(service_errors, service_name, operation_name, error_region or reg, err)
            return []

        return items

    @staticmethod
    def _merge_universal_inventory(
        tagged: List[Dict[str, Any]], re2: List[Dict[str, Any]]
    ) -> List[Dict[str, Any]]:
        by_arn: Dict[str, Dict[str, Any]] = {}
        for item in tagged:
            arn = item.get("arn")
            if arn:
                by_arn[arn] = item
        for item in re2:
            arn = item.get("arn")
            if not arn:
                continue
            if arn in by_arn:
                existing = by_arn[arn]
                if not existing.get("tags") and item.get("tags"):
                    existing["tags"] = item["tags"]
                existing["sources"] = sorted({existing.get("source", ""), item.get("source", "")} - {""})
            else:
                by_arn[arn] = item
        return list(by_arn.values())

    def _record_error(
        self,
        service_errors: Optional[List[Dict[str, Any]]],
        service: str,
        operation: str,
        reg: str,
        err: Exception,
    ) -> None:
        code, message = _extract_error(err)
        hint = f"Non-fatal error calling {service}:{operation} in {reg}."
        lowered = f"{code} {message}".lower()
        if any(tok in lowered for tok in ("accessdenied", "unauthorized", "not authorized", "explicit deny")):
            hint = f"Grant {service}:{operation} read permission in {reg}."
        elif service == "resource-explorer-2" and any(
            tok in lowered for tok in ("resourcenotfound", "validation", "not enabled", "no default view", "index")
        ):
            hint = "AWS Resource Explorer index/default view is not configured in this region (optional)."

        logger.debug(f"Non-fatal {service}:{operation} in {reg}: {code} - {message}")
        if service_errors is not None:
            with self._error_lock:
                service_errors.append({
                    "service": service,
                    "operation": operation,
                    "region": reg,
                    "error_code": code,
                    "message": message,
                    "hint": hint,
                })
