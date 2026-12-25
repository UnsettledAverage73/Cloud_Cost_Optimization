import uuid
from datetime import datetime, timezone
from sqlalchemy import (
    Column, String, Boolean, Numeric, Float, BigInteger, Integer,
    DateTime, ForeignKey, JSON, Index, PrimaryKeyConstraint, Text, TypeDecorator, CHAR
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID, JSONB as PG_JSONB
from sqlalchemy.orm import relationship

try:
    from database.connection import Base
except ImportError:
    from backend.database.connection import Base


class GUID(TypeDecorator):
    """Platform-independent UUID type: native PostgreSQL UUID, CHAR(36) on SQLite."""
    impl = CHAR
    cache_ok = True

    def load_dialect_impl(self, dialect):
        if dialect.name == "postgresql":
            return dialect.type_descriptor(PG_UUID(as_uuid=True))
        return dialect.type_descriptor(CHAR(36))

    def process_bind_param(self, value, dialect):
        if value is None:
            return value
        if dialect.name == "postgresql":
            return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))
        return str(value)

    def process_result_value(self, value, dialect):
        if value is None:
            return value
        if isinstance(value, uuid.UUID):
            return value
        return uuid.UUID(str(value))


JSONType = JSON().with_variant(PG_JSONB(), "postgresql")


class Organization(Base):
    __tablename__ = "organizations"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    name = Column(String(255), nullable=False)
    plan_tier = Column(String(50), default="enterprise", nullable=False)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    accounts = relationship("ConnectedAWSAccount", back_populates="organization", cascade="all, delete-orphan")
    findings = relationship("OptimizationFinding", back_populates="organization", cascade="all, delete-orphan")

    def to_dict(self):
        return {
            "id": str(self.id),
            "name": self.name,
            "plan_tier": self.plan_tier,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class APIKeyRecord(Base):
    """Hashed API key store for enterprise RBAC authentication."""
    __tablename__ = "api_keys"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    key_hash = Column(String(64), nullable=False, unique=True)
    key_prefix = Column(String(16), nullable=False)
    tenant_id = Column(String(128), nullable=False, default="org-default")
    user_email = Column(String(255), nullable=False)
    role = Column(String(50), nullable=False, default="VIEWER")
    is_active = Column(Boolean, nullable=False, default=True)
    expires_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("idx_api_keys_tenant", "tenant_id", "is_active"),
    )


class ConnectedAWSAccount(Base):
    __tablename__ = "connected_aws_accounts"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    organization_id = Column(GUID(), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False)
    account_id = Column(String(12), nullable=False)
    account_name = Column(String(255), nullable=False)
    role_arn = Column(String(512), nullable=False)
    external_id = Column(String(512), nullable=False)
    auth_method = Column(String(50), default="assume_role", nullable=False)
    regions = Column(JSONType, default=lambda: ["us-east-1"], nullable=False)
    status = Column(String(50), default="active", nullable=False)
    last_synced_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    organization = relationship("Organization", back_populates="accounts")
    resources = relationship("CloudResource", back_populates="account", cascade="all, delete-orphan")
    findings = relationship("OptimizationFinding", back_populates="account", cascade="all, delete-orphan")

    __table_args__ = (
        Index("idx_org_account", "organization_id", "account_id", unique=True),
    )

    def to_dict(self):
        return {
            "id": str(self.id),
            "organization_id": str(self.organization_id),
            "account_id": self.account_id,
            "account_name": self.account_name,
            "role_arn": self.role_arn,
            "external_id_present": bool(self.external_id),
            "auth_method": self.auth_method,
            "regions": self.regions,
            "status": self.status,
            "last_synced_at": self.last_synced_at.isoformat() if self.last_synced_at else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class CloudResource(Base):
    __tablename__ = "cloud_resources"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    account_id = Column(GUID(), ForeignKey("connected_aws_accounts.id", ondelete="CASCADE"), nullable=False)
    resource_id = Column(String(255), nullable=False)
    service = Column(String(50), nullable=False)
    region = Column(String(50), nullable=False)
    resource_type = Column(String(100), nullable=False)
    name = Column(String(255), nullable=True)
    state = Column(String(50), nullable=True)
    monthly_cost = Column(Numeric(10, 2), default=0.00, nullable=False)
    tags = Column(JSONType, default=dict, nullable=False)
    configuration = Column(JSONType, default=dict, nullable=False)
    is_orphaned = Column(Boolean, default=False, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    account = relationship("ConnectedAWSAccount", back_populates="resources")

    __table_args__ = (
        Index("idx_account_resource", "account_id", "resource_id", unique=True),
        Index("idx_res_service_region", "service", "region"),
        Index("idx_res_account_state", "account_id", "state"),
    )

    def to_dict(self):
        return {
            "id": str(self.id),
            "account_id": str(self.account_id),
            "resource_id": self.resource_id,
            "service": self.service,
            "region": self.region,
            "resource_type": self.resource_type,
            "name": self.name,
            "state": self.state,
            "monthly_cost": float(self.monthly_cost) if self.monthly_cost is not None else 0.0,
            "tags": self.tags,
            "configuration": self.configuration,
            "is_orphaned": self.is_orphaned,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class ResourceTelemetry(Base):
    """TimescaleDB Hypertable for high-frequency cloud metrics with full percentile statistics."""
    __tablename__ = "resource_telemetry"

    time = Column(DateTime(timezone=True), nullable=False)
    resource_id = Column(String(255), nullable=False)
    account_id = Column(GUID(), nullable=False)
    metric_name = Column(String(100), nullable=False)
    val_avg = Column(Float, nullable=True)
    val_max = Column(Float, nullable=True)
    val_p50 = Column(Float, nullable=True)
    val_p95 = Column(Float, nullable=True)
    val_p99 = Column(Float, nullable=True)
    sample_count = Column(Integer, nullable=True)
    window_days = Column(Integer, nullable=True)

    __table_args__ = (
        PrimaryKeyConstraint("time", "resource_id", "metric_name"),
        Index("idx_telemetry_res_time", "resource_id", "time"),
    )

    def to_dict(self):
        return {
            "time": self.time.isoformat() if self.time else None,
            "resource_id": self.resource_id,
            "account_id": str(self.account_id),
            "metric_name": self.metric_name,
            "val_avg": self.val_avg,
            "val_max": self.val_max,
            "val_p50": self.val_p50,
            "val_p95": self.val_p95,
            "val_p99": self.val_p99,
            "sample_count": self.sample_count,
            "window_days": self.window_days,
        }


class DailySpendRecord(Base):
    """TimescaleDB Hypertable conforming to FinOps FOCUS 1.0 standard."""
    __tablename__ = "daily_spend_records"

    time = Column(DateTime(timezone=True), nullable=False)
    account_id = Column(GUID(), nullable=False)
    service_name = Column(String(100), nullable=False)
    charge_category = Column(String(100), default="Usage", nullable=False)
    region = Column(String(50), nullable=False)
    billed_cost = Column(Numeric(12, 4), nullable=False)
    effective_cost = Column(Numeric(12, 4), nullable=False)

    __table_args__ = (
        PrimaryKeyConstraint("time", "account_id", "service_name", "region"),
        Index("idx_spend_time_svc", "time", "service_name"),
    )

    def to_dict(self):
        return {
            "time": self.time.isoformat() if self.time else None,
            "account_id": str(self.account_id),
            "service_name": self.service_name,
            "charge_category": self.charge_category,
            "region": self.region,
            "billed_cost": float(self.billed_cost),
            "effective_cost": float(self.effective_cost),
        }


class OptimizationFinding(Base):
    __tablename__ = "optimization_findings"

    id = Column(String(255), primary_key=True)
    organization_id = Column(GUID(), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False)
    account_id = Column(GUID(), ForeignKey("connected_aws_accounts.id", ondelete="CASCADE"), nullable=False)
    resource_id = Column(String(255), nullable=False)
    category = Column(String(100), nullable=False)
    title = Column(Text, nullable=False)
    description = Column(Text, nullable=True)
    monthly_savings = Column(Numeric(10, 2), nullable=False)
    effort = Column(String(50), default="Quick Win", nullable=False)
    action_type = Column(String(100), nullable=False)
    status = Column(String(50), default="open", nullable=False)
    iac_pr_url = Column(String(512), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    organization = relationship("Organization", back_populates="findings")
    account = relationship("ConnectedAWSAccount", back_populates="findings")

    __table_args__ = (
        Index("idx_findings_org_status", "organization_id", "status"),
        Index("idx_findings_acct_status", "account_id", "status"),
        Index("idx_findings_resource", "resource_id"),
    )

    def to_dict(self):
        return {
            "id": self.id,
            "organization_id": str(self.organization_id),
            "account_id": str(self.account_id),
            "resource_id": self.resource_id,
            "category": self.category,
            "title": self.title,
            "description": self.description,
            "monthly_savings": float(self.monthly_savings),
            "effort": self.effort,
            "action_type": self.action_type,
            "status": self.status,
            "iac_pr_url": self.iac_pr_url,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class RemediationAuditLedger(Base):
    __tablename__ = "remediation_audit_ledger"

    id = Column(Integer, primary_key=True, autoincrement=True)
    organization_id = Column(GUID(), nullable=True)
    action_type = Column(String(100), nullable=False)
    resource_id = Column(String(255), nullable=False)
    operator = Column(String(255), nullable=False, default="autonomous_agent")
    is_dry_run = Column(Boolean, nullable=False)
    status = Column(String(50), nullable=False)
    safety_snapshot_id = Column(String(255), nullable=True)
    parameters = Column(JSONType, default=dict, nullable=False)
    executed_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("idx_audit_org_time", "organization_id", "executed_at"),
        Index("idx_audit_resource_time", "resource_id", "executed_at"),
    )

    def to_dict(self):
        return {
            "id": self.id,
            "organization_id": str(self.organization_id) if self.organization_id else None,
            "action_type": self.action_type,
            "resource_id": self.resource_id,
            "operator": self.operator,
            "is_dry_run": self.is_dry_run,
            "status": self.status,
            "safety_snapshot_id": self.safety_snapshot_id,
            "parameters": self.parameters,
            "executed_at": self.executed_at.isoformat() if self.executed_at else None,
        }


class HolidayCalendar(Base):
    """Organization holiday & blackout calendar preventing automated starts/stops."""
    __tablename__ = "holiday_calendars"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    organization_id = Column(GUID(), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=True)
    name = Column(String(120), nullable=False)
    timezone = Column(String(50), default="UTC", nullable=False)
    holidays = Column(JSONType, default=list, nullable=False)  # list of "YYYY-MM-DD" strings
    blackout_windows = Column(JSONType, default=list, nullable=False)  # list of {"start": iso, "end": iso, "reason": str}
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    def to_dict(self):
        return {
            "id": str(self.id),
            "organization_id": str(self.organization_id) if self.organization_id else None,
            "name": self.name,
            "timezone": self.timezone,
            "holidays": self.holidays or [],
            "blackout_windows": self.blackout_windows or [],
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class EnvironmentSchedulePolicy(Base):
    """
    Tag/environment-scoped schedule policy covering VMs, RDS/Aurora databases,
    ASGs, ECS services, EKS nodegroups, and Kubernetes namespaces.
    """
    __tablename__ = "environment_schedule_policies"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    organization_id = Column(GUID(), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=True)
    account_id = Column(String(64), nullable=True)
    name = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)
    target_selector = Column(JSONType, default=dict, nullable=False)
    # e.g. {"env_in": ["dev", "qa", "staging"], "tags": {"Team": "platform"}, "exclude_tags": {"Schedule": "24x7"}}
    resource_types = Column(JSONType, default=lambda: ["ec2", "rds_instance", "rds_cluster", "asg", "ecs_service", "eks_nodegroup", "k8s_namespace"], nullable=False)
    timezone = Column(String(50), default="Asia/Kolkata", nullable=False)
    start_time = Column(String(10), nullable=False, default="08:00")
    stop_time = Column(String(10), nullable=False, default="20:00")

    monday = Column(Boolean, default=True, nullable=False)
    tuesday = Column(Boolean, default=True, nullable=False)
    wednesday = Column(Boolean, default=True, nullable=False)
    thursday = Column(Boolean, default=True, nullable=False)
    friday = Column(Boolean, default=True, nullable=False)
    saturday = Column(Boolean, default=False, nullable=False)
    sunday = Column(Boolean, default=False, nullable=False)

    holiday_calendar_id = Column(GUID(), ForeignKey("holiday_calendars.id", ondelete="SET NULL"), nullable=True)
    prewarm_minutes = Column(Integer, default=15, nullable=False)
    grace_period_minutes = Column(Integer, default=10, nullable=False)
    auto_enroll_new_resources = Column(Boolean, default=True, nullable=False)
    dry_run_only = Column(Boolean, default=False, nullable=False)
    enabled = Column(Boolean, default=True, nullable=False)
    saved_scaling_state = Column(JSONType, default=dict, nullable=False)

    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("idx_env_sched_enabled", "enabled", "account_id"),
    )

    def to_dict(self):
        return {
            "id": str(self.id),
            "organization_id": str(self.organization_id) if self.organization_id else None,
            "account_id": self.account_id,
            "name": self.name,
            "description": self.description,
            "target_selector": self.target_selector or {},
            "resource_types": self.resource_types or [],
            "timezone": self.timezone,
            "start_time": self.start_time,
            "stop_time": self.stop_time,
            "monday": self.monday,
            "tuesday": self.tuesday,
            "wednesday": self.wednesday,
            "thursday": self.thursday,
            "friday": self.friday,
            "saturday": self.saturday,
            "sunday": self.sunday,
            "holiday_calendar_id": str(self.holiday_calendar_id) if self.holiday_calendar_id else None,
            "prewarm_minutes": int(self.prewarm_minutes or 15),
            "grace_period_minutes": int(self.grace_period_minutes or 10),
            "auto_enroll_new_resources": bool(self.auto_enroll_new_resources),
            "dry_run_only": bool(self.dry_run_only),
            "enabled": bool(self.enabled),
            "saved_scaling_state": self.saved_scaling_state or {},
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class ScheduleOverride(Base):
    """Time-bounded operator override / snooze record for schedules."""
    __tablename__ = "schedule_overrides"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    policy_id = Column(GUID(), nullable=True)
    resource_id = Column(String(255), nullable=False)
    override_type = Column(String(50), nullable=False, default="KEEP_RUNNING")
    approved_by = Column(String(255), nullable=False, default="operator")
    reason = Column(Text, nullable=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("idx_sched_override_res", "resource_id", "expires_at"),
    )

    def to_dict(self):
        return {
            "id": str(self.id),
            "policy_id": str(self.policy_id) if self.policy_id else None,
            "resource_id": self.resource_id,
            "override_type": self.override_type,
            "approved_by": self.approved_by,
            "reason": self.reason,
            "expires_at": self.expires_at.isoformat() if self.expires_at else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class ScheduleWaveExecution(Base):
    """Tracks dependency-ordered multi-resource start/stop waves and rollback state."""
    __tablename__ = "schedule_wave_executions"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    policy_id = Column(GUID(), nullable=True)
    direction = Column(String(20), nullable=False)  # START | STOP | PREWARM
    status = Column(String(30), nullable=False, default="RUNNING")  # RUNNING | COMPLETED | PARTIAL | FAILED | DRY_RUN
    dry_run = Column(Boolean, nullable=False, default=True)
    waves = Column(JSONType, default=list, nullable=False)
    saved_state = Column(JSONType, default=dict, nullable=False)
    started_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    completed_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        Index("idx_wave_policy_started", "policy_id", "started_at"),
    )

    def to_dict(self):
        return {
            "id": str(self.id),
            "policy_id": str(self.policy_id) if self.policy_id else None,
            "direction": self.direction,
            "status": self.status,
            "dry_run": self.dry_run,
            "waves": self.waves or [],
            "saved_state": self.saved_state or {},
            "started_at": self.started_at.isoformat() if self.started_at else None,
            "completed_at": self.completed_at.isoformat() if self.completed_at else None,
        }


class Schedule(Base):
    """Central operational schedule defining on/off windows per instance or resource."""
    __tablename__ = "schedules"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    instance_id = Column(String(100), nullable=False)
    organization_id = Column(GUID(), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=True)
    timezone = Column(String(50), default="Asia/Kolkata", nullable=False)

    start_time = Column(String(10), nullable=False, default="08:00")
    stop_time = Column(String(10), nullable=False, default="20:00")

    monday = Column(Boolean, default=True, nullable=False)
    tuesday = Column(Boolean, default=True, nullable=False)
    wednesday = Column(Boolean, default=True, nullable=False)
    thursday = Column(Boolean, default=True, nullable=False)
    friday = Column(Boolean, default=True, nullable=False)
    saturday = Column(Boolean, default=False, nullable=False)
    sunday = Column(Boolean, default=False, nullable=False)

    prewarm_minutes = Column(BigInteger, default=15, nullable=False)
    grace_period_minutes = Column(BigInteger, default=10, nullable=False)
    enabled = Column(Boolean, default=True, nullable=False)

    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("idx_schedules_instance", "instance_id"),
    )

    def to_dict(self):
        return {
            "id": str(self.id),
            "instance_id": self.instance_id,
            "organization_id": str(self.organization_id) if self.organization_id else None,
            "timezone": self.timezone,
            "start_time": self.start_time,
            "stop_time": self.stop_time,
            "monday": self.monday,
            "tuesday": self.tuesday,
            "wednesday": self.wednesday,
            "thursday": self.thursday,
            "friday": self.friday,
            "saturday": self.saturday,
            "sunday": self.sunday,
            "prewarm_minutes": int(self.prewarm_minutes or 15),
            "grace_period_minutes": int(self.grace_period_minutes or 10),
            "enabled": self.enabled,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class ScheduledJob(Base):
    """Tracks state lifecycle of each scheduled optimization request."""
    __tablename__ = "scheduled_jobs"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    schedule_id = Column(GUID(), ForeignKey("schedules.id", ondelete="SET NULL"), nullable=True)
    instance_id = Column(String(100), nullable=False)
    action = Column(String(30), nullable=False)
    scheduled_at = Column(DateTime(timezone=True), nullable=False)
    status = Column(String(30), default="PENDING", nullable=False)
    reason = Column(Text, nullable=True)
    blocked_reason = Column(Text, nullable=True)
    execution_details = Column(JSONType, default=dict, nullable=False)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    executed_at = Column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        Index("idx_scheduled_jobs_status", "status", "scheduled_at"),
        Index("idx_scheduled_jobs_instance", "instance_id", "created_at"),
    )

    def to_dict(self):
        return {
            "id": str(self.id),
            "schedule_id": str(self.schedule_id) if self.schedule_id else None,
            "instance_id": self.instance_id,
            "action": self.action,
            "scheduled_at": self.scheduled_at.isoformat() if self.scheduled_at else None,
            "status": self.status,
            "reason": self.reason,
            "blocked_reason": self.blocked_reason,
            "execution_details": self.execution_details,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "executed_at": self.executed_at.isoformat() if self.executed_at else None,
        }


class AIUsageLedger(Base):
    """Tracks AI Gateway routing tiers, token usage, cache hits, coalescing, and cost per tenant."""
    __tablename__ = "ai_usage_ledger"

    id = Column(Integer, primary_key=True, autoincrement=True)
    tenant_id = Column(String(128), nullable=False, default="org-default")
    endpoint = Column(String(128), nullable=False, default="chat")
    task_tier = Column(String(32), nullable=False)  # tier0_zero_llm | tier1_fast | tier2_standard | tier3_frontier
    provider = Column(String(64), nullable=False)
    model = Column(String(128), nullable=False)
    cache_status = Column(String(32), nullable=False, default="miss")  # miss | exact_hit | semantic_hit | coalesced
    prompt_tokens = Column(Integer, nullable=False, default=0)
    completion_tokens = Column(Integer, nullable=False, default=0)
    estimated_cost_usd = Column(Float, nullable=False, default=0.0)
    latency_ms = Column(Float, nullable=False, default=0.0)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("idx_ai_usage_tenant_time", "tenant_id", "created_at"),
    )

    def to_dict(self):
        return {
            "id": self.id,
            "tenant_id": self.tenant_id,
            "endpoint": self.endpoint,
            "task_tier": self.task_tier,
            "provider": self.provider,
            "model": self.model,
            "cache_status": self.cache_status,
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "estimated_cost_usd": round(self.estimated_cost_usd, 6),
            "latency_ms": round(self.latency_ms, 2),
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class GPUException(Base):
    """Explicit time-bounded approval exceptions for expensive GPU/accelerator families."""
    __tablename__ = "gpu_exceptions"

    id = Column(GUID(), primary_key=True, default=uuid.uuid4)
    account_id = Column(String(64), nullable=True)
    resource_id_or_family = Column(String(255), nullable=False)
    provider = Column(String(32), nullable=False, default="aws")
    owner = Column(String(255), nullable=False)
    justification = Column(Text, nullable=False)
    max_monthly_budget_usd = Column(Float, nullable=False, default=1000.0)
    status = Column(String(32), nullable=False, default="pending")  # pending | approved | rejected | expired | revoked
    approved_by = Column(String(255), nullable=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("idx_gpu_exc_target", "resource_id_or_family", "status"),
    )

    def to_dict(self):
        return {
            "id": str(self.id),
            "account_id": self.account_id,
            "resource_id_or_family": self.resource_id_or_family,
            "provider": self.provider,
            "owner": self.owner,
            "justification": self.justification,
            "max_monthly_budget_usd": float(self.max_monthly_budget_usd),
            "status": self.status,
            "approved_by": self.approved_by,
            "expires_at": self.expires_at.isoformat() if self.expires_at else None,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class SLAWatchRecord(Base):
    """Durable store for post-remediation SLA watchdogs."""
    __tablename__ = "sla_watches"

    watch_id = Column(String(128), primary_key=True)
    resource_id = Column(String(255), nullable=False)
    status = Column(String(32), nullable=False, default="MONITORING")
    sla_breached = Column(Boolean, nullable=False, default=False)
    payload = Column(JSONType, default=dict, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("idx_sla_status_breached", "status", "sla_breached"),
        Index("idx_sla_resource", "resource_id"),
    )


class GitOpsPullRequestRecord(Base):
    """Durable store for generated GitOps PR packages and rollback PRs."""
    __tablename__ = "gitops_pull_requests"

    pr_id = Column(String(64), primary_key=True)
    repo_name = Column(String(255), nullable=False)
    branch_name = Column(String(255), nullable=False)
    title = Column(Text, nullable=False)
    status = Column(String(32), nullable=False, default="pr_ready")
    estimated_monthly_savings = Column(Float, nullable=False, default=0.0)
    is_rollback = Column(Boolean, nullable=False, default=False)
    payload = Column(JSONType, default=dict, nullable=False)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        Index("idx_gitops_pr_created", "created_at"),
        Index("idx_gitops_pr_status_rollback", "status", "is_rollback"),
    )


class BrowserSessionRecord(Base):
    """Durable, encrypted store for isolated per-browser session buckets."""
    __tablename__ = "browser_sessions"

    session_id = Column(String(128), primary_key=True)
    encrypted_payload = Column(JSONType, default=dict, nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    updated_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    __table_args__ = (
        Index("idx_browser_sessions_expires", "expires_at"),
    )
