"""Bodhi (बोधि) — FastAPI Application Entrypoint.

Wires shared core services, the reserved Auth slot, and all three product mode routers:
  - Feature 1: /api/spaces       (Bodhi Spaces — NotebookLM-style multi-source studio — LIVE)
  - Feature 2: /api/interactive  (Visual Interactive Teacher — Collaborator slot)
  - Feature 3: /api/chat         (General Multilingual LLM — Upcoming slot)
"""
from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.auth.router import router as auth_router
from backend.core.config import (
    BRAND_DIR,
    FRONTEND_DIR,
    LANGUAGES,
    VOICE_PRESETS,
    get_sarvam_llm_model,
    is_sarvam_configured,
)
from backend.core.supabase_client import is_supabase_configured
from backend.features.chat.router import router as chat_router
from backend.features.griha.router import router as griha_router
from backend.features.interactive.router import router as interactive_router
from backend.features.kaushal.router import router as kaushal_router
from backend.features.spaces.router import router as spaces_router

app = FastAPI(title="Bodhi (बोधि)", version="1.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(spaces_router)
app.include_router(kaushal_router)
app.include_router(griha_router)
app.include_router(interactive_router)
app.include_router(chat_router)


@app.get("/api/status")
async def api_status():
    return {
        "app": "Bodhi",
        "app_devanagari": "बोधि",
        "sarvam_configured": is_sarvam_configured(),
        "supabase_configured": is_supabase_configured(),
        "llm_model": get_sarvam_llm_model(),
        "models": {
            "vision": "sarvam-doc-ai (akshar)",
            "llm": get_sarvam_llm_model(),
            "translate_formal": "sarvam-translate:v1",
            "translate_colloquial": "mayura:v1",
            "tts_pro": "bulbul:v4-pro",
            "tts_flash": "bulbul:v4-flash",
        },
        "languages": LANGUAGES,
        "voices": VOICE_PRESETS,
        "features": {
            "spaces": True,
            "kaushal": True,
            "griha": True,
            "interactive": False,
            "chat": False,
        },
    }


app.mount("/brand", StaticFiles(directory=str(BRAND_DIR)), name="brand")
app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/")
async def index():
    return FileResponse(str(FRONTEND_DIR / "index.html"))
