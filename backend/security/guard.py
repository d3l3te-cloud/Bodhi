from __future__ import annotations

from typing import Optional

from fastapi import HTTPException, Request

from backend.core.sarvam_client import chat_105b
from backend.security.input_rules import check_input, precheck
from backend.security.limits import rate_limit, reserve_job


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _identity(user_id: Optional[str], client_ip: str) -> str:
    return user_id or f"ip:{client_ip}"


def _limit_paid_request(
    user_id: Optional[str],
    client_ip: str,
    limit: int = 20,
    window: int = 3600,
) -> str:
    identity = _identity(user_id, client_ip)
    rate_limit(f"generation:{identity}", limit=limit, window=window)
    rate_limit(f"generation-ip:{client_ip}", limit=100, window=3600)
    rate_limit(f"daily:{identity}", limit=100, window=86400)
    return f"jobs:{identity}"


def limit_paid_request(
    request: Request,
    user_id: Optional[str],
    *,
    limit: int = 20,
    window: int = 3600,
) -> None:
    if getattr(request.state, "paid_request_reserved", False):
        return
    client_ip = _client_ip(request)
    job_key = _limit_paid_request(user_id, client_ip, limit, window)
    reserve_job(job_key, max_concurrent=3)
    request.state.generation_job_key = job_key
    request.state.paid_request_reserved = True


async def _classify(system: str, payload: str) -> str:
    return await chat_105b(
        [
            {"role": "system", "content": system},
            {"role": "user", "content": payload},
        ],
        temperature=0,
        max_tokens=450,
        reasoning_effort="none",
    )


async def guard_input(
    request: Request,
    user_id: Optional[str],
    section: str,
    raw: str,
    *,
    context: str = "",
) -> str:
    early = precheck(section, raw, context)
    if early:
        raise HTTPException(status_code=422, detail=early["message"])

    client_ip = _client_ip(request)
    identity = _identity(user_id, client_ip)
    rate_limit(f"input-gate:{identity}", limit=40, window=3600)
    rate_limit(f"input-gate-ip:{client_ip}", limit=100, window=3600)
    job_key = getattr(request.state, "generation_job_key", None) or f"jobs:{identity}"
    if not getattr(request.state, "generation_job_key", None):
        reserve_job(job_key, max_concurrent=3)
        request.state.generation_job_key = job_key
    if not getattr(request.state, "paid_request_reserved", False):
        _limit_paid_request(user_id, client_ip)
        request.state.paid_request_reserved = True

    decision = await check_input(section, raw, _classify, context)
    if decision["action"] not in {"allow", "warn"}:
        raise HTTPException(status_code=422, detail=decision["message"])
    if decision["action"] == "warn":
        request.state.input_warning = decision["message"]

    return decision["normalized"]
