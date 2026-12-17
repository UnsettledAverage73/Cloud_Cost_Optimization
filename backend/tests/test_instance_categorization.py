"""
Tests for multi-dimensional AWS EC2 instance categorization (AWS tags for
department/team/role and operating system family/distro) and production-scale
pagination & aggregation across 1,500+ instances.
"""

from datetime import datetime, timezone
from unittest.mock import MagicMock
import pytest
from fastapi.testclient import TestClient

try:
    from main import app
    from collectors.ec2_collector import EC2Collector
    from collectors.instance_categorizer import categorize_instance, summarize_categorized_nodes
    from microservices import shared_state
except ImportError:
    from backend.main import app
    from backend.collectors.ec2_collector import EC2Collector
    from backend.collectors.instance_categorizer import categorize_instance, summarize_categorized_nodes
    from backend.microservices import shared_state

client = TestClient(app)


@pytest.fixture(autouse=True)
def isolate_nodes_store():
    db = shared_state._db()
    orig_nodes = list(db.get("nodes", []))
    orig_demo = shared_state.is_demo_mode
    orig_refresh = shared_state._last_live_refresh_time
    shared_state.is_demo_mode = False
    shared_state._last_live_refresh_time = 9e12  # prevent live AWS refresh
    yield db
    db["nodes"] = orig_nodes
    shared_state.is_demo_mode = orig_demo
    shared_state._last_live_refresh_time = orig_refresh


def test_categorize_department_aliases_and_operating_systems():
    dev_ubuntu = categorize_instance(
        {
            "instance_id": "i-dev1",
            "name": "dev-api-01",
            "state": "running",
            "tags": {"Department": "developers", "Team": "checkout-api", "Environment": "staging"},
            "cost": 30.4,
        },
        ami_info={"name": "ubuntu/images/hvm-ssd/ubuntu-jammy-22.04-amd64-server"},
    )
    assert dev_ubuntu["department"] == "Developers"
    assert dev_ubuntu["team"] == "checkout-api"
    assert dev_ubuntu["os_family"] == "linux"
    assert dev_ubuntu["os_distro"] == "Ubuntu"
    assert dev_ubuntu["tag_compliant"] is True

    sysadmin_win = categorize_instance(
        {
            "instance_id": "i-sys1",
            "name": "ad-dc-01",
            "state": "running",
            "platform": "windows",
            "platform_details": "Windows",
            "tags": {"Role": "sys-admin", "Owner": "corp-it"},
            "cost": 69.12,
        }
    )
    assert sysadmin_win["department"] == "SysAdmin"
    assert sysadmin_win["os_family"] == "windows"
    assert sysadmin_win["os_distro"] == "Windows"

    devops_rhel = categorize_instance(
        {
            "instance_id": "i-do1",
            "name": "ci-runner-01",
            "state": "running",
            "platform_details": "Red Hat Enterprise Linux",
            "tags": {"Department": "SRE"},
            "cost": 61.2,
        }
    )
    assert devops_rhel["department"] == "DevOps"
    assert devops_rhel["os_distro"] == "RHEL"

    cloud_amzn = categorize_instance(
        {
            "instance_id": "i-cld1",
            "name": "bastion-01",
            "state": "stopped",
            "tags": {"Department": "cloudops"},
            "cost": 7.6,
        },
        ami_info={"name": "al2023-ami-2023.5.20240701.0-kernel-6.1-x86_64"},
    )
    assert cloud_amzn["department"] == "Cloud"
    assert cloud_amzn["os_distro"] == "Amazon Linux"

    untagged = categorize_instance(
        {
            "instance_id": "i-raw1",
            "name": "legacy-box",
            "state": "running",
            "asg_name": "legacy-asg",
            "tags": {},
            "cost": 15.2,
        }
    )
    assert untagged["department"] == "Unassigned"
    assert untagged["aws_group_source"] == "aws:asg:legacy-asg"
    assert untagged["tag_compliant"] is False


def test_ec2_collector_scales_across_1500_instances_and_resolves_amis():
    # Build 1,500 mocked EC2 instances split across 2 paginator pages (1000 + 500)
    depts = ["developers", "sysadmin", "devops", "cloud"]
    amis = ["ami-ubuntu22", "ami-al2023", "ami-rhel9", "ami-win2022"]

    def make_raw_instance(idx: int):
        ami_id = amis[idx % len(amis)]
        dept = depts[idx % len(depts)]
        inst = {
            "InstanceId": f"i-{idx:05d}",
            "InstanceType": "t3.medium",
            "State": {"Name": "running" if idx % 5 != 0 else "stopped"},
            "ImageId": ami_id,
            "Architecture": "x86_64",
            "LaunchTime": datetime(2026, 1, 1, tzinfo=timezone.utc),
            "Placement": {"AvailabilityZone": "us-east-1a"},
            "BlockDeviceMappings": [],
            "SecurityGroups": [],
            "Tags": [
                {"Key": "Name", "Value": f"{dept}-node-{idx}"},
                {"Key": "Department", "Value": dept},
                {"Key": "Team", "Value": f"squad-{idx % 6}"},
            ],
        }
        if ami_id == "ami-win2022":
            inst["Platform"] = "windows"
            inst["PlatformDetails"] = "Windows"
        elif ami_id == "ami-rhel9":
            inst["PlatformDetails"] = "Red Hat Enterprise Linux"
        return inst

    page1 = {"Reservations": [{"Instances": [make_raw_instance(i) for i in range(1000)]}]}
    page2 = {"Reservations": [{"Instances": [make_raw_instance(i) for i in range(1000, 1500)]}]}

    mock_paginator = MagicMock()
    mock_paginator.paginate.return_value = [page1, page2]

    mock_ec2 = MagicMock()
    mock_ec2.get_paginator.return_value = mock_paginator

    def fake_describe_images(**kwargs):
        if "ImageIds" in kwargs:
            return {
                "Images": [
                    {"ImageId": "ami-ubuntu22", "Name": "ubuntu-jammy-22.04-amd64-server"},
                    {"ImageId": "ami-al2023", "Name": "al2023-ami-minimal-x86_64"},
                    {"ImageId": "ami-rhel9", "Name": "RHEL-9.4_HVM-x86_64", "PlatformDetails": "Red Hat Enterprise Linux"},
                    {"ImageId": "ami-win2022", "Name": "Windows_Server-2022-English-Full-Base", "PlatformDetails": "Windows"},
                ]
            }
        return {"Images": []}

    mock_ec2.describe_images.side_effect = fake_describe_images

    mock_session = MagicMock()
    mock_session.region_name = "us-east-1"
    mock_session.client.return_value = mock_ec2

    collector = EC2Collector(mock_session, "us-east-1")
    result = collector.collect()

    assert result["total_instances"] == 1500
    mock_paginator.paginate.assert_called_with(MaxResults=1000)

    cat = result["categorization"]
    assert cat["total_count"] == 1500
    assert cat["tagging_coverage_pct"] == 100.0
    dept_counts = {d["name"]: d["count"] for d in cat["facets"]["departments"]}
    assert dept_counts == {"Cloud": 375, "DevOps": 375, "Developers": 375, "SysAdmin": 375}
    os_counts = {o["name"]: o["count"] for o in cat["facets"]["os_distros"]}
    assert os_counts == {"Amazon Linux": 375, "RHEL": 375, "Ubuntu": 375, "Windows": 375}


def test_nodes_filtering_and_categorized_endpoint(isolate_nodes_store):
    db = isolate_nodes_store
    db["nodes"] = [
        {
            "instance_id": "i-101",
            "name": "dev-ubuntu-1",
            "instance_type": "t3.medium",
            "state": "running",
            "region": "us-east-1",
            "platform": "linux",
            "os_distro": "Ubuntu",
            "tags": {"Department": "Developers", "Team": "core-api"},
            "cost": 30.4,
        },
        {
            "instance_id": "i-102",
            "name": "sysadmin-win-1",
            "instance_type": "m5.large",
            "state": "running",
            "region": "us-west-2",
            "platform": "windows",
            "platform_details": "Windows",
            "tags": {"Role": "SysAdmin", "Team": "it-ops"},
            "cost": 100.22,
        },
        {
            "instance_id": "i-103",
            "name": "devops-al2023-1",
            "instance_type": "c5.large",
            "state": "stopped",
            "region": "us-east-1",
            "platform": "linux",
            "os_distro": "Amazon Linux",
            "tags": {"Department": "DevOps"},
            "cost": 61.2,
        },
    ]

    res = client.get("/api/v1/resources/nodes", params={"department": "Developers", "os_distro": "Ubuntu"})
    assert res.status_code == 200
    items = res.json()
    assert len(items) == 1
    assert items[0]["instance_id"] == "i-101"
    assert items[0]["department"] == "Developers"
    assert items[0]["os_distro"] == "Ubuntu"

    cat_res = client.get("/api/v1/resources/nodes/categorized", params={"page": 1, "page_size": 2})
    assert cat_res.status_code == 200
    body = cat_res.json()
    assert body["total_count"] == 3
    assert body["filtered_count"] == 3
    assert body["page"] == 1
    assert body["page_size"] == 2
    assert body["total_pages"] == 2
    assert len(body["items"]) == 2
    assert body["tagging_coverage_pct"] == 100.0
    assert "Developers" in body["matrix"]["department_x_os"]
    assert body["matrix"]["department_x_os"]["Developers"]["Ubuntu"]["count"] == 1
