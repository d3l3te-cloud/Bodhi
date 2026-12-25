"""Feature 3 Slot — General Multilingual LLM Mode (upcoming)."""
from __future__ import annotations

from fastapi import APIRouter

router = APIRouter(prefix="/api/chat", tags=["chat"])


@router.get("/status")
async def chat_status():
    return {
        "feature": "chat",
        "ready": False,
        "message": "Slot ready for Feature 3 (General Multilingual LLM Chat).",
    }
