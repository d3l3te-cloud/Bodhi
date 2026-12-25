"""Reserved Auth module for Bodhi (JWT / Google OAuth / Supabase ready).

Currently runs in open Guest Workspace mode so Feature 1 & Feature 2 can be built cleanly.
Plug in real user sessions here later without touching feature routers.
"""
from __future__ import annotations

from fastapi import APIRouter

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.get("/status")
async def auth_status():
    return {
        "enabled": False,
        "mode": "guest",
        "providers": ["google", "email"],
        "message": "Auth slot ready — guest workspace active.",
    }


@router.get("/me")
async def auth_me():
    return {
        "authenticated": False,
        "user": {"id": "guest", "name": "Guest Learner", "role": "guest"},
    }
