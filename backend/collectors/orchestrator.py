import gc
import logging
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import boto3

try:
    from collectors.ec2_collector import EC2Collector
    from collectors.ebs_collector import EBSCollector
    from collectors.s3_collector import S3Collector
    from collectors.rds_collector import RDSCollector
    from collectors.network_collector import NetworkCollector
    from collectors.cloudwatch_collector import CloudWatchCollector
    from collectors.cost_explorer_collector import CostExplorerCollector
    from collectors.freetier_collector import FreeTierCollector
    from collectors.universal_inventory_collector import UniversalInventoryCollector
    from collectors.instance_categorizer import summarize_categorized_nodes
    from collectors.compute_optimizer_collector import ComputeOptimizerCollector
    from collectors.autoscaling_collector import AutoscalingCollector
except ImportError:
    from backend.collectors.ec2_collector import EC2Collector
    from backend.collectors.ebs_collector import EBSCollector
    from backend.collectors.s3_collector import S3Collector
    from backend.collectors.rds_collector import RDSCollector
    from backend.collectors.network_collector import NetworkCollector
    from backend.collectors.cloudwatch_collector import CloudWatchCollector
    from backend.collectors.cost_explorer_collector import CostExplorerCollector
    from backend.collectors.freetier_collector import FreeTierCollector
    from backend.collectors.universal_inventory_collector import UniversalInventoryCollector
    from backend.collectors.instance_categorizer import summarize_categorized_nodes
    from backend.collectors.compute_optimizer_collector import ComputeOptimizerCollector
    from backend.collectors.autoscaling_collector import AutoscalingCollector

logger = logging.getLogger("finops.orchestrator")


def _tag_region(items: List[Dict[str, Any]], reg: str) -> List[Dict[str, Any]]:
    for item in items:
        if isinstance(item, dict) and not item.get("region"):
            item["region"] = reg
    return items


class AWSDataIngestionOrchestrator:
    """
    Coordinates and executes multi-service, multi-region AWS telemetry collection,
    enriches resources with CloudWatch performance statistics (using GetMetricStatistics),
    collects Free Tier usage & AWS Budgets, and compiles a unified FinOps inventory.
    """

    def __init__(
        self,
        session: boto3.Session,
        region: Optional[str] = None,
        include_all_regions: bool = True,
        free_tier_safe_mode: bool = True,
        enable_cost_explorer: bool = False,
    ):
        self.session = session
        self.region = region or session.region_name or "us-east-1"
        self.include_all_regions = include_all_regions
        self.free_tier_safe_mode = free_tier_safe_mode
        self.enable_cost_explorer = enable_cost_explorer

        self.ec2 = EC2Collector(session, self.region)
        self.ebs = EBSCollector(session, self.region)
        self.s3 = S3Collector(session, self.region)
        self.rds = RDSCollector(session, self.region)
        self.network = NetworkCollector(session, self.region)
        self.cloudwatch = CloudWatchCollector(session, self.region)
        self.cost_explorer = CostExplorerCollector(session, self.region)
        self.freetier = FreeTierCollector(session, "us-east-1")
        self.universal_inventory = UniversalInventoryCollector(
            session,
            self.region,
            include_all_regions=include_all_regions,
        )
        self.compute_optimizer = ComputeOptimizerCollector(session, self.region)
        self.autoscaling = AutoscalingCollector(session, self.region)

    def _collect_regional_services(self, reg: str) -> Dict[str, Any]:
        """
        Collects EC2, EBS, RDS, Network, and CloudWatch Log Groups for a single region.
        Reuses instance collectors when reg == self.region for backward-compatible mocking.
        """
        if reg == self.region:
            ec2_col = self.ec2
            ebs_col = self.ebs
            rds_col = self.rds
            net_col = self.network
            cw_col = self.cloudwatch
        else:
            ec2_col = EC2Collector(self.session, reg)
            ebs_col = EBSCollector(self.session, reg)
            rds_col = RDSCollector(self.session, reg)
            net_col = NetworkCollector(self.session, reg)
            cw_col = CloudWatchCollector(self.session, reg)

        ec2_data = ec2_col.collect()
        instances = _tag_region(ec2_data.get("instances", []), reg)
        amis = _tag_region(ec2_data.get("amis", []), reg)
        instances = cw_col.enrich_instances_with_metrics(instances, days=7)

        ebs_data = ebs_col.collect()
        volumes = _tag_region(ebs_data.get("volumes", []), reg)
        snapshots = _tag_region(ebs_data.get("snapshots", []), reg)

        rds_data = rds_col.collect()
        db_instances = _tag_region(rds_data.get("instances", []), reg)
        db_clusters = _tag_region(rds_data.get("clusters", []), reg)
        db_manual_snapshots = _tag_region(rds_data.get("manual_snapshots", []), reg)

        network_data = net_col.collect()
        elastic_ips = _tag_region(network_data.get("elastic_ips", []), reg)
        nat_gateways = _tag_region(network_data.get("nat_gateways", []), reg)
        vpc_endpoints = _tag_region(network_data.get("vpc_endpoints", []), reg)
        network_interfaces = _tag_region(network_data.get("network_interfaces", []), reg)
        load_balancers = _tag_region(network_data.get("load_balancers", []), reg)
        security_groups = _tag_region(network_data.get("security_groups", []), reg)
        nat_gateways = cw_col.evaluate_nat_gateways_traffic(nat_gateways)

        cw_data = cw_col.collect()
        log_groups = _tag_region(cw_data.get("log_groups", []), reg)

        return {
            "instances": instances,
            "amis": amis,
            "volumes": volumes,
            "snapshots": snapshots,
            "db_instances": db_instances,
            "db_clusters": db_clusters,
            "db_manual_snapshots": db_manual_snapshots,
            "elastic_ips": elastic_ips,
            "nat_gateways": nat_gateways,
            "vpc_endpoints": vpc_endpoints,
            "network_interfaces": network_interfaces,
            "load_balancers": load_balancers,
            "security_groups": security_groups,
            "log_groups": log_groups,
        }

    def execute_full_pipeline(self) -> Dict[str, Any]:
        start_time = time.time()
        service_errors: List[Dict[str, Any]] = []

        is_render = os.getenv("RENDER", "").strip().lower() in ("true", "1", "yes")
        scan_all_override = os.getenv("AWS_SCAN_ALL_REGIONS", "").strip().lower() in ("true", "1", "yes")
        if self.include_all_regions and (not is_render or scan_all_override):
            scanned_regions = self.universal_inventory.discover_regions(service_errors=service_errors)
        else:
            scanned_regions = [self.region]
        if not scanned_regions:
            scanned_regions = [self.region]

        logger.info(
            f"Initiating AWS FinOps data collection across {len(scanned_regions)} region(s): {scanned_regions}"
        )

        # 1. Collect regional compute/storage/db/network/logs across enabled regions
        instances: List[Dict[str, Any]] = []
        amis: List[Dict[str, Any]] = []
        volumes: List[Dict[str, Any]] = []
        snapshots: List[Dict[str, Any]] = []
        db_instances: List[Dict[str, Any]] = []
        db_clusters: List[Dict[str, Any]] = []
        db_manual_snapshots: List[Dict[str, Any]] = []
        elastic_ips: List[Dict[str, Any]] = []
        nat_gateways: List[Dict[str, Any]] = []
        vpc_endpoints: List[Dict[str, Any]] = []
        network_interfaces: List[Dict[str, Any]] = []
        load_balancers: List[Dict[str, Any]] = []
        security_groups: List[Dict[str, Any]] = []
        log_groups: List[Dict[str, Any]] = []

        if len(scanned_regions) == 1:
            regional_results = [self._collect_regional_services(scanned_regions[0])]
        else:
            regional_results = []
            default_workers = 2 if is_render else 6
            max_workers = min(int(os.getenv("AWS_SCAN_MAX_WORKERS", str(default_workers))), len(scanned_regions))
            with ThreadPoolExecutor(max_workers=max(1, max_workers)) as executor:
                future_map = {
                    executor.submit(self._collect_regional_services, reg): reg
                    for reg in scanned_regions
                }
                for fut in as_completed(future_map):
                    reg = future_map[fut]
                    try:
                        regional_results.append(fut.result())
                    except Exception as err:
                        logger.warning(f"Regional scan failed in {reg}: {err}")
                        service_errors.append({
                            "service": "orchestrator",
                            "operation": "collect_regional_services",
                            "region": reg,
                            "error_code": type(err).__name__,
                            "message": str(err),
                            "hint": f"Regional collection failed in {reg}; other regions still collected.",
                        })

        for res in regional_results:
            instances.extend(res["instances"])
            amis.extend(res["amis"])
            volumes.extend(res["volumes"])
            snapshots.extend(res["snapshots"])
            db_instances.extend(res["db_instances"])
            db_clusters.extend(res["db_clusters"])
            db_manual_snapshots.extend(res["db_manual_snapshots"])
            elastic_ips.extend(res["elastic_ips"])
            nat_gateways.extend(res["nat_gateways"])
            vpc_endpoints.extend(res["vpc_endpoints"])
            network_interfaces.extend(res["network_interfaces"])
            load_balancers.extend(res["load_balancers"])
            security_groups.extend(res["security_groups"])
            log_groups.extend(res["log_groups"])

        # 2. Collect S3 Buckets & Lifecycles once globally
        s3_data = self.s3.collect()
        buckets = s3_data.get("buckets", [])

        # 3. Collect Free Tier usage, account plan & Budgets in us-east-1 (zero cost)
        ft_data = self.freetier.collect()
        free_tier_usage = ft_data.get("free_tier_usage", [])
        account_plan = ft_data.get("account_plan")
        budgets = ft_data.get("budgets", [])
        service_errors.extend(ft_data.get("service_errors", []))

        # 4. Collect Universal Inventory + Serverless/Managed/Global services (zero cost)
        ui_data = self.universal_inventory.collect(regions=scanned_regions)
        universal_inventory = ui_data.get("universal_inventory", [])
        lambda_functions = ui_data.get("lambda_functions", [])
        dynamodb_tables = ui_data.get("dynamodb_tables", [])
        ecs_clusters = ui_data.get("ecs_clusters", [])
        cloudfront_distributions = ui_data.get("cloudfront_distributions", [])
        route53_zones = ui_data.get("route53_zones", [])
        service_errors.extend(ui_data.get("service_errors", []))

        # 4B. Collect AWS Compute Optimizer & Autoscaling floors (graceful fallback)
        try:
            co_data = self.compute_optimizer.collect()
        except Exception as exc:
            logger.debug(f"Compute Optimizer collection skipped: {exc}")
            co_data = {"enrollment_status": "Unavailable", "ec2_recommendations": {}}
        try:
            as_data = self.autoscaling.collect()
        except Exception as exc:
            logger.debug(f"Autoscaling collection skipped: {exc}")
            as_data = {"autoscaling_groups": [], "ecs_services": [], "eks_nodegroups": [], "k8s_hpas": []}

        # 5. Cost Safety: Cost Explorer costs $0.01/request; skip unless opted in
        run_cost_explorer = bool(self.enable_cost_explorer or not self.free_tier_safe_mode)
        if run_cost_explorer:
            ce_data = self.cost_explorer.collect(enabled=True)
            daily_spend = ce_data.get("daily_spend", [])
            service_breakdown = ce_data.get("service_breakdown", [])
            service_errors.extend(ce_data.get("service_errors", []))
            cost_explorer_skipped = False
        else:
            ce_data = {}
            daily_spend = []
            service_breakdown = []
            cost_explorer_skipped = True

        if is_render:
            gc.collect()

        elapsed = round(time.time() - start_time, 2)
        logger.info(f"AWS FinOps collection completed in {elapsed}s across {len(scanned_regions)} region(s).")

        # Compute estimated monthly baseline
        total_monthly_spend = sum(i["cost"] for i in instances)
        total_monthly_spend += sum(v["cost"] for v in volumes)
        total_monthly_spend += sum(s["cost"] for s in snapshots)
        total_monthly_spend += sum(b["estimated_monthly_cost"] for b in buckets)
        total_monthly_spend += sum(d["cost"] for d in db_instances)
        total_monthly_spend += sum(eip["estimated_monthly_cost"] for eip in elastic_ips)
        total_monthly_spend += sum(n["estimated_monthly_base_cost"] for n in nat_gateways)
        total_monthly_spend += sum(lb["estimated_monthly_cost"] for lb in load_balancers)
        total_monthly_spend += sum(lg["estimated_monthly_cost"] for lg in log_groups)

        # Fallback to Cost Explorer if inventory base is small but historical spend exists
        if ce_data.get("projected_monthly_spend", 0.0) > total_monthly_spend:
            display_spend = ce_data["projected_monthly_spend"]
        else:
            display_spend = round(total_monthly_spend, 2)

        metadata: Dict[str, Any] = {
            "region": self.region,
            "scanned_regions": scanned_regions,
            "include_all_regions": self.include_all_regions,
            "free_tier_safe_mode": self.free_tier_safe_mode,
            "cost_explorer_enabled": run_cost_explorer,
            "cost_explorer_skipped_for_free_tier": cost_explorer_skipped,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "duration_seconds": elapsed,
        }

        instance_categorization = summarize_categorized_nodes(instances)

        return {
            "metadata": metadata,
            "nodes": instances,
            "instances": instances,
            "instance_categorization": instance_categorization,
            "amis": amis,
            "ebs_volumes": volumes,
            "ebs_snapshots": snapshots,
            "s3_buckets": buckets,
            "rds_instances": db_instances,
            "rds_clusters": db_clusters,
            "rds_manual_snapshots": db_manual_snapshots,
            "elastic_ips": elastic_ips,
            "nat_gateways": nat_gateways,
            "vpc_endpoints": vpc_endpoints,
            "network_interfaces": network_interfaces,
            "load_balancers": load_balancers,
            "security_groups": security_groups,
            "cloudwatch_log_groups": log_groups,
            "daily_spend": daily_spend,
            "service_breakdown": service_breakdown,
            "free_tier_usage": free_tier_usage,
            "account_plan": account_plan,
            "budgets": budgets,
            "universal_inventory": universal_inventory,
            "lambda_functions": lambda_functions,
            "dynamodb_tables": dynamodb_tables,
            "ecs_clusters": ecs_clusters,
            "cloudfront_distributions": cloudfront_distributions,
            "route53_zones": route53_zones,
            "compute_optimizer": co_data,
            "autoscaling_groups": as_data.get("autoscaling_groups", []),
            "ecs_services": as_data.get("ecs_services", []),
            "eks_nodegroups": as_data.get("eks_nodegroups", []),
            "k8s_hpas": as_data.get("k8s_hpas", []),
            "scanned_regions": scanned_regions,
            "service_errors": service_errors,
            "summary": {
                "total_instances": len(instances),
                "running_instances": sum(1 for i in instances if i["state"] == "running"),
                "stopped_instances": sum(1 for i in instances if i["state"] == "stopped"),
                "total_volumes": len(volumes),
                "orphaned_volumes": sum(1 for v in volumes if v["is_orphaned"]),
                "gp2_volumes": sum(1 for v in volumes if v["volume_type"] == "gp2"),
                "unattached_eips": sum(1 for ip in elastic_ips if ip["is_unattached"]),
                "idle_rds_instances": sum(1 for d in db_instances if d.get("zero_connections")),
                "idle_load_balancers": sum(1 for lb in load_balancers if lb.get("is_idle")),
                "never_expire_logs": sum(1 for lg in log_groups if lg.get("is_never_expire")),
                "open_security_ports": sum(1 for sg in security_groups if sg["is_publicly_exposed"]),
                "estimated_monthly_spend": round(display_spend, 2),
                "scanned_regions_count": len(scanned_regions),
                "total_universal_resources": len(universal_inventory),
                "total_lambda_functions": len(lambda_functions),
                "total_dynamodb_tables": len(dynamodb_tables),
                "total_ecs_clusters": len(ecs_clusters),
                "total_cloudfront_distributions": len(cloudfront_distributions),
                "total_route53_zones": len(route53_zones),
                "total_s3_buckets": len(buckets),
                "total_rds_instances": len(db_instances),
                "total_free_tier_items": len(free_tier_usage),
                "free_tier_near_limit": sum(1 for u in free_tier_usage if u.get("utilization_pct", 0.0) >= 80.0),
                "free_tier_exceeded": sum(1 for u in free_tier_usage if u.get("utilization_pct", 0.0) >= 100.0),
                "total_budgets": len(budgets),
                "total_asgs": len(as_data.get("autoscaling_groups", [])),
                "total_ecs_services": len(as_data.get("ecs_services", [])),
                "total_eks_nodegroups": len(as_data.get("eks_nodegroups", [])),
                "tagging_coverage_pct": instance_categorization.get("tagging_coverage_pct", 0.0),
                "service_errors_count": len(service_errors),
            },
        }
