"""
Agent Optimization Evaluation Suite & Real-Time Instance Grounding Tests.
Tests tool-selection accuracy, real-time inventory grounding, conversation memory,
model-tier routing, production trace recording, and failure clustering.
"""

import os
import sys
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from main import app
from microservices import shared_state
from copilot.agent import FinOpsAutonomousCopilot
from copilot.optimizer import agent_trace_recorder, evaluate_agent_suite


def _seed_live_test_nodes():
    store = shared_state.get_realtime_store()
    store["nodes"] = [
        {
            "instance_id": "i-03a953bd0c2373f38",
            "name": "prod1",
            "state": "running",
            "type": "m5.2xlarge",
            "instance_type": "m5.2xlarge",
            "region": "us-east-1",
            "cost": 280.32,
            "metrics": {"cpu_utilization_avg": 2.7, "cpu_utilization_p95": 4.2, "cpu_utilization_p99": 6.1},
        },
        {
            "instance_id": "i-09998887776665554",
            "name": "staging-worker",
            "state": "stopped",
            "type": "t3.micro",
            "instance_type": "t3.micro",
            "region": "us-east-1",
            "cost": 0.0,
            "metrics": {"cpu_utilization_avg": 0.0, "cpu_utilization_p95": 0.0, "cpu_utilization_p99": 0.0},
        },
    ]
    store["ebs_volumes"] = [{"volume_id": "vol-1", "is_orphaned": True}]
    store["elastic_ips"] = [{"public_ip": "1.2.3.4", "is_unattached": True}]
    store["security_groups"] = [{"group_id": "sg-1", "is_publicly_exposed": True}]


def test_realtime_instance_prompts_and_conversation_memory():
    _seed_live_test_nodes()
    agent = FinOpsAutonomousCopilot()

    # 1. Full fleet prompt must route to live_inventory_instances and include real node IDs & metrics
    fleet_res = agent.chat("Show all my EC2 instances with CPU utilization, state, monthly cost, and rightsizing plan")
    assert fleet_res["tool_called"] == "live_inventory_instances"
    assert "i-03a953bd0c2373f38" in fleet_res["answer"]
    assert "prod1" in fleet_res["answer"]
    assert "i-09998887776665554" in fleet_res["answer"]
    assert "m5.2xlarge" in fleet_res["answer"]

    # 2. Stopped filter prompt must isolate stopped instances
    stopped_res = agent.chat("Which instances are stopped right now?")
    assert stopped_res["tool_called"] == "live_inventory_instances"
    assert "i-09998887776665554" in stopped_res["answer"]
    assert stopped_res["tool_result"]["matched_count"] == 1

    # 3. Follow-up with conversation history must resolve i-03a953bd0c2373f38 for Terraform PR
    pr_res = agent.chat(
        "Generate a terraform pull request to downsize that instance",
        history=[{"role": "assistant", "content": "Analyzed instance i-03a953bd0c2373f38 (prod1)."}],
    )
    assert pr_res["tool_called"] == "terraform_pr"
    assert "i-03a953bd0c2373f38" in pr_res["answer"]

    # 4. Explicit instance type pricing prompt must still route to pricing_rag
    price_res = agent.chat("Compare m5.2xlarge with Graviton pricing in us-east-1")
    assert price_res["tool_called"] == "pricing_rag"
    assert "Graviton" in price_res["answer"]


def test_agent_multi_objective_eval_suite_and_traces():
    _seed_live_test_nodes()
    agent = FinOpsAutonomousCopilot()

    report = evaluate_agent_suite(lambda prompt: agent.chat(prompt))
    assert report["total_cases"] >= 7
    assert report["tool_selection_accuracy_pct"] == 100.0
    assert report["grounding_accuracy_pct"] == 100.0
    assert report["pass_rate_pct"] == 100.0
    assert report["failure_clusters"] == {}

    trace_summary = agent_trace_recorder.summary()
    assert trace_summary["total_traces"] >= 7
    assert trace_summary["error_rate_pct"] == 0.0

    client = TestClient(app)
    res_traces = client.get("/api/v2/copilot/traces?limit=10")
    assert res_traces.status_code == 200
    assert len(res_traces.json()["traces"]) >= 1

    res_evals = client.get("/api/v2/copilot/evals")
    assert res_evals.status_code == 200
    assert res_evals.json()["pass_rate_pct"] == 100.0
