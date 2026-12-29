"""Auth module for Bodhi — Google OAuth via Supabase Auth.

When SUPABASE_URL and SUPABASE_ANON_KEY are configured in `.env`, the browser
completes Google OAuth with Supabase and passes `Authorization: Bearer <jwt>`.
Without Supabase env vars, Bodhi seamlessly runs in Guest Workspace mode.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Header, HTTPException

from backend.core.config import IS_PRODUCTION
from backend.core.supabase_client import (
    db_upsert,
    get_supabase_public_config,
    is_supabase_configured,
    verify_user_token,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.get("/status")
async def auth_status():
    pub = get_supabase_public_config()
    return {
        "enabled": is_supabase_configured(),
        "guest_allowed": not IS_PRODUCTION,
        "mode": (
            "supabase_google_oauth"
            if is_supabase_configured()
            else "unavailable"
            if IS_PRODUCTION
            else "guest"
        ),
        "providers": ["google"],
        "supabase": pub,
        "message": (
            "Google OAuth via Supabase ready."
            if is_supabase_configured()
            else "Authentication is not configured."
            if IS_PRODUCTION
            else "Guest mode active — add Supabase credentials to enable Google OAuth and cloud sync."
        ),
    }


@router.get("/me")
async def auth_me(authorization: Optional[str] = Header(default=None)):
    if authorization and is_supabase_configured():
        user = await verify_user_token(authorization)
        if user:
            return {"authenticated": True, "user": user}
    if IS_PRODUCTION:
        raise HTTPException(
            status_code=401,
            detail="Google sign-in is required to access Bodhi.",
        )
    return {
        "authenticated": False,
        "user": {"id": "guest", "name": "Guest Learner", "email": "", "avatar_url": "", "role": "guest"},
    }


@router.post("/sync-profile")
async def auth_sync_profile(authorization: Optional[str] = Header(default=None)):
    if not authorization:
        raise HTTPException(status_code=401, detail="Missing Authorization token.")
    user = await verify_user_token(authorization)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid or expired session token.")
    now_iso = datetime.now(timezone.utc).isoformat()
    await db_upsert(
        "users_profile",
        {
            "id": user["id"],
            "email": user["email"],
            "full_name": user["name"],
            "avatar_url": user.get("avatar_url", ""),
            "updated_at": now_iso,
        },
        on_conflict="id",
    )
    return {"ok": True, "user": user}
