"""
CloudPulse Workload-Aware AI Routing Gateway (Phase 2)
Consolidates LLM inference across tiers so every request uses the right-sized model:
- Tier 0 (Zero-LLM): Deterministic slash commands, rate cards, health checks -> 0 tokens
- Tier 1 (Small/Fast): Short rationales, classification, summaries -> 8B / local Ollama
- Tier 2 (Standard): Multi-domain FinOps Q&A, anomaly forensics -> mid-tier compound-mini
- Tier 3 (Frontier/Code): Terraform/HCL generation & complex architecture -> 70B / compound

Enforces multi-layer caching (exact Redis/local, async singleflight coalescing, and
embedding cosine semantic deduplication), per-tenant token/USD metering, and daily budgets.
"""

import asyncio
import hashlib
import logging
import math
import os
import re
import time
import zlib
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx

try:
    from core.distributed import distributed_coordinator
    from core.metrics import record_ai_gateway_metric
    from database.connection import SyncSessionLocal, is_operational_db_available
    from database.models import AIUsageLedger
    from services.llm_engine import llm_engine, FINOPS_SYSTEM_PROMPT
except ImportError:
    from backend.core.distributed import distributed_coordinator
    from backend.core.metrics import record_ai_gateway_metric
    from backend.database.connection import SyncSessionLocal, is_operational_db_available
    from backend.database.models import AIUsageLedger
    from backend.services.llm_engine import llm_engine, FINOPS_SYSTEM_PROMPT

logger = logging.getLogger("cloudpulse.ai.gateway")

# Approximate $/1M tokens pricing used for cost metering and budget circuit breakers
MODEL_COST_PER_1M: Dict[str, Tuple[float, float]] = {
    "deterministic": (0.0, 0.0),
    "qwen2.5:0.5b": (0.0, 0.0),
    "llama-3.1-8b-instant": (0.05, 0.08),
    "groq/compound-mini": (0.15, 0.30),
    "openai/gpt-oss-20b": (0.10, 0.25),
    "llama-3.3-70b-versatile": (0.59, 0.79),
    "groq/compound": (0.50, 0.80),
    "openai/gpt-oss-120b": (0.75, 1.25),
}

TIER_MODELS: Dict[str, List[str]] = {
    "tier0_zero_llm": ["deterministic"],
    "tier1_fast": ["llama-3.1-8b-instant", "openai/gpt-oss-20b", "qwen2.5:0.5b"],
    "tier2_standard": ["groq/compound-mini", "llama-3.1-8b-instant"],
    "tier3_frontier": ["llama-3.3-70b-versatile", "groq/compound", "openai/gpt-oss-120b"],
}


def _estimate_tokens(text: str) -> int:
    return max(1, len(text or "") // 4)


def _hashed_embed(text: str, dims: int = 128) -> List[float]:
    """Deterministic lightweight bag-of-words hashed unit vector for zero-dependency semantic dedup."""
    vec = [0.0] * dims
    tokens = re.findall(r"[a-z0-9]+", (text or "").lower())
    if not tokens:
        return vec
    for tok in tokens:
        idx = zlib.crc32(tok.encode("utf-8")) % dims
        vec[idx] += 1.0
    norm = math.sqrt(sum(v * v for v in vec))
    return [v / norm for v in vec] if norm > 0 else vec


def _cosine(a: List[float], b: List[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


class WorkloadAwareAIGateway:
    """Routes AI requests by complexity, caches/deduplicates calls, and enforces daily spend budgets."""

    def __init__(self):
        self.semantic_threshold = float(os.getenv("AI_SEMANTIC_CACHE_THRESHOLD", "0.92"))
        self.daily_budget_usd = float(os.getenv("AI_DAILY_BUDGET_USD", "25.0"))
        self.cache_ttl_sec = int(os.getenv("AI_CACHE_TTL_SEC", "600"))
        self._semantic_entries: List[Dict[str, Any]] = []
        self._usage_log: List[Dict[str, Any]] = []
        self.stats = {
            "total_requests": 0,
            "tier0_zero_llm": 0,
            "tier1_fast": 0,
            "tier2_standard": 0,
            "tier3_frontier": 0,
            "exact_hits": 0,
            "semantic_hits": 0,
            "coalesced": 0,
            "budget_blocked": 0,
            "estimated_cost_usd": 0.0,
            "estimated_savings_usd": 0.0,
        }

    def classify_tier(self, prompt: str, task_hint: Optional[str] = None) -> str:
        """Selects the smallest sufficient model tier for a workload."""
        hint = (task_hint or "").lower().strip()
        p_low = (prompt or "").strip().lower()

        if p_low.startswith(("/audit", "/optimize", "/forecast", "/health", "/pricing", "/help", "/?")):
            return "tier0_zero_llm"
        if hint in ("zero_llm", "lookup", "slash"):
            return "tier0_zero_llm"
        if hint in ("rationale", "summary", "classify", "route", "fast"):
            return "tier1_fast"
        if hint in ("terraform", "iac", "hcl", "architecture", "frontier", "code"):
            return "tier3_frontier"

        if any(kw in p_low for kw in ("terraform", "opentofu", "hcl", "pull request", "multi-file", "architecture review", "helm chart", "karpenter")):
            return "tier3_frontier"
        if len(p_low) < 90 and not any(kw in p_low for kw in ("why", "spike", "anomaly", "forensic", "explain", "compare")):
            return "tier1_fast"
        return "tier2_standard"

    def _estimate_cost(self, model: str, prompt_tokens: int, completion_tokens: int) -> float:
        in_rate, out_rate = MODEL_COST_PER_1M.get(model, (0.20, 0.40))
        return round((prompt_tokens / 1_000_000.0) * in_rate + (completion_tokens / 1_000_000.0) * out_rate, 6)

    def _normalize_key(self, tenant_id: str, tier: str, prompt: str, inv_fp: str) -> str:
        norm = " ".join((prompt or "").lower().strip().split())
        digest = hashlib.sha256(f"{tenant_id}:{tier}:{inv_fp}:{norm}".encode("utf-8")).hexdigest()
        return f"aigw:{digest}"

    def _lookup_semantic_cache(self, tenant_id: str, tier: str, inv_fp: str, prompt: str) -> Optional[Dict[str, Any]]:
        now = time.time()
        self._semantic_entries = [e for e in self._semantic_entries if e["expires_at"] > now]
        q_vec = _hashed_embed(prompt)
        best = None
        best_sim = 0.0
        for e in self._semantic_entries:
            if e["tenant_id"] != tenant_id or e["tier"] != tier or e["inv_fp"] != inv_fp:
                continue
            sim = _cosine(q_vec, e["vector"])
            if sim >= self.semantic_threshold and sim > best_sim:
                best_sim = sim
                best = e["response"]
        return best

    def _store_semantic_cache(self, tenant_id: str, tier: str, inv_fp: str, prompt: str, response: Dict[str, Any]):
        self._semantic_entries.append({
            "tenant_id": tenant_id,
            "tier": tier,
            "inv_fp": inv_fp,
            "vector": _hashed_embed(prompt),
            "response": response,
            "expires_at": time.time() + self.cache_ttl_sec,
        })
        if len(self._semantic_entries) > 500:
            self._semantic_entries = self._semantic_entries[-500:]

    def get_tenant_daily_spend(self, tenant_id: str) -> float:
        today = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        total = 0.0
        for entry in self._usage_log:
            if entry["tenant_id"] == tenant_id:
                try:
                    dt = datetime.fromisoformat(entry["created_at"].replace("Z", "+00:00"))
                    if dt >= today:
                        total += float(entry["estimated_cost_usd"])
                except Exception:
                    continue
        if is_operational_db_available() and SyncSessionLocal:
            try:
                with SyncSessionLocal() as session:
                    rows = session.query(AIUsageLedger).filter(
                        AIUsageLedger.tenant_id == tenant_id,
                        AIUsageLedger.created_at >= today,
                    ).all()
                    if rows:
                        return round(sum(float(r.estimated_cost_usd) for r in rows), 6)
            except Exception:
                pass
        return round(total, 6)

    def _record_usage(
        self,
        tenant_id: str,
        endpoint: str,
        tier: str,
        provider: str,
        model: str,
        cache_status: str,
        prompt_tokens: int,
        completion_tokens: int,
        cost_usd: float,
        latency_ms: float,
    ):
        record = {
            "tenant_id": tenant_id,
            "endpoint": endpoint,
            "task_tier": tier,
            "provider": provider,
            "model": model,
            "cache_status": cache_status,
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "estimated_cost_usd": cost_usd,
            "latency_ms": round(latency_ms, 2),
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        self._usage_log.insert(0, record)
        self._usage_log = self._usage_log[:500]
        self.stats["estimated_cost_usd"] = round(self.stats["estimated_cost_usd"] + cost_usd, 6)
        record_ai_gateway_metric(tier, model, cache_status, prompt_tokens, completion_tokens, cost_usd)

        if is_operational_db_available() and SyncSessionLocal:
            try:
                with SyncSessionLocal() as session:
                    session.add(AIUsageLedger(
                        tenant_id=tenant_id,
                        endpoint=endpoint,
                        task_tier=tier,
                        provider=provider,
                        model=model,
                        cache_status=cache_status,
                        prompt_tokens=prompt_tokens,
                        completion_tokens=completion_tokens,
                        estimated_cost_usd=cost_usd,
                        latency_ms=round(latency_ms, 2),
                    ))
                    session.commit()
            except Exception as exc:
                logger.debug(f"AIUsageLedger persist fallback: {exc}")

    async def _try_ollama_async(self, prompt: str, system_prompt: str, max_tokens: int) -> Optional[Tuple[str, str]]:
        ollama_url = os.getenv("OLLAMA_URL", "http://localhost:11434/api").rstrip("/")
        model = os.getenv("OLLAMA_MODEL", "qwen2.5:0.5b")
        try:
            async with httpx.AsyncClient(timeout=2.5) as client:
                resp = await client.post(
                    f"{ollama_url}/generate",
                    json={
                        "model": model,
                        "prompt": f"{system_prompt}\n\n{prompt}",
                        "stream": False,
                        "options": {"num_predict": max_tokens},
                    },
                )
                if resp.status_code == 200:
                    text = (resp.json().get("response") or "").strip()
                    if text:
                        return text, model
        except Exception:
            pass
        return None

    async def complete_async(
        self,
        prompt: str,
        system_prompt: Optional[str] = None,
        task_hint: Optional[str] = None,
        tenant_id: str = "org-default",
        endpoint: str = "chat",
        inventory_fingerprint: str = "",
        max_tokens: int = 800,
        temperature: float = 0.2,
        deterministic_fallback: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Executes a workload-aware, cached, coalesced, budget-checked AI completion."""
        t0 = time.perf_counter()
        self.stats["total_requests"] += 1
        tier = self.classify_tier(prompt, task_hint=task_hint)
        self.stats[tier] = self.stats.get(tier, 0) + 1
        sys_p = system_prompt or FINOPS_SYSTEM_PROMPT
        prompt_tokens = _estimate_tokens(sys_p + "\n" + prompt)

        # Tier 0: Zero-LLM deterministic short-circuit
        if tier == "tier0_zero_llm":
            ans = deterministic_fallback or "Handled deterministically with zero LLM tokens."
            dur = (time.perf_counter() - t0) * 1000
            self._record_usage(tenant_id, endpoint, tier, "deterministic", "deterministic", "zero_llm", 0, 0, 0.0, dur)
            return {"response": ans, "tier": tier, "provider": "deterministic", "model": "deterministic", "cache_status": "zero_llm", "estimated_cost_usd": 0.0}

        cache_key = self._normalize_key(tenant_id, tier, prompt, inventory_fingerprint)

        # Layer 1: Exact normalized cache (Redis / local)
        cached = distributed_coordinator.cache_get(cache_key)
        if cached:
            self.stats["exact_hits"] += 1
            frontier_avoided = self._estimate_cost("llama-3.3-70b-versatile", prompt_tokens, 250)
            self.stats["estimated_savings_usd"] = round(self.stats["estimated_savings_usd"] + frontier_avoided, 6)
            dur = (time.perf_counter() - t0) * 1000
            self._record_usage(tenant_id, endpoint, tier, cached["provider"], cached["model"], "exact_hit", 0, 0, 0.0, dur)
            return {**cached, "cache_status": "exact_hit", "latency_ms": round(dur, 2)}

        # Layer 3: Semantic similarity cache (near-duplicate questions)
        sem_hit = self._lookup_semantic_cache(tenant_id, tier, inventory_fingerprint, prompt)
        if sem_hit:
            self.stats["semantic_hits"] += 1
            frontier_avoided = self._estimate_cost("llama-3.3-70b-versatile", prompt_tokens, 250)
            self.stats["estimated_savings_usd"] = round(self.stats["estimated_savings_usd"] + frontier_avoided, 6)
            dur = (time.perf_counter() - t0) * 1000
            self._record_usage(tenant_id, endpoint, tier, sem_hit["provider"], sem_hit["model"], "semantic_hit", 0, 0, 0.0, dur)
            return {**sem_hit, "cache_status": "semantic_hit", "latency_ms": round(dur, 2)}

        # Tenant daily budget circuit breaker
        if self.get_tenant_daily_spend(tenant_id) >= self.daily_budget_usd:
            self.stats["budget_blocked"] += 1
            dur = (time.perf_counter() - t0) * 1000
            fallback_text = deterministic_fallback or (
                f"Daily AI inference budget (${self.daily_budget_usd:.2f}) reached for tenant '{tenant_id}'. "
                "Returned deterministic analysis without incurring additional LLM cost."
            )
            self._record_usage(tenant_id, endpoint, tier, "budget_fallback", "deterministic", "budget_blocked", 0, 0, 0.0, dur)
            return {"response": fallback_text, "tier": tier, "provider": "budget_fallback", "model": "deterministic", "cache_status": "budget_blocked", "estimated_cost_usd": 0.0}

        # Layer 2: Singleflight coalescing for concurrent duplicate calls
        async def _execute_call() -> Dict[str, Any]:
            messages = [{"role": "system", "content": sys_p}, {"role": "user", "content": prompt}]
            candidates = TIER_MODELS.get(tier, TIER_MODELS["tier2_standard"])

            if llm_engine and llm_engine.is_available():
                for candidate in candidates:
                    if candidate == "qwen2.5:0.5b":
                        continue
                    reply = await asyncio.to_thread(
                        llm_engine.chat_completion, messages, max_tokens, temperature, candidate
                    )
                    if reply:
                        comp_tokens = _estimate_tokens(reply)
                        cost = self._estimate_cost(candidate, prompt_tokens, comp_tokens)
                        baseline = self._estimate_cost("llama-3.3-70b-versatile", prompt_tokens, comp_tokens)
                        if baseline > cost:
                            self.stats["estimated_savings_usd"] = round(self.stats["estimated_savings_usd"] + (baseline - cost), 6)
                        return {
                            "response": reply,
                            "tier": tier,
                            "provider": "groq",
                            "model": candidate,
                            "prompt_tokens": prompt_tokens,
                            "completion_tokens": comp_tokens,
                            "estimated_cost_usd": cost,
                        }

            # Local small-model Ollama fallback for Tier 1/2
            if tier in ("tier1_fast", "tier2_standard"):
                ol = await self._try_ollama_async(prompt, sys_p, min(max_tokens, 500))
                if ol:
                    text, model_name = ol
                    return {
                        "response": text,
                        "tier": tier,
                        "provider": "ollama_local",
                        "model": model_name,
                        "prompt_tokens": prompt_tokens,
                        "completion_tokens": _estimate_tokens(text),
                        "estimated_cost_usd": 0.0,
                    }

            return {
                "response": deterministic_fallback or "Autonomous deterministic FinOps analysis (no external LLM configured).",
                "tier": tier,
                "provider": "rule_fallback",
                "model": "deterministic",
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "estimated_cost_usd": 0.0,
            }

        res, was_coalesced = await distributed_coordinator.coalesce_async(cache_key, _execute_call)
        dur = (time.perf_counter() - t0) * 1000
        if was_coalesced:
            self.stats["coalesced"] += 1
            status_lbl = "coalesced"
            cost_recorded = 0.0
        else:
            status_lbl = "miss"
            cost_recorded = float(res.get("estimated_cost_usd", 0.0))
            distributed_coordinator.cache_set(cache_key, res, ttl_seconds=self.cache_ttl_sec)
            self._store_semantic_cache(tenant_id, tier, inventory_fingerprint, prompt, res)

        self._record_usage(
            tenant_id=tenant_id,
            endpoint=endpoint,
            tier=tier,
            provider=res["provider"],
            model=res["model"],
            cache_status=status_lbl,
            prompt_tokens=0 if was_coalesced else int(res.get("prompt_tokens", 0)),
            completion_tokens=0 if was_coalesced else int(res.get("completion_tokens", 0)),
            cost_usd=cost_recorded,
            latency_ms=dur,
        )
        return {**res, "cache_status": status_lbl, "latency_ms": round(dur, 2)}

    def get_routing_metrics(self) -> Dict[str, Any]:
        total = max(1, self.stats["total_requests"])
        hits = self.stats["exact_hits"] + self.stats["semantic_hits"] + self.stats["coalesced"]
        return {
            **self.stats,
            "cache_and_dedup_hit_rate_pct": round((hits / total) * 100.0, 2) if self.stats["total_requests"] > 0 else 0.0,
            "daily_budget_usd": self.daily_budget_usd,
            "semantic_threshold": self.semantic_threshold,
            "recent_usage": self._usage_log[:25],
            "tier_models": TIER_MODELS,
        }

    def clear_caches(self):
        distributed_coordinator.cache_clear_prefix("aigw:")
        self._semantic_entries.clear()


ai_gateway = WorkloadAwareAIGateway()
