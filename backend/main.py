"""Bodhi (बोधि) — FastAPI Application Entrypoint.

Wires shared core services, the reserved Auth slot, and all three product mode routers:
  - Feature 1: /api/spaces       (Bodhi Spaces — NotebookLM-style multi-source studio — LIVE)
  - Feature 2: /api/interactive  (Visual Interactive Teacher — Collaborator slot)
  - Feature 3: /api/chat         (General Multilingual LLM — Upcoming slot)
"""
from __future__ import annotations

import logging
from urllib.parse import quote

from fastapi import FastAPI
from fastapi import Request
from fastapi.responses import JSONResponse
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.auth.router import router as auth_router
from backend.core.config import (
    IS_PRODUCTION,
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
from backend.security.limits import release_job

app = FastAPI(title="Bodhi (बोधि)", version="1.2.0")

logger = logging.getLogger("bodhi.api")
CSP = (
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; "
    "script-src 'self' https://cdn.jsdelivr.net; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net; "
    "img-src 'self' data: blob: https:; media-src 'self' blob:; "
    "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net; "
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co; "
    "frame-src 'self' blob:; worker-src 'self' blob:"
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    request.state.generation_job_key = None
    try:
        if "token" in request.query_params:
            response = JSONResponse(
                {"detail": "Authentication tokens must be sent in the Authorization header."},
                status_code=400,
            )
        else:
            public_api_paths = {
                "/api/auth/status",
                "/api/auth/me",
                "/api/status",
                "/api/chat/status",
                "/api/interactive/status",
            }
            if (
                IS_PRODUCTION
                and request.url.path.startswith("/api/")
                and request.url.path not in public_api_paths
                and not (request.method == "GET" and request.url.path.startswith("/api/chat/share/"))
            ):
                if not is_supabase_configured():
                    response = JSONResponse(
                        {"detail": "Authentication is not configured for this deployment."},
                        status_code=503,
                    )
                elif not request.headers.get("authorization"):
                    response = JSONResponse(
                        {"detail": "Google sign-in is required to use Bodhi."},
                        status_code=401,
                    )
                else:
                    response = await call_next(request)
            else:
                response = await call_next(request)
    finally:
        job_key = getattr(request.state, "generation_job_key", None)
        if job_key:
            release_job(job_key)

    response.headers["Content-Security-Policy-Report-Only"] = CSP
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), geolocation=(), microphone=(self)"
    if request.url.scheme == "https" or request.headers.get("x-forwarded-proto", "").lower() == "https":
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    warning = getattr(request.state, "input_warning", "")
    if warning:
        response.headers["X-Bodhi-Safety-Warning"] = quote(warning[:300], safe="")
    return response


@app.exception_handler(Exception)
async def hide_unexpected_errors(request: Request, exc: Exception):
    logger.error(
        "Unhandled API error for %s %s",
        request.method,
        request.url.path,
        exc_info=(type(exc), exc, exc.__traceback__),
    )
    return JSONResponse({"detail": "Could not process request."}, status_code=500)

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
            "interactive": True,
            "chat": False,
        },
    }


app.mount("/brand", StaticFiles(directory=str(BRAND_DIR)), name="brand")
app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/")
@app.get("/kaushal")
@app.get("/kaushal/{subpath:path}")
@app.get("/griha")
@app.get("/parikshan")
@app.get("/parikshan/{subpath:path}")
@app.get("/tutor")
@app.get("/share/{share_id}")
async def index():
    return FileResponse(str(FRONTEND_DIR / "index.html"))
