from __future__ import annotations

import threading
import time
from collections import deque

from fastapi import HTTPException

_lock = threading.Lock()
_hits: dict[str, deque[float]] = {}
_active_jobs: dict[str, int] = {}
_calls = 0


def rate_limit(key: str, limit: int = 20, window: int = 3600) -> None:
    global _calls
    now = time.monotonic()
    with _lock:
        hits = _hits.setdefault(key, deque())
        while hits and now - hits[0] >= window:
            hits.popleft()
        if len(hits) >= limit:
            retry = int(window - (now - hits[0])) + 1
            raise HTTPException(
                status_code=429,
                detail="Too many requests. Please try again later.",
                headers={"Retry-After": str(retry)},
            )
        hits.append(now)
        _calls += 1
        if _calls % 1000 == 0:
            expired = [
                stale_key
                for stale_key, stale_hits in _hits.items()
                if not stale_hits or now - stale_hits[-1] >= 86400
            ]
            for stale_key in expired:
                _hits.pop(stale_key, None)


def reserve_job(key: str, max_concurrent: int = 3) -> None:
    with _lock:
        active = _active_jobs.get(key, 0)
        if active >= max_concurrent:
            raise HTTPException(
                status_code=429,
                detail="Too many requests are already running. Please try again shortly.",
                headers={"Retry-After": "10"},
            )
        _active_jobs[key] = active + 1


def release_job(key: str) -> None:
    with _lock:
        active = _active_jobs.get(key, 0)
        if active <= 1:
            _active_jobs.pop(key, None)
        else:
            _active_jobs[key] = active - 1
