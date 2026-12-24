"""
CloudPulse Dedicated Distributed Background Worker
Runs scheduled start/stop wave evaluations, RDS 7-day auto-restart checks,
GPU exception expiry sweeps, and idle detection outside the HTTP API process.
Protected by Redis distributed leader locks so multiple replicas never double-execute.
"""

import asyncio
import logging
import os
import signal
import sys
from pathlib import Path

_backend_dir = Path(__file__).resolve().parent
_repo_dir = _backend_dir.parent
for _p in (str(_backend_dir), str(_repo_dir)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from core.config import settings
from core.distributed import distributed_coordinator
from core.logging import configure_structured_logging
from database.init_db import initialize_database
from services.scheduler_engine import scheduler_engine
from services.gpu_governance import gpu_governance_service
from services.auto_turnon_automation import auto_turnon_automation

logger = logging.getLogger("cloudpulse.worker")
_STOP = False


def _handle_stop(signum, frame):
    global _STOP
    logger.info(f"Received signal {signum}; shutting down worker gracefully.")
    _STOP = True


async def worker_main():
    configure_structured_logging(level=os.getenv("LOG_LEVEL", "INFO"), use_json=True)
    initialize_database()
    interval = int(os.getenv("WORKER_TICK_INTERVAL_SEC", "60"))
    dry_run = not settings.enable_live_scheduling
    logger.info(f"CloudPulse worker started (interval={interval}s, dry_run={dry_run}).")

    while not _STOP:
        with distributed_coordinator.leader_lock("cloudpulse_worker_tick", ttl_seconds=settings.scheduler_lock_ttl_sec) as is_leader:
            if is_leader:
                try:
                    await scheduler_engine.run_scheduler_tick(dry_run=dry_run)
                except Exception as exc:
                    logger.error(f"Worker scheduler tick failed: {exc}")
                try:
                    expired = gpu_governance_service.sweep_expired_exceptions()
                    if expired:
                        logger.info(f"Expired {expired} GPU exception(s).")
                except Exception as exc:
                    logger.error(f"Worker GPU expiry sweep failed: {exc}")
                try:
                    stopped_leases = auto_turnon_automation.sweep_expired_wakeups(dry_run=dry_run)
                    if stopped_leases:
                        logger.info(f"Auto-stopped {len(stopped_leases)} expired on-demand wake-up lease(s).")
                except Exception as exc:
                    logger.error(f"Worker wake-up TTL sweep failed: {exc}")
            else:
                logger.debug("Skipping worker tick; another replica holds leader lock.")
        await asyncio.sleep(interval)

    logger.info("CloudPulse worker exited cleanly.")


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, _handle_stop)
    signal.signal(signal.SIGINT, _handle_stop)
    asyncio.run(worker_main())
