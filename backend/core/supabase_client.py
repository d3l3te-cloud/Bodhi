"""Lightweight async Supabase REST & Auth helper for Bodhi.

Uses environment variables strictly server-side:
  - SUPABASE_URL
  - SUPABASE_ANON_KEY (publishable key — safe to share with browser for Google OAuth)
  - SUPABASE_SERVICE_ROLE_KEY (secret — NEVER sent to browser)

If Supabase env vars are not configured yet, all helpers fail gracefully so
Bodhi continues working cleanly with local JSON fallback under `data/`.
"""
from __future__ import annotations

import logging
import os
from typing import Any, Optional

import httpx
from dotenv import load_dotenv

from backend.core.config import BASE_DIR

logger = logging.getLogger("bodhi.supabase")


def _env(name: str) -> str:
    load_dotenv(BASE_DIR / ".env", override=True)
    return os.getenv(name, "").strip()


def get_supabase_url() -> str:
    return _env("SUPABASE_URL").rstrip("/")


def get_supabase_anon_key() -> str:
    return _env("SUPABASE_ANON_KEY") or _env("SUPABASE_PUBLISHABLE_KEY")


def get_supabase_service_key() -> str:
    return _env("SUPABASE_SERVICE_ROLE_KEY") or _env("SUPABASE_SECRET_KEY")


def is_supabase_configured() -> bool:
    url = get_supabase_url()
    anon = get_supabase_anon_key()
    return bool(url.startswith("https://") and anon and not anon.startswith("your_"))


def is_supabase_admin_configured() -> bool:
    return bool(is_supabase_configured() and get_supabase_service_key() and not get_supabase_service_key().startswith("your_"))


def get_supabase_public_config() -> dict[str, Any]:
    """Return strictly non-secret config for browser Google OAuth."""
    if not is_supabase_configured():
        return {"configured": False, "url": "", "anon_key": ""}
    return {
        "configured": True,
        "url": get_supabase_url(),
        "anon_key": get_supabase_anon_key(),
    }


def _service_headers(prefer: str = "return=representation") -> dict[str, str]:
    key = get_supabase_service_key() or get_supabase_anon_key()
    return {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "Prefer": prefer,
    }


async def verify_user_token(bearer_token: str) -> Optional[dict[str, Any]]:
    """Verify a Supabase Auth JWT via /auth/v1/user and return basic user dict."""
    if not is_supabase_configured() or not bearer_token:
        return None
    token = bearer_token.replace("Bearer ", "").strip()
    if not token:
        return None
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(
                f"{get_supabase_url()}/auth/v1/user",
                headers={
                    "apikey": get_supabase_anon_key(),
                    "Authorization": f"Bearer {token}",
                },
            )
        if resp.status_code != 200:
            return None
        data = resp.json()
        meta = data.get("user_metadata") or {}
        return {
            "id": data.get("id", ""),
            "email": data.get("email", ""),
            "name": meta.get("full_name") or meta.get("name") or (data.get("email", "").split("@")[0]),
            "avatar_url": meta.get("avatar_url") or meta.get("picture") or "",
            "provider": (data.get("app_metadata") or {}).get("provider", "google"),
        }
    except Exception as exc:
        logger.warning("Supabase token verification failed: %s", exc)
        return None


async def db_select(table: str, params: dict[str, str]) -> Optional[list[dict[str, Any]]]:
    if not is_supabase_admin_configured():
        return None
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.get(
                f"{get_supabase_url()}/rest/v1/{table}",
                headers=_service_headers(prefer="return=representation"),
                params=params,
            )
        if resp.status_code >= 400:
            logger.warning("Supabase SELECT %s failed (%s): %s", table, resp.status_code, resp.text[:200])
            return None
        return resp.json()
    except Exception as exc:
        logger.warning("Supabase SELECT %s error: %s", table, exc)
        return None


async def db_upsert(
    table: str,
    payload: dict[str, Any],
    on_conflict: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    if not is_supabase_admin_configured():
        return None
    prefer = "resolution=merge-duplicates,return=representation" if on_conflict else "return=representation"
    params = {"on_conflict": on_conflict} if on_conflict else None
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.post(
                f"{get_supabase_url()}/rest/v1/{table}",
                headers=_service_headers(prefer=prefer),
                params=params,
                json=payload,
            )
        if resp.status_code >= 400:
            logger.warning("Supabase UPSERT %s failed (%s): %s", table, resp.status_code, resp.text[:200])
            return None
        rows = resp.json()
        return rows[0] if isinstance(rows, list) and rows else payload
    except Exception as exc:
        logger.warning("Supabase UPSERT %s error: %s", table, exc)
        return None


async def db_patch(table: str, params: dict[str, str], payload: dict[str, Any]) -> bool:
    if not is_supabase_admin_configured():
        return False
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.patch(
                f"{get_supabase_url()}/rest/v1/{table}",
                headers=_service_headers(prefer="return=minimal"),
                params=params,
                json=payload,
            )
        return resp.status_code < 400
    except Exception as exc:
        logger.warning("Supabase PATCH %s error: %s", table, exc)
        return False


async def db_delete(table: str, params: dict[str, str]) -> bool:
    if not is_supabase_admin_configured():
        return False
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.delete(
                f"{get_supabase_url()}/rest/v1/{table}",
                headers=_service_headers(prefer="return=minimal"),
                params=params,
            )
        return resp.status_code < 400
    except Exception as exc:
        logger.warning("Supabase DELETE %s error: %s", table, exc)
        return False


async def storage_upload(bucket: str, object_path: str, data: bytes, mime_type: str = "application/octet-stream") -> bool:
    """Upload binary file to Supabase Storage (gracefully returns False if bucket/key not ready)."""
    if not is_supabase_admin_configured():
        return False
    key = get_supabase_service_key()
    url = f"{get_supabase_url()}/storage/v1/object/{bucket}/{object_path.lstrip('/')}"
    try:
        async with httpx.AsyncClient(timeout=40.0) as client:
            resp = await client.post(
                url,
                headers={
                    "apikey": key,
                    "Authorization": f"Bearer {key}",
                    "Content-Type": mime_type,
                    "x-upsert": "true",
                },
                content=data,
            )
        if resp.status_code >= 400:
            logger.warning("Supabase Storage upload %s/%s failed (%s): %s", bucket, object_path, resp.status_code, resp.text[:160])
            return False
        return True
    except Exception as exc:
        logger.warning("Supabase Storage upload error: %s", exc)
        return False


async def storage_download(bucket: str, object_path: str) -> Optional[bytes]:
    if not is_supabase_admin_configured():
        return None
    key = get_supabase_service_key()
    url = f"{get_supabase_url()}/storage/v1/object/{bucket}/{object_path.lstrip('/')}"
    try:
        async with httpx.AsyncClient(timeout=40.0) as client:
            resp = await client.get(url, headers={"apikey": key, "Authorization": f"Bearer {key}"})
        if resp.status_code != 200:
            return None
        return resp.content
    except Exception:
        return None


async def require_user_id(authorization: Optional[str]) -> Optional[str]:
    """Enforce mandatory Google Sign-In when Supabase Auth is configured.

    Returns the verified user UUID, or raises HTTPException(401) if missing/invalid.
    """
    from fastapi import HTTPException
    from backend.core.config import IS_PRODUCTION

    if not is_supabase_configured():
        if IS_PRODUCTION:
            raise HTTPException(
                status_code=503,
                detail="Authentication is not configured for this deployment.",
            )
        return None
    if not authorization:
        raise HTTPException(
            status_code=401,
            detail="Google sign-in is required to use Bodhi. Please sign in to continue.",
        )
    user = await verify_user_token(authorization)
    if not user or not user.get("id"):
        raise HTTPException(
            status_code=401,
            detail="Your session has expired. Please sign in with Google again.",
        )
    return user["id"]
