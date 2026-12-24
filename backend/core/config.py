"""
CloudPulse Core Production Configuration
Strongly typed configuration management adhering to Google SWE 12-factor standards.
"""

import os
from typing import List, Optional
from pydantic import BaseModel, Field


def _default_auth_mode() -> str:
    explicit = os.getenv("CLOUDPULSE_AUTH_MODE", "").strip().lower()
    if explicit in ("strict", "optional"):
        return explicit
    if os.getenv("PYTEST_CURRENT_TEST"):
        return "optional"
    env = os.getenv("ENVIRONMENT", os.getenv("CLOUDPULSE_ENVIRONMENT", "development")).strip().lower()
    if env == "production" and os.getenv("CLOUDPULSE_REQUIRE_AUTH", "").strip().lower() in ("true", "1", "yes"):
        return "strict"
    return "optional"


class Settings(BaseModel):
    # App & Environment
    app_name: str = "CloudPulse FinOps Platform"
    app_version: str = "2.6.0"
    environment: str = Field(
        default_factory=lambda: os.getenv("ENVIRONMENT", os.getenv("CLOUDPULSE_ENVIRONMENT", "development"))
    )
    debug: bool = Field(default_factory=lambda: os.getenv("DEBUG", "false").lower() in ("true", "1", "yes"))
    port: int = Field(default_factory=lambda: int(os.getenv("PORT", "8000")))
    host: str = Field(default_factory=lambda: os.getenv("HOST", "0.0.0.0"))

    # Security, Auth & Secret Vault
    secret_key: str = Field(default_factory=lambda: os.getenv("SECRET_KEY", "cloudpulse-dev-secret-change-in-prod"))
    encryption_key: Optional[str] = Field(default_factory=lambda: os.getenv("CLOUDPULSE_ENCRYPTION_KEY"))
    kms_key_id: Optional[str] = Field(default_factory=lambda: os.getenv("CLOUDPULSE_KMS_KEY_ID"))
    auth_mode: str = Field(default_factory=_default_auth_mode)
    allow_demo_api_keys: bool = Field(
        default_factory=lambda: os.getenv("CLOUDPULSE_ALLOW_DEMO_KEYS", "true").lower() in ("true", "1", "yes")
    )
    oidc_jwks_url: Optional[str] = Field(default_factory=lambda: os.getenv("OIDC_JWKS_URL"))
    oidc_issuer: Optional[str] = Field(default_factory=lambda: os.getenv("OIDC_ISSUER"))
    oidc_audience: Optional[str] = Field(default_factory=lambda: os.getenv("OIDC_AUDIENCE"))
    jwt_expiry_minutes: int = Field(default_factory=lambda: int(os.getenv("JWT_EXPIRY_MINUTES", "480")))
    allowed_origins: List[str] = [
        "http://localhost:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3000",
        "https://*.onrender.com",
        "https://*.vercel.app",
    ]

    # Database & Storage
    database_url: Optional[str] = Field(default_factory=lambda: os.getenv("DATABASE_URL"))
    async_database_url: Optional[str] = Field(default_factory=lambda: os.getenv("ASYNC_DATABASE_URL"))
    require_postgres: bool = Field(
        default_factory=lambda: os.getenv("REQUIRE_POSTGRES", "false").lower() in ("true", "1", "yes")
    )
    redis_url: str = Field(default_factory=lambda: os.getenv("REDIS_URL", "redis://localhost:6379/0"))

    # Worker & Distributed Scheduling
    enable_in_process_worker: bool = Field(
        default_factory=lambda: os.getenv("ENABLE_IN_PROCESS_WORKER", "true").lower() in ("true", "1", "yes")
    )
    enable_live_scheduling: bool = Field(
        default_factory=lambda: os.getenv("ENABLE_LIVE_SCHEDULING", "false").lower() in ("true", "1", "yes")
    )
    scheduler_lock_ttl_sec: int = Field(default_factory=lambda: int(os.getenv("SCHEDULER_LOCK_TTL_SEC", "55")))

    # AI & LLM Inference Controls
    groq_api_key: Optional[str] = Field(default_factory=lambda: os.getenv("GROQ_API_KEY"))
    groq_model: str = Field(default_factory=lambda: os.getenv("GROQ_MODEL", "groq/compound-mini"))
    mistral_api_key: Optional[str] = Field(default_factory=lambda: os.getenv("MISTRAL_API_KEY"))
    ai_daily_budget_usd: float = Field(default_factory=lambda: float(os.getenv("AI_DAILY_BUDGET_USD", "25.0")))
    ai_semantic_cache_threshold: float = Field(
        default_factory=lambda: float(os.getenv("AI_SEMANTIC_CACHE_THRESHOLD", "0.90"))
    )
    gpu_enforcement_mode: str = Field(
        default_factory=lambda: os.getenv("GPU_ENFORCEMENT_MODE", "audit_only")  # audit_only | enforce
    )

    # CNCF OpenCost & Kubernetes
    opencost_url: str = Field(default_factory=lambda: os.getenv("OPENCOST_URL", "http://localhost:9003"))
    prometheus_url: str = Field(default_factory=lambda: os.getenv("PROMETHEUS_URL", "http://localhost:9090"))
    k8s_cluster_name: str = Field(default_factory=lambda: os.getenv("K8S_CLUSTER_NAME", "eks-prod-us-east-1"))

    # Currency & Localization
    usd_to_inr_rate: float = Field(default_factory=lambda: float(os.getenv("USD_TO_INR_RATE", "84.00")))

    # Notifications
    slack_webhook_url: Optional[str] = Field(default_factory=lambda: os.getenv("SLACK_WEBHOOK_URL"))
    slack_bot_token: Optional[str] = Field(default_factory=lambda: os.getenv("SLACK_BOT_TOKEN"))
    slack_app_token: Optional[str] = Field(default_factory=lambda: os.getenv("SLACK_APP_TOKEN"))
    teams_webhook_url: Optional[str] = Field(default_factory=lambda: os.getenv("TEAMS_WEBHOOK_URL"))

    def validate_production_readiness(self) -> List[str]:
        """Returns a list of production-readiness warnings for startup diagnostics."""
        warnings: List[str] = []
        if self.secret_key == "cloudpulse-dev-secret-change-in-prod":
            warnings.append("SECRET_KEY is using the default dev placeholder.")
        if self.environment.lower() == "production" and self.auth_mode != "strict":
            warnings.append("CLOUDPULSE_AUTH_MODE is not set to 'strict' in production.")
        if self.environment.lower() == "production" and self.allow_demo_api_keys:
            warnings.append("CLOUDPULSE_ALLOW_DEMO_KEYS is enabled in production.")
        if not self.encryption_key and not self.kms_key_id:
            warnings.append("CLOUDPULSE_ENCRYPTION_KEY / CLOUDPULSE_KMS_KEY_ID not set; deriving vault key from SECRET_KEY.")
        return warnings


settings = Settings()
