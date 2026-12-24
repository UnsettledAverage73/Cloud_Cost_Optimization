"""
CloudPulse Priority Auto Turn-On Automation Engine
Prioritises reliable, zero-friction automated instance startup alongside scheduled shutdowns.
Implements and compares 4 production automation techniques:
1. EventBridge Scheduler + Lambda (serverless, tag-driven cron, decoupled from dashboard backend)
2. AWS Systems Manager (SSM) State Manager (IAM/CloudTrail audited, multi-tier DB-before-app startup)
3. On-Demand Wake-Up (API / Slack webhook + automatic TTL shutdown timer)
4. Queue/Traffic-Based Scale-from-Zero (ASG/SQS & KEDA autonomous spin-up when workload arrives)
"""

import hashlib
import hmac
import logging
import os
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

try:
    from database.connection import SyncSessionLocal, is_operational_db_available
    from database.models import ScheduleOverride
    from remediation.actions import SafeRemediationExecutor
    from services.environment_scheduler import (
        START_WAVE_ORDER,
        STOP_WAVE_ORDER,
        environment_scheduler,
        sign_override_token,
    )
except ImportError:
    from backend.database.connection import SyncSessionLocal, is_operational_db_available
    from backend.database.models import ScheduleOverride
    from backend.remediation.actions import SafeRemediationExecutor
    from backend.services.environment_scheduler import (
        START_WAVE_ORDER,
        STOP_WAVE_ORDER,
        environment_scheduler,
        sign_override_token,
    )

logger = logging.getLogger("cloudpulse.auto_turnon")

PRIORITY_RANK = {"critical": 0, "high": 1, "normal": 2, "low": 3}

AUTO_TURNON_STRATEGIES: Dict[str, Dict[str, Any]] = {
    "eventbridge_lambda": {
        "id": "eventbridge_lambda",
        "name": "EventBridge Scheduler + Lambda",
        "tagline": "Serverless, tag-driven cron scheduling with zero idle cost and decoupled from the dashboard backend.",
        "idle_cost": "Zero (pay-per-invocation)",
        "decoupled_from_backend": True,
        "audit_trail": "CloudWatch Logs + Lambda execution role + CloudTrail",
        "multi_tier_ordering": "Supported via Lambda dependency waves",
        "max_savings_profile": "High (fixed off-hours, ~60-71% savings)",
        "cold_start_behavior": "Pre-warmed before working hours (zero team wait)",
        "best_for": [
            "Dev/QA/Staging environments with predictable working hours",
            "Teams wanting zero dependency on CloudPulse uptime",
            "Multi-account rollouts using tag selectors",
        ],
    },
    "ssm_state_manager": {
        "id": "ssm_state_manager",
        "name": "AWS Systems Manager (SSM) State Manager",
        "tagline": "Built-in IAM/CloudTrail auditing and ordered multi-tier startup (e.g., database before app server).",
        "idle_cost": "Zero (native AWS service)",
        "decoupled_from_backend": True,
        "audit_trail": "Native IAM + CloudTrail + SSM Automation execution history",
        "multi_tier_ordering": "Native sequential steps + health/readiness waits",
        "max_savings_profile": "High (fixed off-hours, ~60-71% savings)",
        "cold_start_behavior": "Sequenced DB-before-app startup ensures healthy boot",
        "best_for": [
            "Regulated enterprises requiring native IAM & CloudTrail audit evidence",
            "Multi-tier stacks where RDS/Aurora must be available before app servers boot",
            "Complex maintenance windows and drift-enforced start/stop state",
        ],
    },
    "on_demand_wakeup": {
        "id": "on_demand_wakeup",
        "name": "On-Demand Wake-Up (API / Slack Webhook + TTL)",
        "tagline": "Instances remain off until triggered on demand, paired with an automatic shutdown timer for maximum savings.",
        "idle_cost": "Minimal (only runs when explicitly woken)",
        "decoupled_from_backend": False,
        "audit_trail": "CloudPulse ScheduleOverride + HMAC token + Slack actor log",
        "multi_tier_ordering": "Native START_WAVE_ORDER (DBs -> ASGs -> Apps)",
        "max_savings_profile": "Maximum (~80-95% savings for sporadic environments)",
        "cold_start_behavior": "1-5 min wake-up on Slack/API trigger with auto-TTL timer",
        "best_for": [
            "Sporadic QA, demo, preview, or sandbox environments",
            "Weekend/after-hours access without leaving environments running 24/7",
            "Remote/async teams working irregular hours",
        ],
    },
    "queue_traffic_scale_from_zero": {
        "id": "queue_traffic_scale_from_zero",
        "name": "Queue / Traffic-Based Scale-from-Zero (ASG / SQS)",
        "tagline": "Fully autonomous spin-up only when active workload arrives.",
        "idle_cost": "Zero when queue/traffic is empty",
        "decoupled_from_backend": True,
        "audit_trail": "CloudWatch Alarms + ASG Scaling Activity + CloudTrail",
        "multi_tier_ordering": "Event-driven per worker tier (ASG/SQS or KEDA)",
        "max_savings_profile": "Maximum (~85-98% savings for bursty/batch jobs)",
        "cold_start_behavior": "Autonomous spin-up when ApproximateNumberOfMessagesVisible > 0",
        "best_for": [
            "Async batch workers, ML pipelines, ETL consumers, webhook processors",
            "Bursty internal tools with long idle gaps between jobs",
            "Kubernetes queue consumers (via KEDA ScaledObject)",
        ],
    },
}


def verify_slack_signature(
    timestamp: Optional[str],
    raw_body: bytes,
    signature: Optional[str],
    signing_secret: Optional[str] = None,
) -> bool:
    """Verifies Slack v0 HMAC-SHA256 webhook signature when SLACK_SIGNING_SECRET is configured."""
    secret = (signing_secret if signing_secret is not None else os.getenv("SLACK_SIGNING_SECRET", "")).strip()
    if not secret:
        return True  # Unconfigured dev mode
    if not timestamp or not signature:
        return False
    try:
        if abs(time.time() - float(timestamp)) > 300:
            return False
    except ValueError:
        return False
    basestring = f"v0:{timestamp}:{raw_body.decode('utf-8')}".encode("utf-8")
    expected = "v0=" + hmac.new(secret.encode("utf-8"), basestring, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


def _cron_from_hhmm(hhmm: str, days: str = "MON-FRI") -> str:
    try:
        hh, mm = str(hhmm).split(":")[:2]
        return f"cron({int(mm)} {int(hh)} ? * {days} *)"
    except Exception:
        return f"cron(0 8 ? * {days} *)"


class AutoTurnOnAutomationService:
    """Coordinates priority automated startup, alternative technique generation, and on-demand wake-up TTL leases."""

    def __init__(self):
        self._wakeups: Dict[str, Dict[str, Any]] = {}

    # ------------------------------------------------------------------
    # Strategy Comparison & Recommendation
    # ------------------------------------------------------------------
    def list_strategies(self) -> List[Dict[str, Any]]:
        return list(AUTO_TURNON_STRATEGIES.values())

    def recommend_strategy(self, profile: Dict[str, Any]) -> Dict[str, Any]:
        """Scores the 4 auto turn-on techniques against a workload profile."""
        scores = {k: 0 for k in AUTO_TURNON_STRATEGIES}
        reasons: Dict[str, List[str]] = {k: [] for k in AUTO_TURNON_STRATEGIES}

        if profile.get("event_or_queue_driven") or profile.get("workload_type") in ("batch", "worker", "queue", "etl"):
            scores["queue_traffic_scale_from_zero"] += 5
            reasons["queue_traffic_scale_from_zero"].append("Workload is queue/event-driven; spins up autonomously only when work arrives.")

        if profile.get("sporadic_usage") or profile.get("environment") in ("sandbox", "preview", "demo"):
            scores["on_demand_wakeup"] += 5
            reasons["on_demand_wakeup"].append("Sporadic usage benefits most from staying off until triggered with a TTL timer.")

        if profile.get("audit_compliance_required") or profile.get("multi_tier_dependencies"):
            scores["ssm_state_manager"] += 4
            reasons["ssm_state_manager"].append("Native IAM/CloudTrail audit trail and ordered DB-before-app Automation steps.")

        if profile.get("predictable_hours", True):
            scores["eventbridge_lambda"] += 4
            reasons["eventbridge_lambda"].append("Predictable working hours fit serverless EventBridge cron schedules with zero idle cost.")
            scores["ssm_state_manager"] += 2

        if profile.get("decoupled_from_backend", True):
            scores["eventbridge_lambda"] += 2
            scores["ssm_state_manager"] += 2
            scores["queue_traffic_scale_from_zero"] += 2

        if profile.get("max_savings_priority"):
            scores["on_demand_wakeup"] += 2
            scores["queue_traffic_scale_from_zero"] += 2

        ranked = sorted(scores.items(), key=lambda item: item[1], reverse=True)
        winner_id = ranked[0][0]
        return {
            "recommended_strategy": AUTO_TURNON_STRATEGIES[winner_id],
            "scores": [{"strategy_id": sid, "score": sc, "reasons": reasons[sid]} for sid, sc in ranked],
            "fallback_note": "Combine EventBridge/SSM scheduled wake-up for core dev hours with On-Demand Wake-Up (+TTL) for ad-hoc evening access.",
        }

    # ------------------------------------------------------------------
    # Ready-to-Deploy Infrastructure & Automation Generators
    # ------------------------------------------------------------------
    def generate_artifact(self, strategy_id: str, config: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        cfg = config or {}
        sid = (strategy_id or "eventbridge_lambda").strip().lower()
        if sid == "eventbridge_lambda":
            return self.generate_eventbridge_lambda_bundle(cfg)
        if sid == "ssm_state_manager":
            return self.generate_ssm_state_manager_bundle(cfg)
        if sid == "on_demand_wakeup":
            return self.generate_on_demand_wakeup_bundle(cfg)
        if sid == "queue_traffic_scale_from_zero":
            return self.generate_queue_scale_from_zero_bundle(cfg)
        raise ValueError(f"Unsupported turn-on strategy '{strategy_id}'. Valid options: {list(AUTO_TURNON_STRATEGIES.keys())}")

    def generate_eventbridge_lambda_bundle(self, cfg: Dict[str, Any]) -> Dict[str, Any]:
        env_tag_key = cfg.get("tag_key", "Environment")
        env_tag_value = cfg.get("tag_value", "dev")
        timezone_name = cfg.get("timezone", "Asia/Kolkata")
        start_time = cfg.get("start_time", "08:00")
        stop_time = cfg.get("stop_time", "20:00")
        days = cfg.get("days", "MON-FRI")
        region = cfg.get("region", "us-east-1")
        start_cron = _cron_from_hhmm(start_time, days)
        stop_cron = _cron_from_hhmm(stop_time, days)

        lambda_code = f'''"""Serverless Tag-Driven Auto Start/Stop Handler (EventBridge Scheduler)."""
import os
import boto3

EXCLUDE_VALUES = {{"24x7", "always-on", "never", "false", "disabled"}}
PROTECTED_ENVS = {{"prod", "production", "live"}}

def _tags_map(raw_tags):
    return {{t.get("Key", "").lower(): t.get("Value", "").lower() for t in (raw_tags or [])}}

def lambda_handler(event, context):
    action = str(event.get("action", "START")).upper()  # START | STOP
    tag_key = event.get("tag_key", "{env_tag_key}")
    tag_val = event.get("tag_value", "{env_tag_value}")
    region = os.environ.get("TARGET_REGION", "{region}")
    ec2 = boto3.client("ec2", region_name=region)
    rds = boto3.client("rds", region_name=region)

    # 1. Start RDS DBs first on START (skip on prod / 24x7 tags)
    rds_targets = []
    for db in rds.describe_db_instances().get("DBInstances", []):
        tags = _tags_map(db.get("TagList"))
        if tags.get(tag_key.lower()) != tag_val.lower():
            continue
        if tags.get("environment") in PROTECTED_ENVS or tags.get("schedule") in EXCLUDE_VALUES:
            continue
        rds_targets.append((db["DBInstanceIdentifier"], db.get("DBInstanceStatus")))

    # 2. Discover tagged EC2 instances
    resp = ec2.describe_instances(Filters=[{{"Name": f"tag:{{tag_key}}", "Values": [tag_val]}}])
    ec2_ids = []
    for res in resp.get("Reservations", []):
        for inst in res.get("Instances", []):
            tags = _tags_map(inst.get("Tags"))
            if tags.get("environment") in PROTECTED_ENVS or tags.get("schedule") in EXCLUDE_VALUES:
                continue
            state = inst.get("State", {{}}).get("Name")
            if (action == "START" and state == "stopped") or (action == "STOP" and state == "running"):
                ec2_ids.append(inst["InstanceId"])

    if action == "START":
        for db_id, status in rds_targets:
            if status == "stopped":
                rds.start_db_instance(DBInstanceIdentifier=db_id)
        if ec2_ids:
            ec2.start_instances(InstanceIds=ec2_ids)
    else:
        if ec2_ids:
            ec2.stop_instances(InstanceIds=ec2_ids)
        for db_id, status in rds_targets:
            if status == "available":
                rds.stop_db_instance(DBInstanceIdentifier=db_id)

    return {{"action": action, "ec2_count": len(ec2_ids), "rds_count": len(rds_targets)}}
'''

        terraform_hcl = f'''# EventBridge Scheduler + Lambda (Zero Idle Cost, Decoupled from Dashboard)
resource "aws_lambda_function" "cloudpulse_auto_turnon" {{
  function_name = "cloudpulse-auto-turnon-{env_tag_value}"
  runtime       = "python3.12"
  handler       = "handler.lambda_handler"
  role          = aws_iam_role.cloudpulse_scheduler_lambda.arn
  filename      = "auto_turnon_lambda.zip"
  timeout       = 60
  environment {{
    variables = {{ TARGET_REGION = "{region}" }}
  }}
}}

resource "aws_scheduler_schedule" "auto_start_{env_tag_value}" {{
  name                         = "cloudpulse-start-{env_tag_value}"
  schedule_expression          = "{start_cron}"
  schedule_expression_timezone = "{timezone_name}"
  flexible_time_window {{ mode = "OFF" }}

  target {{
    arn      = aws_lambda_function.cloudpulse_auto_turnon.arn
    role_arn = aws_iam_role.eventbridge_invoke_lambda.arn
    input = jsonencode({{
      action    = "START"
      tag_key   = "{env_tag_key}"
      tag_value = "{env_tag_value}"
    }})
  }}
}}

resource "aws_scheduler_schedule" "auto_stop_{env_tag_value}" {{
  name                         = "cloudpulse-stop-{env_tag_value}"
  schedule_expression          = "{stop_cron}"
  schedule_expression_timezone = "{timezone_name}"
  flexible_time_window {{ mode = "OFF" }}

  target {{
    arn      = aws_lambda_function.cloudpulse_auto_turnon.arn
    role_arn = aws_iam_role.eventbridge_invoke_lambda.arn
    input = jsonencode({{
      action    = "STOP"
      tag_key   = "{env_tag_key}"
      tag_value = "{env_tag_value}"
    }})
  }}
}}
'''
        return {
            "strategy_id": "eventbridge_lambda",
            "strategy": AUTO_TURNON_STRATEGIES["eventbridge_lambda"],
            "config": {
                "tag_key": env_tag_key,
                "tag_value": env_tag_value,
                "timezone": timezone_name,
                "start_cron": start_cron,
                "stop_cron": stop_cron,
                "region": region,
            },
            "artifacts": {
                "terraform_hcl": terraform_hcl,
                "lambda_python": lambda_code,
            },
        }

    def generate_ssm_state_manager_bundle(self, cfg: Dict[str, Any]) -> Dict[str, Any]:
        env_tag_value = cfg.get("tag_value", "dev")
        db_identifier = cfg.get("db_identifier", f"{env_tag_value}-postgres")
        asg_name = cfg.get("asg_name", f"{env_tag_value}-app-asg")
        instance_ids = cfg.get("instance_ids") or ["i-0123456789abcdef0"]
        timezone_name = cfg.get("timezone", "Asia/Kolkata")
        start_time = cfg.get("start_time", "08:00")
        days = cfg.get("days", "MON-FRI")
        start_cron = _cron_from_hhmm(start_time, days)

        ssm_yaml = f'''schemaVersion: '0.3'
description: 'CloudPulse Ordered Multi-Tier Startup ({env_tag_value}): DB -> ASG -> App Servers (IAM/CloudTrail audited)'
assumeRole: '{{{{ AutomationAssumeRole }}}}'
parameters:
  AutomationAssumeRole:
    type: String
    description: 'IAM role ARN with ssm/rds/ec2/autoscaling start permissions'
  DBInstanceIdentifier:
    type: String
    default: '{db_identifier}'
  AutoScalingGroupName:
    type: String
    default: '{asg_name}'
  AppInstanceIds:
    type: StringList
    default: {instance_ids}
mainSteps:
  - name: StartDatabaseTier
    action: aws:executeAwsApi
    inputs:
      Service: rds
      Api: StartDBInstance
      DBInstanceIdentifier: '{{{{ DBInstanceIdentifier }}}}'
    nextStep: WaitForDatabaseAvailable
  - name: WaitForDatabaseAvailable
    action: aws:waitForAwsResourceProperty
    timeoutSeconds: 600
    inputs:
      Service: rds
      Api: DescribeDBInstances
      DBInstanceIdentifier: '{{{{ DBInstanceIdentifier }}}}'
      PropertySelector: '$.DBInstances[0].DBInstanceStatus'
      DesiredValues:
        - available
    nextStep: RestoreAutoScalingTier
  - name: RestoreAutoScalingTier
    action: aws:executeAwsApi
    inputs:
      Service: autoscaling
      Api: UpdateAutoScalingGroup
      AutoScalingGroupName: '{{{{ AutoScalingGroupName }}}}'
      MinSize: {int(cfg.get("asg_min_size", 1))}
      DesiredCapacity: {int(cfg.get("asg_desired_capacity", 2))}
    nextStep: StartAppInstances
  - name: StartAppInstances
    action: aws:changeInstanceState
    inputs:
      InstanceIds: '{{{{ AppInstanceIds }}}}'
      DesiredState: running
    isEnd: true
'''
        terraform_hcl = f'''resource "aws_ssm_document" "ordered_startup_{env_tag_value}" {{
  name            = "CloudPulse-OrderedStartup-{env_tag_value}"
  document_type   = "Automation"
  document_format = "YAML"
  content         = file("${{path.module}}/ssm_ordered_startup_{env_tag_value}.yaml")
}}

resource "aws_ssm_association" "ordered_startup_schedule_{env_tag_value}" {{
  name                = aws_ssm_document.ordered_startup_{env_tag_value}.name
  schedule_expression = "{start_cron}"
  parameters = {{
    AutomationAssumeRole = aws_iam_role.ssm_automation_startup.arn
    DBInstanceIdentifier = "{db_identifier}"
    AutoScalingGroupName = "{asg_name}"
  }}
  compliance_severity = "MEDIUM"
}}
'''
        return {
            "strategy_id": "ssm_state_manager",
            "strategy": AUTO_TURNON_STRATEGIES["ssm_state_manager"],
            "config": {"timezone": timezone_name, "start_cron": start_cron, "db_identifier": db_identifier, "asg_name": asg_name},
            "artifacts": {
                "ssm_automation_yaml": ssm_yaml,
                "terraform_hcl": terraform_hcl,
            },
        }

    def generate_on_demand_wakeup_bundle(self, cfg: Dict[str, Any]) -> Dict[str, Any]:
        env_tag_value = cfg.get("tag_value", "staging")
        ttl_minutes = int(cfg.get("ttl_minutes", 120))
        base_url = cfg.get("api_base_url", "https://finops.internal.enterprise.corp")

        api_snippet = (
            f"curl -X POST '{base_url}/api/v2/schedules/turn-on/wake' \\\n"
            f"  -H 'Content-Type: application/json' \\\n"
            f"  -H 'X-API-Key: $CLOUDPULSE_API_KEY' \\\n"
            f"  -d '{{\"environment\": \"{env_tag_value}\", \"ttl_minutes\": {ttl_minutes}, \"dry_run\": false}}'"
        )
        slack_manifest = f'''display_information:
  name: CloudPulse Wake-Up
features:
  slash_commands:
    - command: /cloudpulse
      url: {base_url}/api/v2/schedules/turn-on/wake/slack
      description: Wake up non-prod environments on demand with auto-shutdown TTL
      usage_hint: wake {env_tag_value} {ttl_minutes}
'''
        return {
            "strategy_id": "on_demand_wakeup",
            "strategy": AUTO_TURNON_STRATEGIES["on_demand_wakeup"],
            "config": {"environment": env_tag_value, "ttl_minutes": ttl_minutes},
            "artifacts": {
                "api_curl": api_snippet,
                "slack_app_manifest_yaml": slack_manifest,
            },
        }

    def generate_queue_scale_from_zero_bundle(self, cfg: Dict[str, Any]) -> Dict[str, Any]:
        name = cfg.get("name", "async-worker")
        namespace = cfg.get("namespace", "staging")
        queue_name = cfg.get("queue_name", f"{name}-jobs")
        max_size = int(cfg.get("max_size", 5))
        region = cfg.get("region", "us-east-1")

        terraform_hcl = f'''# Autonomous Queue-Based Scale-from-Zero (ASG + SQS + CloudWatch Alarm)
resource "aws_sqs_queue" "{name.replace('-', '_')}" {{
  name = "{queue_name}"
}}

resource "aws_autoscaling_group" "{name.replace('-', '_')}_asg" {{
  name             = "{name}-asg"
  min_size         = 0
  desired_capacity = 0
  max_size         = {max_size}
  # launch_template and vpc_zone_identifier omitted for brevity
}}

resource "aws_autoscaling_policy" "scale_from_zero" {{
  name                   = "{name}-scale-from-zero"
  autoscaling_group_name = aws_autoscaling_group.{name.replace('-', '_')}_asg.name
  scaling_adjustment     = 1
  adjustment_type        = "ExactCapacity"
  cooldown               = 120
}}

resource "aws_autoscaling_policy" "scale_to_zero" {{
  name                   = "{name}-scale-to-zero"
  autoscaling_group_name = aws_autoscaling_group.{name.replace('-', '_')}_asg.name
  scaling_adjustment     = 0
  adjustment_type        = "ExactCapacity"
  cooldown               = 300
}}

resource "aws_cloudwatch_metric_alarm" "sqs_has_work" {{
  alarm_name          = "{name}-sqs-non-empty"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  dimensions          = {{ QueueName = aws_sqs_queue.{name.replace('-', '_')}.name }}
  alarm_actions       = [aws_autoscaling_policy.scale_from_zero.arn]
  ok_actions          = [aws_autoscaling_policy.scale_to_zero.arn]
}}
'''
        keda_yaml = f'''apiVersion: keda.sh/v1alpha1
kind: ScaledObject
metadata:
  name: {name}-sqs-scaler
  namespace: {namespace}
spec:
  scaleTargetRef:
    name: {name}
  minReplicaCount: 0
  maxReplicaCount: {max_size}
  cooldownPeriod: 300
  pollingInterval: 15
  triggers:
    - type: aws-sqs-queue
      metadata:
        queueURL: https://sqs.{region}.amazonaws.com/ACCOUNT_ID/{queue_name}
        queueLength: "5"
        awsRegion: "{region}"
'''
        return {
            "strategy_id": "queue_traffic_scale_from_zero",
            "strategy": AUTO_TURNON_STRATEGIES["queue_traffic_scale_from_zero"],
            "config": {"name": name, "queue_name": queue_name, "max_size": max_size, "region": region},
            "artifacts": {
                "terraform_hcl": terraform_hcl,
                "keda_sqs_scaledobject_yaml": keda_yaml,
            },
        }

    # ------------------------------------------------------------------
    # Priority On-Demand Wake-Up Runtime + Auto-Shutdown TTL Timer
    # ------------------------------------------------------------------
    def _resolve_wake_targets(
        self,
        inventory: Dict[str, Any],
        k8s_workloads: Optional[List[Dict[str, Any]]] = None,
        resource_ids: Optional[List[str]] = None,
        environment: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        if environment:
            pseudo_policy = {
                "target_selector": {"env_in": [environment.lower()]},
                "resource_types": ["ec2", "rds_instance", "rds_cluster", "asg", "ecs_service", "eks_nodegroup", "k8s_namespace"],
            }
            targets = environment_scheduler.resolve_targets(pseudo_policy, inventory, k8s_workloads=k8s_workloads)
            if resource_ids:
                wanted = set(resource_ids)
                targets = [t for t in targets if t["resource_id"] in wanted]
        elif resource_ids:
            wanted = set(resource_ids)
            pseudo_policy = {
                "target_selector": {},
                "resource_types": ["ec2", "rds_instance", "rds_cluster", "asg", "ecs_service", "eks_nodegroup", "k8s_namespace"],
            }
            targets = [
                t for t in environment_scheduler.resolve_targets(pseudo_policy, inventory, k8s_workloads=k8s_workloads)
                if t["resource_id"] in wanted
            ]
            found_ids = {t["resource_id"] for t in targets}
            for rid in resource_ids:
                if rid not in found_ids:
                    rtype = "rds_instance" if rid.startswith("db-") else "ec2"
                    targets.append({
                        "resource_type": rtype,
                        "resource_id": rid,
                        "name": rid,
                        "tags": {},
                        "start_action": "start_rds_instance" if rtype == "rds_instance" else "start_instance",
                        "stop_action": "stop_rds_instance" if rtype == "rds_instance" else "stop_instance",
                    })
        else:
            targets = []

        # Sort each wave by startup priority tag (critical -> high -> normal -> low)
        def _prio_key(item: Dict[str, Any]) -> int:
            tags = {str(k).lower(): str(v).lower() for k, v in (item.get("tags") or {}).items()}
            p = tags.get("finops:startup_priority") or tags.get("startup_priority") or tags.get("priority") or "normal"
            return PRIORITY_RANK.get(p, 2)

        targets.sort(key=_prio_key)
        return targets

    def wake_up(
        self,
        inventory: Dict[str, Any],
        k8s_workloads: Optional[List[Dict[str, Any]]] = None,
        resource_ids: Optional[List[str]] = None,
        environment: Optional[str] = None,
        ttl_minutes: int = 120,
        requested_by: str = "operator",
        reason: str = "On-demand wake-up",
        session=None,
        dry_run: bool = True,
        now_dt: Optional[datetime] = None,
    ) -> Dict[str, Any]:
        """Wakes targets in dependency order (DBs -> ASGs -> Apps) and arms an automatic TTL shutdown timer."""
        now = now_dt or datetime.now(timezone.utc)
        ttl_clamped = max(1, min(int(ttl_minutes), 1440))
        auto_shutdown_at = now + timedelta(minutes=ttl_clamped)

        targets = self._resolve_wake_targets(
            inventory=inventory,
            k8s_workloads=k8s_workloads,
            resource_ids=resource_ids,
            environment=environment,
        )
        if not targets:
            raise ValueError("No eligible non-production resources matched the wake-up request (prod & 24x7 assets are excluded).")

        executor = SafeRemediationExecutor(session=session)
        startup_waves: List[Dict[str, Any]] = []
        for idx, tier_types in enumerate(START_WAVE_ORDER, start=1):
            tier_targets = [t for t in targets if t["resource_type"] in tier_types]
            if not tier_targets:
                continue
            tier_results = []
            for t in tier_targets:
                res = executor.execute(
                    action=t["start_action"],
                    resource_id=t["resource_id"],
                    dry_run=dry_run,
                    tags=t.get("tags") or {},
                    extra_params=t.get("extra_params") or {},
                )
                tier_results.append({
                    "resource_id": t["resource_id"],
                    "resource_type": t["resource_type"],
                    "action": t["start_action"],
                    "status": "DRY_RUN" if dry_run else ("SUCCESS" if res.get("success") else "FAILED"),
                    "result": res,
                })
            startup_waves.append({
                "wave": idx,
                "resource_types": tier_types,
                "results": tier_results,
            })

        lease_id = str(uuid.uuid4())
        exp_ts = int(auto_shutdown_at.timestamp())
        lease = {
            "id": lease_id,
            "environment": environment,
            "targets": targets,
            "resource_ids": [t["resource_id"] for t in targets],
            "ttl_minutes": ttl_clamped,
            "requested_by": requested_by,
            "reason": reason,
            "dry_run": dry_run,
            "status": "ACTIVE",
            "startup_waves": startup_waves,
            "started_at": now.isoformat(),
            "auto_shutdown_at": auto_shutdown_at.isoformat(),
            "sleep_token": sign_override_token(lease_id, "STOP_NOW", exp_ts),
            "extend_token": sign_override_token(lease_id, "KEEP_RUNNING", exp_ts),
            "expires_ts": exp_ts,
            "_session_ref": session,
        }
        self._wakeups[lease_id] = lease

        # Persist TTL lease as ScheduleOverride so policy stop waves won't shut it down prematurely
        if is_operational_db_available() and SyncSessionLocal:
            try:
                with SyncSessionLocal() as db_sess:
                    for t in targets:
                        db_sess.add(ScheduleOverride(
                            id=uuid.uuid4(),
                            resource_id=t["resource_id"],
                            override_type="ON_DEMAND_WAKEUP",
                            approved_by=requested_by,
                            reason=f"Wake-up lease {lease_id}: {reason}",
                            expires_at=auto_shutdown_at,
                        ))
                    db_sess.commit()
            except Exception as exc:
                logger.debug(f"Wake-up lease DB persist fallback: {exc}")

        return self._public_lease(lease, now)

    def _public_lease(self, lease: Dict[str, Any], now: Optional[datetime] = None) -> Dict[str, Any]:
        cur = now or datetime.now(timezone.utc)
        remaining = 0
        try:
            exp = datetime.fromisoformat(lease["auto_shutdown_at"].replace("Z", "+00:00"))
            remaining = max(0, int((exp - cur).total_seconds()))
        except Exception:
            pass
        return {
            **{k: v for k, v in lease.items() if k not in ("targets", "_session_ref")},
            "remaining_seconds": remaining,
        }

    def list_wakeups(self, active_only: bool = False) -> List[Dict[str, Any]]:
        now = datetime.now(timezone.utc)
        items = list(self._wakeups.values())
        if active_only:
            items = [l for l in items if l.get("status") == "ACTIVE"]
        items.sort(key=lambda x: x.get("started_at", ""), reverse=True)
        return [self._public_lease(l, now) for l in items]

    def sleep_lease(
        self,
        lease_id: str,
        session=None,
        dry_run: Optional[bool] = None,
        reason: str = "Manual sleep requested",
        auto_expired: bool = False,
    ) -> Dict[str, Any]:
        lease = self._wakeups.get(lease_id)
        if not lease:
            raise KeyError(f"Wake-up lease '{lease_id}' not found.")
        if lease.get("status") in ("AUTO_STOPPED", "MANUAL_STOPPED"):
            return self._public_lease(lease)
        effective_dry_run = lease["dry_run"] if dry_run is None else dry_run
        effective_session = session if session is not None else lease.get("_session_ref")
        executor = SafeRemediationExecutor(session=effective_session)
        shutdown_waves: List[Dict[str, Any]] = []
        for idx, tier_types in enumerate(STOP_WAVE_ORDER, start=1):
            tier_targets = [t for t in lease.get("targets", []) if t["resource_type"] in tier_types]
            if not tier_targets:
                continue
            tier_results = []
            for t in tier_targets:
                res = executor.execute(
                    action=t["stop_action"],
                    resource_id=t["resource_id"],
                    dry_run=effective_dry_run,
                    tags=t.get("tags") or {},
                    extra_params=t.get("extra_params") or {},
                )
                tier_results.append({
                    "resource_id": t["resource_id"],
                    "resource_type": t["resource_type"],
                    "action": t["stop_action"],
                    "status": "DRY_RUN" if effective_dry_run else ("SUCCESS" if res.get("success") else "FAILED"),
                    "result": res,
                })
            shutdown_waves.append({"wave": idx, "resource_types": tier_types, "results": tier_results})

        lease["status"] = "AUTO_STOPPED" if auto_expired else "MANUAL_STOPPED"
        lease["shutdown_reason"] = reason
        lease["shutdown_waves"] = shutdown_waves
        lease["stopped_at"] = datetime.now(timezone.utc).isoformat()
        return self._public_lease(lease)

    def sweep_expired_wakeups(self, session=None, dry_run: Optional[bool] = None, now_dt: Optional[datetime] = None) -> List[Dict[str, Any]]:
        """Stops all on-demand wake-up leases whose automatic shutdown TTL timer has elapsed."""
        now = now_dt or datetime.now(timezone.utc)
        stopped = []
        for lease_id, lease in list(self._wakeups.items()):
            if lease.get("status") != "ACTIVE":
                continue
            try:
                exp = datetime.fromisoformat(lease["auto_shutdown_at"].replace("Z", "+00:00"))
                if now >= exp:
                    stopped.append(
                        self.sleep_lease(
                            lease_id,
                            session=session if session is not None else lease.get("_session_ref"),
                            dry_run=lease["dry_run"] if dry_run is None else dry_run,
                            reason="Automatic TTL shutdown timer expired.",
                            auto_expired=True,
                        )
                    )
            except Exception:
                continue
        return stopped

    def handle_slack_command(
        self,
        command_text: str,
        user_name: str,
        inventory: Dict[str, Any],
        k8s_workloads: Optional[List[Dict[str, Any]]] = None,
        session=None,
        dry_run: bool = True,
    ) -> Dict[str, Any]:
        """Parses Slack slash commands: `wake <env|resource_id> [ttl_minutes]`, `sleep <lease_id|env>`, `status`."""
        tokens = (command_text or "").strip().split()
        if not tokens or tokens[0].lower() in ("status", "list"):
            active = self.list_wakeups(active_only=True)
            lines = [
                f"• `{w['id'][:8]}` ({w.get('environment') or ','.join(w['resource_ids'])}) — auto-stops in {w['remaining_seconds'] // 60}m"
                for w in active
            ]
            msg = "Active wake-up leases:\n" + ("\n".join(lines) if lines else "None active.")
            return {"response_type": "ephemeral", "text": msg, "active_wakeups": active}

        verb = tokens[0].lower()
        if verb in ("wake", "start", "up"):
            if len(tokens) < 2:
                return {"response_type": "ephemeral", "text": "Usage: `/cloudpulse wake <env|resource_id> [ttl_minutes]`"}
            target = tokens[1]
            ttl = int(tokens[2]) if len(tokens) >= 3 and tokens[2].isdigit() else int(os.getenv("DEFAULT_WAKEUP_TTL_MINUTES", "120"))
            is_env = target.lower() in ("dev", "development", "qa", "test", "testing", "staging", "stage", "sandbox", "preview", "uat")
            lease = self.wake_up(
                inventory=inventory,
                k8s_workloads=k8s_workloads,
                environment=target.lower() if is_env else None,
                resource_ids=None if is_env else [target],
                ttl_minutes=ttl,
                requested_by=f"slack:{user_name}",
                reason=f"Slack command: /cloudpulse {command_text}",
                session=session,
                dry_run=dry_run,
            )
            mode_note = " (DRY-RUN)" if dry_run else ""
            return {
                "response_type": "in_channel",
                "text": (
                    f"⚡ Woke up `{', '.join(lease['resource_ids'])}`{mode_note} in DB-before-app order. "
                    f"Auto-shutdown timer armed for *{lease['ttl_minutes']} min* (`{lease['auto_shutdown_at']}`)."
                ),
                "lease": lease,
            }

        if verb in ("sleep", "stop", "down"):
            if len(tokens) < 2:
                return {"response_type": "ephemeral", "text": "Usage: `/cloudpulse sleep <lease_id|environment>`"}
            target = tokens[1]
            matched = [
                lid for lid, l in self._wakeups.items()
                if l.get("status") == "ACTIVE" and (lid.startswith(target) or l.get("environment") == target.lower())
            ]
            if not matched:
                return {"response_type": "ephemeral", "text": f"No active wake-up lease matched `{target}`."}
            stopped = [self.sleep_lease(lid, session=session, dry_run=dry_run, reason=f"Slack sleep by {user_name}") for lid in matched]
            return {
                "response_type": "in_channel",
                "text": f"🌙 Put {len(stopped)} wake-up lease(s) back to sleep in reverse dependency order.",
                "stopped": stopped,
            }

        return {"response_type": "ephemeral", "text": "Usage: `/cloudpulse wake <env|id> [ttl_min]` | `sleep <id|env>` | `status`"}


auto_turnon_automation = AutoTurnOnAutomationService()
