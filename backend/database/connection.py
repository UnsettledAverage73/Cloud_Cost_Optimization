import os
import time
import logging
from pathlib import Path
from typing import AsyncGenerator

logger = logging.getLogger("cloudpulse.database")

try:
    from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
except Exception as e:
    logger.warning(f"Async SQLAlchemy initialization warning (greenlet): {e}")
    create_async_engine = None
    async_sessionmaker = None
    AsyncSession = None

from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker, Session, DeclarativeBase

# Environment-configurable connection URIs
POSTGRES_USER = os.getenv("POSTGRES_USER", "postgres")
POSTGRES_PASSWORD = os.getenv("POSTGRES_PASSWORD", "postgrespassword")
POSTGRES_HOST = os.getenv("POSTGRES_HOST", "localhost")
POSTGRES_PORT = os.getenv("POSTGRES_PORT", "5432")
POSTGRES_DB = os.getenv("POSTGRES_DB", "cloudpulse_db")

DEFAULT_SYNC_URL = f"postgresql+psycopg2://{POSTGRES_USER}:{POSTGRES_PASSWORD}@{POSTGRES_HOST}:{POSTGRES_PORT}/{POSTGRES_DB}"
DEFAULT_ASYNC_URL = f"postgresql+asyncpg://{POSTGRES_USER}:{POSTGRES_PASSWORD}@{POSTGRES_HOST}:{POSTGRES_PORT}/{POSTGRES_DB}"

raw_db_url = os.getenv("DATABASE_URL", DEFAULT_SYNC_URL)
if "dpg-" in raw_db_url and not os.getenv("RENDER"):
    # If Render private internal DB hostname is passed on local machine, fall back to local PostgreSQL container
    raw_db_url = DEFAULT_SYNC_URL
if raw_db_url.startswith("postgres://"):
    raw_db_url = raw_db_url.replace("postgres://", "postgresql+psycopg2://", 1)
elif raw_db_url.startswith("postgresql://"):
    raw_db_url = raw_db_url.replace("postgresql://", "postgresql+psycopg2://", 1)

POSTGRES_SYNC_URL = raw_db_url

_BACKEND_DATA_DIR = Path(__file__).resolve().parent.parent / "data"
_BACKEND_DATA_DIR.mkdir(parents=True, exist_ok=True)
LOCAL_SQLITE_URL = os.getenv(
    "LOCAL_SQLITE_URL",
    f"sqlite:///{(_BACKEND_DATA_DIR / 'cloudpulse_local.db').as_posix()}",
)
REQUIRE_POSTGRES = os.getenv("REQUIRE_POSTGRES", "false").lower() in ("true", "1", "yes")


class Base(DeclarativeBase):
    pass


# Probe engine targeting primary PostgreSQL/TimescaleDB with short timeout
_pg_connect_args = {"connect_timeout": 2} if POSTGRES_SYNC_URL.startswith("postgresql") else {}
pg_probe_engine = create_engine(
    POSTGRES_SYNC_URL,
    pool_size=5,
    max_overflow=10,
    pool_recycle=300,
    pool_pre_ping=True,
    connect_args=_pg_connect_args,
)


def _probe_postgres_sync() -> bool:
    try:
        with pg_probe_engine.connect() as conn:
            conn.execute(text("SELECT 1;"))
        return True
    except Exception:
        return False


_POSTGRES_REACHABLE = _probe_postgres_sync()
if _POSTGRES_REACHABLE or REQUIRE_POSTGRES or POSTGRES_SYNC_URL.startswith("sqlite"):
    DATABASE_URL = POSTGRES_SYNC_URL
    USING_SQLITE_FALLBACK = POSTGRES_SYNC_URL.startswith("sqlite")
else:
    DATABASE_URL = LOCAL_SQLITE_URL
    USING_SQLITE_FALLBACK = True
    logger.warning(
        "Primary PostgreSQL not reachable; using local SQLite operational fallback at %s",
        LOCAL_SQLITE_URL,
    )

if os.getenv("ASYNC_DATABASE_URL"):
    ASYNC_DATABASE_URL = os.getenv("ASYNC_DATABASE_URL")
else:
    ASYNC_DATABASE_URL = (
        DATABASE_URL
        .replace("postgresql+psycopg2://", "postgresql+asyncpg://", 1)
        .replace("postgresql://", "postgresql+asyncpg://", 1)
    )

if DATABASE_URL.startswith("sqlite"):
    sync_engine = create_engine(
        DATABASE_URL,
        connect_args={"check_same_thread": False},
    )
else:
    sync_engine = create_engine(
        DATABASE_URL,
        pool_size=10,
        max_overflow=20,
        pool_timeout=5,
        pool_recycle=300,
        pool_pre_ping=True,
        connect_args={
            "connect_timeout": 3,
            "options": "-c statement_timeout=15000 -c lock_timeout=5000",
        },
    )

SyncSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=sync_engine)

if create_async_engine is not None and async_sessionmaker is not None and not DATABASE_URL.startswith("sqlite"):
    async_engine = create_async_engine(
        ASYNC_DATABASE_URL,
        pool_size=10,
        max_overflow=20,
        pool_timeout=5,
        pool_recycle=300,
        pool_pre_ping=True,
    )
    AsyncSessionLocal = async_sessionmaker(
        bind=async_engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autocommit=False,
        autoflush=False,
    )
else:
    async_engine = None
    AsyncSessionLocal = None


def get_sync_db() -> Session:
    """Yield a synchronous database session."""
    db = SyncSessionLocal()
    try:
        yield db
    finally:
        db.close()


async def get_async_db() -> AsyncGenerator[AsyncSession, None]:
    """Yield an asynchronous database session for FastAPI endpoints."""
    if AsyncSessionLocal is None:
        raise RuntimeError("AsyncSessionLocal is unavailable in SQLite fallback mode.")
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()


def ping_database() -> dict:
    """Verify connectivity, latency SLI, and TimescaleDB extension status on PostgreSQL."""
    start = time.perf_counter()
    try:
        with pg_probe_engine.connect() as conn:
            version = conn.execute(text("SELECT version();")).scalar()
            timescale_version = conn.execute(
                text("SELECT extversion FROM pg_extension WHERE extname='timescaledb';")
            ).scalar()
            latency_ms = round((time.perf_counter() - start) * 1000, 2)
            return {
                "status": "connected",
                "latency_ms": latency_ms,
                "postgres_version": version,
                "timescaledb_version": timescale_version or "not installed",
                "operational_backend": "postgresql",
            }
    except Exception as e:
        latency_ms = round((time.perf_counter() - start) * 1000, 2)
        logger.debug(f"Database ping failed: {str(e)}")
        return {
            "status": "disconnected",
            "latency_ms": latency_ms,
            "error": str(e),
            "operational_backend": "sqlite_fallback" if USING_SQLITE_FALLBACK else "disconnected",
        }


def is_database_connected() -> bool:
    """Boolean helper checking whether primary PostgreSQL/TimescaleDB is reachable."""
    return ping_database().get("status") == "connected"


def is_operational_db_available() -> bool:
    """Boolean helper checking whether the configured operational ORM engine (Postgres or SQLite fallback) is ready."""
    try:
        with sync_engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True
    except Exception:
        return False
