import logging
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import boto3
from collectors.base import AWSBaseCollector
try:
    from collectors.instance_categorizer import categorize_instance, summarize_categorized_nodes
    from services.gpu_governance import is_gpu_instance_type, lookup_gpu_monthly_cost, GPU_INSTANCE_CATALOG
except ImportError:
    from backend.collectors.instance_categorizer import categorize_instance, summarize_categorized_nodes
    from backend.services.gpu_governance import is_gpu_instance_type, lookup_gpu_monthly_cost, GPU_INSTANCE_CATALOG

logger = logging.getLogger("finops.collectors.ec2")

# Common On-Demand Monthly Base Rates (us-east-1, Linux)
INSTANCE_MONTHLY_RATES = {
    "t3.nano": 3.80,
    "t3.micro": 7.60,
    "t3.small": 15.20,
    "t3.medium": 30.40,
    "t3.large": 60.80,
    "t3.xlarge": 121.60,
    "t3.2xlarge": 243.20,
    "t4g.nano": 3.04,
    "t4g.micro": 6.08,
    "t4g.small": 12.16,
    "t4g.medium": 24.32,
    "t4g.large": 48.64,
    "t4g.xlarge": 97.28,
    "c5.large": 61.20,
    "c5.xlarge": 122.40,
    "c5.2xlarge": 244.80,
    "m5.large": 69.12,
    "m5.xlarge": 138.24,
    "m5.2xlarge": 276.48,
    "r5.large": 90.72,
    "r5.xlarge": 181.44,
}


class EC2Collector(AWSBaseCollector):
    """
    Collects complete EC2 compute instances, AMIs, and configurations,
    enriched with AWS tag-based group/department and operating system categorization.
    """

    def collect(
        self,
        filters: Optional[List[Dict[str, Any]]] = None,
        max_results: int = 1000,
    ) -> Dict[str, Any]:
        instances = self.collect_instances(filters=filters, max_results=max_results)
        amis = self.collect_amis()
        categorization = summarize_categorized_nodes(instances)
        return {
            "instances": instances,
            "amis": amis,
            "total_instances": len(instances),
            "running_count": sum(1 for i in instances if i["state"] == "running"),
            "stopped_count": sum(1 for i in instances if i["state"] == "stopped"),
            "categorization": categorization,
        }

    def _resolve_ami_metadata(self, image_ids: List[str]) -> Dict[str, Dict[str, Any]]:
        """Batch-resolves AMI Name/PlatformDetails/Description for OS distro detection."""
        unique_ids = sorted({img_id for img_id in image_ids if img_id})
        if not unique_ids:
            return {}

        ami_map: Dict[str, Dict[str, Any]] = {}
        for idx in range(0, len(unique_ids), 100):
            batch = unique_ids[idx:idx + 100]
            resp = self.call(
                "ec2",
                "describe_images",
                {"ImageIds": batch},
                default={"Images": []},
            )
            images = resp.get("Images", []) if isinstance(resp, dict) else []
            for img in images:
                if not isinstance(img, dict):
                    continue
                img_id = img.get("ImageId")
                if img_id:
                    ami_map[img_id] = {
                        "name": img.get("Name"),
                        "platform_details": img.get("PlatformDetails"),
                        "description": img.get("Description"),
                    }
        return ami_map

    def collect_instances(
        self,
        filters: Optional[List[Dict[str, Any]]] = None,
        max_results: int = 1000,
    ) -> List[Dict[str, Any]]:
        paginate_kwargs: Dict[str, Any] = {}
        if filters:
            paginate_kwargs["Filters"] = filters
        if max_results and not filters:
            # AWS DescribeInstances supports MaxResults up to 1000 per page
            paginate_kwargs["MaxResults"] = min(max(int(max_results), 5), 1000)

        reservations = self.paginate(
            "ec2",
            "describe_instances",
            "Reservations",
            paginate_kwargs=paginate_kwargs or None,
        )
        raw_instances: List[Dict[str, Any]] = []
        image_ids: List[str] = []

        for res in reservations:
            for inst in res.get("Instances", []):
                raw_instances.append(inst)
                if inst.get("ImageId"):
                    image_ids.append(inst["ImageId"])

        ami_map = self._resolve_ami_metadata(image_ids)
        instances: List[Dict[str, Any]] = []

        for inst in raw_instances:
            inst_id = inst.get("InstanceId", "unknown")
            tags = self.parse_tags(inst.get("Tags"))
            name = tags.get("Name") or inst_id
            inst_type = inst.get("InstanceType", "t3.micro")
            state = inst.get("State", {}).get("Name", "unknown")
            platform = "windows" if inst.get("Platform") == "windows" else "linux"
            platform_details = inst.get("PlatformDetails")
            usage_operation = inst.get("UsageOperation")
            arch = inst.get("Architecture", "x86_64")
            lifecycle = "spot" if inst.get("InstanceLifecycle") == "spot" else "on-demand"
            launch_time = inst.get("LaunchTime")
            az = inst.get("Placement", {}).get("AvailabilityZone", self.region)

            block_mappings = inst.get("BlockDeviceMappings", [])
            attached_vol_ids = [
                mapping["Ebs"]["VolumeId"]
                for mapping in block_mappings
                if mapping.get("Ebs", {}).get("VolumeId")
            ]

            # Base cost estimation (GPU catalog aware)
            gpu_sku = is_gpu_instance_type(inst_type)
            gpu_entry = GPU_INSTANCE_CATALOG.get(inst_type.lower())
            base_rate = lookup_gpu_monthly_cost(inst_type) if gpu_sku else INSTANCE_MONTHLY_RATES.get(inst_type, 25.00)
            if base_rate is None:
                base_rate = INSTANCE_MONTHLY_RATES.get(inst_type, 25.00)
            if platform == "windows":
                base_rate *= 1.45  # OS license surcharge
            if lifecycle == "spot":
                base_rate *= 0.35  # ~65-70% Spot discount

            monthly_cost = round(base_rate, 2)

            asg_name = tags.get("aws:autoscaling:groupName")
            launch_template = inst.get("LaunchTemplate")
            iam_profile = (inst.get("IamInstanceProfile") or {}).get("Arn", "")
            iam_profile_name = iam_profile.split("/")[-1] if iam_profile else None
            image_id = inst.get("ImageId")

            base_record = {
                "instance_id": inst_id,
                "name": name,
                "instance_type": inst_type,
                "state": state,
                "platform": platform,
                "platform_details": platform_details,
                "usage_operation": usage_operation,
                "architecture": arch,
                "lifecycle": lifecycle,
                "launch_time": launch_time.isoformat() if launch_time else None,
                "availability_zone": az,
                "region": self.region,
                "public_ip": inst.get("PublicIpAddress"),
                "private_ip": inst.get("PrivateIpAddress"),
                "vpc_id": inst.get("VpcId"),
                "subnet_id": inst.get("SubnetId"),
                "volumes": len(block_mappings),
                "attached_volume_ids": attached_vol_ids,
                "tags": tags,
                "asg_name": asg_name,
                "is_asg": bool(asg_name),
                "launch_template": launch_template,
                "iam_instance_profile": iam_profile_name,
                "security_groups": [
                    {"group_id": sg.get("GroupId"), "group_name": sg.get("GroupName")}
                    for sg in inst.get("SecurityGroups", [])
                ],
                "key_name": inst.get("KeyName"),
                "image_id": image_id,
                "cost": monthly_cost,
                "monthly_cost": monthly_cost,
                "is_gpu": gpu_sku,
                "gpu_tier": gpu_entry.get("tier") if gpu_entry else ("gated" if gpu_sku else None),
            }
            instances.append(categorize_instance(base_record, ami_info=ami_map.get(image_id)))

        return instances

    def collect_amis(self) -> List[Dict[str, Any]]:
        raw_images = self.call("ec2", "describe_images", {"Owners": ["self"]}, default={"Images": []})
        images = raw_images.get("Images", []) if isinstance(raw_images, dict) else []
        amis: List[Dict[str, Any]] = []

        for img in images:
            image_id = img.get("ImageId", "unknown")
            snapshots = [
                mapping["Ebs"]["SnapshotId"]
                for mapping in img.get("BlockDeviceMappings", [])
                if mapping.get("Ebs", {}).get("SnapshotId")
            ]
            amis.append({
                "ami_id": image_id,
                "name": img.get("Name", image_id),
                "creation_date": img.get("CreationDate"),
                "state": img.get("State", "available"),
                "architecture": img.get("Architecture", "x86_64"),
                "snapshot_ids": snapshots,
                "tags": self.parse_tags(img.get("Tags")),
            })

        return amis
