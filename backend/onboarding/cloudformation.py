import os
import re
import urllib.parse
import uuid
from typing import Optional

DEFAULT_PLACEHOLDER_SAAS_ACCOUNT_ID = "012345678901"
CLOUDPULSE_SAAS_ACCOUNT_ID = os.getenv("CLOUDPULSE_SAAS_ACCOUNT_ID", DEFAULT_PLACEHOLDER_SAAS_ACCOUNT_ID)


def get_saas_account_id(saas_account_id: Optional[str] = None) -> str:
    """
    Resolves the CloudPulse SaaS AWS Account ID for cross-account IAM trust policies.
    Prefers explicit argument, then CLOUDPULSE_SAAS_ACCOUNT_ID env var, then module fallback.
    """
    candidate = (saas_account_id or os.getenv("CLOUDPULSE_SAAS_ACCOUNT_ID") or CLOUDPULSE_SAAS_ACCOUNT_ID or "").strip()
    if re.fullmatch(r"\d{12}", candidate):
        return candidate
    return DEFAULT_PLACEHOLDER_SAAS_ACCOUNT_ID


def generate_cloudformation_yaml(
    external_id: str,
    allow_remediation: bool = False,
    saas_account_id: Optional[str] = None,
) -> str:
    """
    Generates an enterprise CloudFormation YAML template that grants CloudPulse
    least-privilege read-only FinOps access (and optional safe remediation access)
    with strict ExternalId trust policy.
    """
    resolved_saas_account_id = get_saas_account_id(saas_account_id)
    remediation_policy_block = """
        - PolicyName: CloudPulseSafeRemediation
          PolicyDocument:
            Version: '2012-10-17'
            Statement:
              - Sid: SafeStorageRemediation
                Effect: Allow
                Action:
                  - ec2:CreateSnapshot
                  - ec2:DeleteVolume
                  - ec2:ModifyVolume
                  - ec2:ReleaseAddress
                Resource: '*'
                Condition:
                  StringNotEquals:
                    aws:ResourceTag/Production: 'true'
    """ if allow_remediation else ""

    yaml_template = f"""AWSTemplateFormatVersion: '2010-09-09'
Description: 'CloudPulse Enterprise FinOps IAM Integration Stack'

Parameters:
  CloudPulseAccountId:
    Type: String
    Default: '{resolved_saas_account_id}'
    AllowedPattern: '^[0-9]{{12}}$'
    Description: 'The 12-digit AWS Account ID of the CloudPulse SaaS Platform (or your own self-hosted AWS account)'

  CloudPulseExternalId:
    Type: String
    Default: '{external_id}'
    Description: 'Unique ExternalId for secure cross-account STS authentication'

Resources:
  CloudPulseFinOpsRole:
    Type: AWS::IAM::Role
    Properties:
      RoleName: CloudPulseFinOpsRole
      AssumeRolePolicyDocument:
        Version: '2012-10-17'
        Statement:
          - Effect: Allow
            Principal:
              AWS: !Sub 'arn:aws:iam::${{CloudPulseAccountId}}:root'
            Action: 'sts:AssumeRole'
            Condition:
              StringEquals:
                'sts:ExternalId': !Ref CloudPulseExternalId
      Policies:
        - PolicyName: CloudPulseFinOpsReadOnly
          PolicyDocument:
            Version: '2012-10-17'
            Statement:
              - Sid: FreeTierAndBudgetsReadOnly
                Effect: Allow
                Action:
                  - freetier:Get*
                  - budgets:DescribeBudgets
                Resource: '*'
              - Sid: UniversalDiscoveryReadOnly
                Effect: Allow
                Action:
                  - tag:GetResources
                  - resource-explorer-2:Search
                  - resource-explorer-2:List*
                  - ec2:DescribeRegions
                  - lambda:List*
                  - dynamodb:List*
                  - ecs:List*
                  - cloudfront:List*
                  - route53:List*
                Resource: '*'
              - Sid: BillingAndCostExplorer
                Effect: Allow
                Action:
                  - ce:GetCostAndUsage
                  - ce:GetDimensionValues
                  - ce:GetCostForecast
                  - ce:GetReservationUtilization
                  - ce:GetSavingsPlansUtilization
                  - ce:GetRightsizingRecommendation
                Resource: '*'
              - Sid: ResourceMetadataAndMetrics
                Effect: Allow
                Action:
                  - ec2:Describe*
                  - rds:Describe*
                  - s3:List*
                  - s3:GetBucket*
                  - cloudwatch:GetMetricData
                  - cloudwatch:GetMetricStatistics
                  - cloudwatch:ListMetrics
                  - logs:DescribeLogGroups
                  - pricing:GetProducts
                  - pricing:DescribeServices
                Resource: '*'
{remediation_policy_block}

Outputs:
  RoleArn:
    Description: 'ARN of the CloudPulse FinOps Role to input into CloudPulse'
    Value: !GetAtt CloudPulseFinOpsRole.Arn
"""
    return yaml_template


def generate_quick_create_url(
    external_id: str,
    stack_name: str = "CloudPulse-FinOps-Integration",
    region: str = "us-east-1",
    saas_account_id: Optional[str] = None,
) -> str:
    """
    Generates a 1-click AWS Management Console Quick-Create Stack URL.
    DevOps engineers simply click the link and click 'Create Stack'.
    """
    resolved_saas_account_id = get_saas_account_id(saas_account_id)
    base_url = f"https://console.aws.amazon.com/cloudformation/home?region={region}#/stacks/create/review"
    params = {
        "stackName": stack_name,
        "param_CloudPulseAccountId": resolved_saas_account_id,
        "param_CloudPulseExternalId": external_id,
    }
    return f"{base_url}?{urllib.parse.urlencode(params)}"


def get_onboarding_package(
    org_id: str,
    allow_remediation: bool = False,
    saas_account_id: Optional[str] = None,
    external_id: Optional[str] = None,
    region: str = "us-east-1",
) -> dict:
    """Generates a complete onboarding payload for a customer organization."""
    resolved_saas_account_id = get_saas_account_id(saas_account_id)
    ext_id = (external_id or "").strip() or f"cp-{uuid.uuid4().hex[:16]}"
    yaml_content = generate_cloudformation_yaml(
        external_id=ext_id,
        allow_remediation=allow_remediation,
        saas_account_id=resolved_saas_account_id,
    )
    quick_url = generate_quick_create_url(
        external_id=ext_id,
        region=region,
        saas_account_id=resolved_saas_account_id,
    )
    return {
        "external_id": ext_id,
        "saas_account_id": resolved_saas_account_id,
        "saas_account_configured": resolved_saas_account_id != DEFAULT_PLACEHOLDER_SAAS_ACCOUNT_ID,
        "quick_create_url": quick_url,
        "template_yaml": yaml_content,
        "required_permissions": [
            "freetier:Get* (AWS Free Tier usage & plan state)",
            "budgets:DescribeBudgets (AWS Budgets status & thresholds)",
            "tag:GetResources & resource-explorer-2:Search / List* (Universal multi-service resource discovery)",
            "ec2:DescribeRegions, ec2:Describe* (Multi-region EC2, EBS, EIPs, NAT Gateways)",
            "lambda:List*, dynamodb:List*, ecs:List*, cloudfront:List*, route53:List* (Free-tier-safe serverless/container/edge/DNS inventory)",
            "rds:Describe*, s3:List*, s3:GetBucket* (Databases & storage buckets)",
            "cloudwatch:GetMetricStatistics & cloudwatch:ListMetrics (Free Tier utilization metrics)",
            "ce:GetCostAndUsage (Optional Cost Explorer spend data; $0.01/request when enabled)",
            "pricing:GetProducts (Live AWS pricing catalog)",
        ],
    }
