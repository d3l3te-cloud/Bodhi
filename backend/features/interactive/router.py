"""Feature 2 Slot — Interactive Visual Teacher (reserved for collaborator).

Build all Interactive Mode routes (STT, TTS sync, visual animation engine) here.
Reuse shared Sarvam helpers from `backend.core.sarvam_client`.
"""
from __future__ import annotations

from fastapi import APIRouter

router = APIRouter(prefix="/api/interactive", tags=["interactive"])


@router.get("/status")
async def interactive_status():
    return {
        "feature": "interactive",
        "ready": False,
        "owner": "collaborator",
        "message": "Slot ready for Feature 2 (Interactive Visual Teacher).",
    }
