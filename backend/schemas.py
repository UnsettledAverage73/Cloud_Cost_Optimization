from pydantic import BaseModel, Field, ConfigDict, field_validator
from typing import List, Optional, Literal

# --- INGESTION & RESOURCE SCHEMAS ---
class NodeSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True, extra="allow")
    instance_id: str
    name: Optional[str] = "unnamed-node"
    type: Optional[str] = None
    instance_type: Optional[str] = None
    state: str
    platform: Optional[str] = "linux"
    os_family: Optional[str] = "linux"
    os_distro: Optional[str] = "Linux/UNIX"
    platform_details: Optional[str] = None
    department: Optional[str] = "Unassigned"
    team: Optional[str] = "unallocated"
    role_group: Optional[str] = "Unassigned"
    environment: Optional[str] = "production"
    workload: Optional[str] = None
    aws_group_source: Optional[str] = None
    tag_compliant: Optional[bool] = None
    architecture: Optional[str] = "x86_64"
    availability_zone: Optional[str] = "us-east-1a"
    region: Optional[str] = "us-east-1"
    public_ip: Optional[str] = None
    private_ip: Optional[str] = None
    vpc_id: Optional[str] = None
    subnet_id: Optional[str] = None
    key_name: Optional[str] = None
    image_id: Optional[str] = None
    launch_time: Optional[str] = None
    lifecycle: Optional[str] = "on-demand"
    volumes: int = 0
    attached_volume_ids: Optional[List[str]] = None
    cost: float = 12.40

class EBSVolumeSchema(BaseModel):
    volume_id: str
    size_gb: int
    volume_type: str
    iops: Optional[int] = 3000
    status: str
    is_orphaned: bool = False
    cost: float = 8.00

class ElasticIPSchema(BaseModel):
    public_ip: str
    is_unattached: bool
    estimated_monthly_cost: float = 3.60

class SecurityGroupSchema(BaseModel):
    group_id: str
    group_name: str
    is_publicly_exposed: bool
    exposed_ports: List[int]

class TelemetryPointSchema(BaseModel):
    timestamp: str
    cpu_utilization: float
    mem_used_percent: float
    net_in_mb: Optional[float] = 120.5
    net_out_mb: Optional[float] = 340.2

# --- FULL INGESTION PAYLOAD SCHEMA ---
class IngestionPayload(BaseModel):
    metadata: dict
    compute: dict
    ec2_other_resources: dict
    telemetry: List[TelemetryPointSchema]

# --- CONNECT CLOUD CREDENTIALS SCHEMA ---
AuthMethodType = Literal["iam_role", "keys", "learner_lab", "sso", "builder_id"]


class CloudConnectRequest(BaseModel):
    provider: str = "AWS"  # "AWS", "GCP", or "Azure"
    account_name: str = "AWS Account"
    auth_method: AuthMethodType = "keys"
    access_key: Optional[str] = None
    secret_key: Optional[str] = None
    session_token: Optional[str] = None  # Added for AWS Learner Lab / STS / SSO
    role_arn: Optional[str] = None
    external_id: Optional[str] = None
    region: str = "us-east-1"
    sso_start_url: Optional[str] = None
    sso_region: Optional[str] = None
    sso_account_id: Optional[str] = None
    sso_role_name: Optional[str] = None
    free_tier_safe_mode: bool = True
    include_all_regions: bool = True
    enable_cost_explorer: bool = False

    @field_validator("auth_method", mode="before")
    @classmethod
    def _normalize_auth_method(cls, v):
        if isinstance(v, str):
            return v.strip().lower()
        return v


class SSOStartRequest(BaseModel):
    sso_start_url: str
    sso_region: str = "us-east-1"


class SSOPollRequest(BaseModel):
    client_id: str
    client_secret: str
    device_code: str
    sso_region: str = "us-east-1"


class SSOConnectRequest(BaseModel):
    account_name: str = "AWS Identity Center"
    access_token: str
    account_id: Optional[str] = None
    sso_account_id: Optional[str] = None
    role_name: Optional[str] = None
    sso_role_name: Optional[str] = None
    sso_start_url: Optional[str] = None
    sso_region: str = "us-east-1"
    region: str = "us-east-1"
    free_tier_safe_mode: bool = True
    include_all_regions: bool = True
    enable_cost_explorer: bool = False
