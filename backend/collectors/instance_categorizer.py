"""
Multi-dimensional AWS EC2 instance categorization by AWS tags (department, team,
role, environment), AWS-native groupings (ASG, IAM profile, VPC), and operating
system (family + distribution from Platform, PlatformDetails, UsageOperation, and AMI).
Designed to scale cleanly across thousands of production EC2 instances.
"""

from collections import defaultdict
from typing import Any, Dict, Iterable, List, Optional, Tuple

_DEPARTMENT_ALIASES = {
    "dev": "Developers",
    "developer": "Developers",
    "developers": "Developers",
    "eng": "Developers",
    "engineering": "Developers",
    "swe": "Developers",
    "app": "Developers",
    "application": "Developers",
    "backend": "Developers",
    "frontend": "Developers",
    "sysadmin": "SysAdmin",
    "sys-admin": "SysAdmin",
    "sys_admin": "SysAdmin",
    "system-admin": "SysAdmin",
    "system_admin": "SysAdmin",
    "system administrator": "SysAdmin",
    "system-administrator": "SysAdmin",
    "admin": "SysAdmin",
    "it": "SysAdmin",
    "it-ops": "SysAdmin",
    "devops": "DevOps",
    "dev-ops": "DevOps",
    "sre": "DevOps",
    "platform": "DevOps",
    "platform-engineering": "DevOps",
    "release": "DevOps",
    "ci-cd": "DevOps",
    "cloud": "Cloud",
    "cloudops": "Cloud",
    "cloud-ops": "Cloud",
    "cloud-infra": "Cloud",
    "infra": "Cloud",
    "infrastructure": "Cloud",
    "finops": "Cloud",
    "secops": "Security",
    "security": "Security",
    "data": "Data",
    "data-engineering": "Data",
    "ml": "Data",
    "ai": "Data",
    "qa": "QA",
    "testing": "QA",
}

_DEPARTMENT_TAG_KEYS = (
    "department",
    "dept",
    "role",
    "accessgroup",
    "access_group",
    "group",
    "function",
    "businessunit",
    "business_unit",
    "costcenter",
    "cost_center",
)

_TEAM_TAG_KEYS = (
    "team",
    "squad",
    "owner",
    "maintainedby",
    "maintained_by",
)

_ENV_TAG_KEYS = (
    "environment",
    "env",
    "stage",
    "tier",
)

_WORKLOAD_TAG_KEYS = (
    "workload",
    "service",
    "application",
    "app",
    "project",
    "asg",
)


def _lower_tag_map(tags: Optional[Dict[str, Any]]) -> Dict[str, str]:
    if not isinstance(tags, dict):
        return {}
    return {
        str(k).strip().lower(): str(v).strip()
        for k, v in tags.items()
        if k is not None and v is not None and str(v).strip()
    }


def _first_tag_value(lower_tags: Dict[str, str], keys: Tuple[str, ...]) -> Optional[str]:
    for key in keys:
        val = lower_tags.get(key)
        if val:
            return val
    return None


def normalize_department(raw_value: Optional[str]) -> str:
    """Normalizes an AWS department/role tag value into a canonical group name."""
    if not raw_value:
        return "Unassigned"
    cleaned = str(raw_value).strip()
    if not cleaned:
        return "Unassigned"
    alias = _DEPARTMENT_ALIASES.get(cleaned.lower())
    if alias:
        return alias
    return cleaned.replace("_", " ").replace("-", " ").title() if cleaned.islower() else cleaned


def classify_os(
    platform: Optional[str] = None,
    platform_details: Optional[str] = None,
    usage_operation: Optional[str] = None,
    ami_info: Optional[Dict[str, Any]] = None,
    tags: Optional[Dict[str, Any]] = None,
) -> Dict[str, str]:
    """
    Infers normalized `os_family` ('linux' | 'windows' | 'macos') and
    `os_distro` (e.g. 'Ubuntu', 'Amazon Linux', 'RHEL', 'Debian', 'SUSE', 'Windows', 'Linux/UNIX')
    from EC2 metadata, AMI metadata, and optional OS tags.
    """
    ami = ami_info or {}
    lower_tags = _lower_tag_map(tags)
    tag_os = _first_tag_value(lower_tags, ("os", "operating_system", "operatingsystem", "distro"))

    combined = " ".join(
        str(part)
        for part in (
            platform or "",
            platform_details or "",
            ami.get("platform_details") or "",
            ami.get("name") or "",
            ami.get("description") or "",
            tag_os or "",
        )
        if part
    ).lower()

    usage_op = (usage_operation or "").strip().lower()
    raw_platform_details = (
        platform_details
        or ami.get("platform_details")
        or ("Windows" if (platform or "").lower() == "windows" else "Linux/UNIX")
    )

    if "windows" in combined or (platform or "").lower() == "windows" or usage_op == "runinstances:0002":
        os_family = "windows"
        if "sql" in combined:
            os_distro = "Windows (SQL)"
        else:
            os_distro = "Windows"
    elif "macos" in combined or "mac os" in combined or "darwin" in combined:
        os_family = "macos"
        os_distro = "macOS"
    else:
        os_family = "linux"
        if "ubuntu" in combined or usage_op == "runinstances:0800":
            os_distro = "Ubuntu"
        elif "amzn" in combined or "al2023" in combined or "al2" in combined or "amazon linux" in combined or "amazon-linux" in combined:
            os_distro = "Amazon Linux"
        elif "rhel" in combined or "red hat" in combined or "redhat" in combined or usage_op == "runinstances:0010":
            os_distro = "RHEL"
        elif "suse" in combined or "sles" in combined or usage_op == "runinstances:000g":
            os_distro = "SUSE"
        elif "debian" in combined:
            os_distro = "Debian"
        elif "rocky" in combined:
            os_distro = "Rocky Linux"
        elif "alma" in combined:
            os_distro = "AlmaLinux"
        elif "centos" in combined:
            os_distro = "CentOS"
        elif "kali" in combined:
            os_distro = "Kali Linux"
        elif "fedora" in combined:
            os_distro = "Fedora"
        else:
            os_distro = "Linux/UNIX"

    return {
        "os_family": os_family,
        "os_distro": os_distro,
        "platform_details": raw_platform_details,
    }


def categorize_instance(
    node: Dict[str, Any],
    ami_info: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Enriches an EC2/compute instance dict in-place (returning a new dict) with
    multi-dimensional AWS tag & operating system categorization fields.
    """
    tags = node.get("tags") or {}
    lower_tags = _lower_tag_map(tags)

    raw_dept = _first_tag_value(lower_tags, _DEPARTMENT_TAG_KEYS)
    raw_team = _first_tag_value(lower_tags, _TEAM_TAG_KEYS)
    raw_env = _first_tag_value(lower_tags, _ENV_TAG_KEYS) or node.get("environment")
    raw_workload = _first_tag_value(lower_tags, _WORKLOAD_TAG_KEYS) or node.get("asg_name")

    # If Department isn't explicitly set, infer cleanly from Team or AWS-native ASG/IAM profile
    department = normalize_department(raw_dept)
    aws_group_source = "tag:Department" if raw_dept else None

    if department == "Unassigned" and raw_team:
        inferred = normalize_department(raw_team)
        if inferred != "Unassigned":
            department = inferred
            aws_group_source = "tag:Team"

    team = raw_team or (department if department != "Unassigned" else "unallocated")
    environment = (raw_env or "production").lower()
    workload = raw_workload or "core-compute-fleet"

    if not aws_group_source:
        if node.get("asg_name"):
            aws_group_source = f"aws:asg:{node['asg_name']}"
        elif node.get("iam_instance_profile"):
            aws_group_source = f"aws:iam-profile:{node['iam_instance_profile']}"
        else:
            aws_group_source = "untagged"

    os_info = classify_os(
        platform=node.get("platform"),
        platform_details=node.get("platform_details"),
        usage_operation=node.get("usage_operation"),
        ami_info=ami_info,
        tags=tags,
    )

    # Preserve existing non-generic os_distro if already resolved
    if node.get("os_distro") and os_info["os_distro"] == "Linux/UNIX" and node.get("os_distro") != "Linux/UNIX":
        os_info["os_distro"] = node["os_distro"]

    tag_compliant = bool(raw_dept or raw_team)

    return {
        **node,
        "platform": os_info["os_family"] if not node.get("platform") else node["platform"],
        "os_family": os_info["os_family"],
        "os_distro": os_info["os_distro"],
        "platform_details": os_info["platform_details"],
        "department": department,
        "team": team,
        "role_group": department,
        "environment": environment,
        "workload": workload,
        "aws_group_source": aws_group_source,
        "tag_compliant": tag_compliant,
    }


def _aggregate_facet(
    nodes: Iterable[Dict[str, Any]],
    key_fn,
) -> List[Dict[str, Any]]:
    buckets: Dict[str, Dict[str, Any]] = {}
    for node in nodes:
        label = str(key_fn(node) or "Unknown")
        bucket = buckets.setdefault(
            label,
            {"name": label, "count": 0, "running": 0, "stopped": 0, "monthly_cost": 0.0},
        )
        bucket["count"] += 1
        state = str(node.get("state") or "").lower()
        if state == "running":
            bucket["running"] += 1
        elif state == "stopped":
            bucket["stopped"] += 1
        bucket["monthly_cost"] += float(node.get("cost") or node.get("monthly_cost") or 0.0)

    result = list(buckets.values())
    for row in result:
        row["monthly_cost"] = round(row["monthly_cost"], 2)
    result.sort(key=lambda r: (-r["count"], -r["monthly_cost"], r["name"]))
    return result


def summarize_categorized_nodes(nodes: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Produces multi-dimensional facets and a Department x OS matrix for fast
    filtering and aggregation across 1,000–2,000+ EC2 instances.
    """
    enriched = [categorize_instance(n) for n in nodes]
    total = len(enriched)
    tagged_count = sum(1 for n in enriched if n.get("tag_compliant"))
    tagging_coverage_pct = round((tagged_count / total) * 100.0, 1) if total else 0.0

    matrix: Dict[str, Dict[str, Dict[str, Any]]] = defaultdict(dict)
    for n in enriched:
        dept = n.get("department", "Unassigned")
        os_name = n.get("os_distro", "Linux/UNIX")
        cell = matrix[dept].setdefault(os_name, {"count": 0, "monthly_cost": 0.0})
        cell["count"] += 1
        cell["monthly_cost"] = round(
            cell["monthly_cost"] + float(n.get("cost") or n.get("monthly_cost") or 0.0),
            2,
        )

    return {
        "total_count": total,
        "tagged_count": tagged_count,
        "untagged_count": total - tagged_count,
        "tagging_coverage_pct": tagging_coverage_pct,
        "facets": {
            "departments": _aggregate_facet(enriched, lambda n: n.get("department", "Unassigned")),
            "teams": _aggregate_facet(enriched, lambda n: n.get("team", "unallocated")),
            "os_distros": _aggregate_facet(enriched, lambda n: n.get("os_distro", "Linux/UNIX")),
            "os_families": _aggregate_facet(enriched, lambda n: n.get("os_family", "linux")),
            "regions": _aggregate_facet(enriched, lambda n: n.get("region", "us-east-1")),
            "environments": _aggregate_facet(enriched, lambda n: n.get("environment", "production")),
        },
        "matrix": {"department_x_os": dict(matrix)},
    }
