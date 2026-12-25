"""
CloudPulse Agent Optimization Engine: Production Traces, Multi-Objective Evals & Failure Clustering.
Tracks tool selection accuracy, grounding completeness, latency, and model-tier cost routing.
"""

import time
import uuid
from collections import Counter, deque
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional


class AgentTraceRecorder:
    """In-memory ring buffer of structured agent execution traces for observability & optimization."""

    def __init__(self, max_traces: int = 200):
        self._traces: deque = deque(maxlen=max_traces)

    def record(
        self,
        *,
        query: str,
        route_intent: str,
        tools_called: List[str],
        model_tier: str,
        model_used: str,
        provider: str,
        latency_ms: float,
        data_freshness: str,
        grounded_resources: int = 0,
        cache_hit: bool = False,
        error: Optional[str] = None,
        estimated_cost_usd: float = 0.0,
    ) -> Dict[str, Any]:
        entry = {
            "trace_id": f"tr-{uuid.uuid4().hex[:10]}",
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "query": query[:240],
            "route_intent": route_intent,
            "tools_called": tools_called,
            "model_tier": model_tier,
            "model_used": model_used,
            "provider": provider,
            "latency_ms": round(float(latency_ms), 2),
            "data_freshness": data_freshness,
            "grounded_resources": grounded_resources,
            "cache_hit": cache_hit,
            "error": error,
            "estimated_cost_usd": round(float(estimated_cost_usd), 6),
        }
        self._traces.append(entry)
        return entry

    def list_traces(self, limit: int = 50) -> List[Dict[str, Any]]:
        items = list(self._traces)
        return list(reversed(items[-max(1, limit):]))

    def summary(self) -> Dict[str, Any]:
        items = list(self._traces)
        if not items:
            return {
                "total_traces": 0,
                "avg_latency_ms": 0.0,
                "error_rate_pct": 0.0,
                "cache_hit_rate_pct": 0.0,
                "tool_distribution": {},
                "tier_distribution": {},
                "total_estimated_cost_usd": 0.0,
            }
        total = len(items)
        errors = sum(1 for t in items if t.get("error"))
        cache_hits = sum(1 for t in items if t.get("cache_hit"))
        avg_lat = sum(t.get("latency_ms", 0.0) for t in items) / total
        tool_counts = Counter(tool for t in items for tool in (t.get("tools_called") or []))
        tier_counts = Counter(t.get("model_tier", "unknown") for t in items)
        total_cost = sum(t.get("estimated_cost_usd", 0.0) for t in items)
        return {
            "total_traces": total,
            "avg_latency_ms": round(avg_lat, 2),
            "error_rate_pct": round((errors / total) * 100.0, 2),
            "cache_hit_rate_pct": round((cache_hits / total) * 100.0, 2),
            "tool_distribution": dict(tool_counts),
            "tier_distribution": dict(tier_counts),
            "total_estimated_cost_usd": round(total_cost, 6),
        }


DEFAULT_EVAL_CASES: List[Dict[str, Any]] = [
    {
        "id": "eval_instance_fleet_audit",
        "prompt": "Show all my EC2 instances with CPU utilization, state, monthly cost, and rightsizing plan",
        "expected_tools": ["live_inventory_instances"],
        "required_terms": ["EC2", "CPU", "/mo"],
        "category": "instance_inventory",
    },
    {
        "id": "eval_instance_idle_stopped",
        "prompt": "Which instances are idle or stopped right now and how much can we save?",
        "expected_tools": ["live_inventory_instances"],
        "required_terms": ["Instance", "State"],
        "category": "instance_inventory",
    },
    {
        "id": "eval_graviton_pricing",
        "prompt": "Compare m5.2xlarge with Graviton pricing in us-east-1",
        "expected_tools": ["pricing_rag"],
        "required_terms": ["m5.2xlarge", "Graviton", "On-Demand"],
        "category": "pricing",
    },
    {
        "id": "eval_cloudtrail_spike",
        "prompt": "Why did our compute cost spike this week? Check CloudTrail.",
        "expected_tools": ["cloudtrail_forensics"],
        "required_terms": ["CloudTrail"],
        "category": "forensics",
    },
    {
        "id": "eval_terraform_remediation",
        "prompt": "Generate a Terraform pull request to downsize idle compute",
        "expected_tools": ["terraform_pr"],
        "required_terms": ["Terraform", "diff"],
        "category": "remediation",
    },
    {
        "id": "eval_kubernetes_opencost",
        "prompt": "Analyze Kubernetes pod efficiency and OpenCost rightsizing",
        "expected_tools": ["kubernetes_allocations"],
        "required_terms": ["Efficiency", "OpenCost"],
        "category": "kubernetes",
    },
    {
        "id": "eval_well_architected_policy",
        "prompt": "What are the AWS Well-Architected tagging and compliance guidelines?",
        "expected_tools": ["vector_knowledge"],
        "required_terms": ["Well-Architected"],
        "category": "policy",
    },
]


def evaluate_agent_suite(
    agent_fn: Callable[[str], Dict[str, Any]],
    cases: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Runs multi-objective evaluation across representative cloud-engineering prompts:
    scores tool-selection accuracy, response grounding completeness, and latency,
    and clusters any failures by root cause.
    """
    dataset = cases or DEFAULT_EVAL_CASES
    results: List[Dict[str, Any]] = []
    failure_clusters: Counter = Counter()

    for case in dataset:
        t0 = time.perf_counter()
        err = None
        output: Dict[str, Any] = {}
        try:
            output = agent_fn(case["prompt"]) or {}
        except Exception as exc:
            err = str(exc)
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)

        tool_called = output.get("tool_called") or ""
        tools_called = output.get("tools_called") or ([tool_called] if tool_called else [])
        answer = str(output.get("answer") or "")

        tool_ok = any(exp in tools_called for exp in case["expected_tools"])
        missing_terms = [term for term in case["required_terms"] if term.lower() not in answer.lower()]
        grounding_ok = len(missing_terms) == 0 and len(answer.strip()) > 40
        passed = (err is None) and tool_ok and grounding_ok

        if err:
            failure_clusters["runtime_exception"] += 1
        elif not tool_ok:
            failure_clusters["wrong_tool_selection"] += 1
        elif not grounding_ok:
            failure_clusters["insufficient_grounding"] += 1

        results.append({
            "id": case["id"],
            "category": case["category"],
            "passed": passed,
            "tool_ok": tool_ok,
            "grounding_ok": grounding_ok,
            "tools_called": tools_called,
            "expected_tools": case["expected_tools"],
            "missing_terms": missing_terms,
            "latency_ms": latency_ms,
            "error": err,
        })

    total = len(results)
    passed_count = sum(1 for r in results if r["passed"])
    tool_acc = sum(1 for r in results if r["tool_ok"]) / total if total else 0.0
    grounding_acc = sum(1 for r in results if r["grounding_ok"]) / total if total else 0.0
    avg_lat = sum(r["latency_ms"] for r in results) / total if total else 0.0

    return {
        "total_cases": total,
        "passed_cases": passed_count,
        "pass_rate_pct": round((passed_count / total) * 100.0, 2) if total else 0.0,
        "tool_selection_accuracy_pct": round(tool_acc * 100.0, 2),
        "grounding_accuracy_pct": round(grounding_acc * 100.0, 2),
        "avg_latency_ms": round(avg_lat, 2),
        "failure_clusters": dict(failure_clusters),
        "results": results,
    }


agent_trace_recorder = AgentTraceRecorder()
