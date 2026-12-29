"""Per-user Supabase DB & Storage sync for Parikshan (Spaces), files, LLM answers & Tutor sessions.

Always degrades gracefully:
  - When Google Auth / Supabase admin key isn't configured, every sync call is a fast no-op
    and Bodhi runs cleanly on local JSON/file storage under `data/`.
  - When configured, every authenticated user's Spaces, source texts, uploaded PDFs,
    generated files, audio episodes, LLM chats, and Tutor sessions are mirrored to Supabase
    under their verified `user_id`.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Optional

from backend.core.supabase_client import (
    db_delete,
    db_select,
    db_upsert,
    is_supabase_admin_configured,
    storage_download,
    storage_upload,
)

logger = logging.getLogger("bodhi.sync")
STORAGE_BUCKET = "bodhi-files"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


async def sync_space_to_supabase(space: dict[str, Any], user_id: Optional[str]) -> bool:
    if not user_id or not is_supabase_admin_configured():
        return False
    res = await db_upsert(
        "spaces",
        {
            "id": space["id"],
            "user_id": user_id,
            "name": space.get("name", "Untitled Space"),
            "description": space.get("description", ""),
            "accent": space.get("accent", "#f6b25e"),
            "default_language": space.get("default_language", "en-IN"),
            "meta_json": space,
            "updated_at": _now_iso(),
        },
        on_conflict="id",
    )
    return res is not None


async def delete_space_from_supabase(space_id: str, user_id: Optional[str]) -> bool:
    if not user_id or not is_supabase_admin_configured():
        return False
    return await db_delete("spaces", {"id": f"eq.{space_id}", "user_id": f"eq.{user_id}"})


async def sync_source_text_to_supabase(
    space_id: str,
    source_id: str,
    user_id: Optional[str],
    filename: str,
    extracted_text: str,
) -> bool:
    if not user_id or not is_supabase_admin_configured():
        return False
    res = await db_upsert(
        "space_source_texts",
        {
            "space_id": space_id,
            "source_id": source_id,
            "user_id": user_id,
            "filename": filename,
            "extracted_text": extracted_text[:500000],
        },
        on_conflict="space_id,source_id",
    )
    return res is not None


async def sync_file_to_supabase(
    file_id: str,
    space_id: str,
    user_id: Optional[str],
    kind: str,
    filename: str,
    data: bytes,
    mime_type: str,
) -> bool:
    if not user_id or not is_supabase_admin_configured() or not data:
        return False
    storage_path = f"{user_id}/{space_id}/{kind}/{filename}"
    uploaded = await storage_upload(STORAGE_BUCKET, storage_path, data, mime_type=mime_type)
    if not uploaded:
        return False
    res = await db_upsert(
        "space_files",
        {
            "id": file_id,
            "space_id": space_id,
            "user_id": user_id,
            "kind": kind,
            "filename": filename,
            "mime_type": mime_type,
            "size_bytes": len(data),
            "storage_path": storage_path,
        },
        on_conflict="id",
    )
    return res is not None


async def fetch_remote_user_spaces(user_id: Optional[str]) -> list[dict[str, Any]]:
    if not user_id or not is_supabase_admin_configured():
        return []
    rows = await db_select(
        "spaces",
        {
            "select": "meta_json",
            "user_id": f"eq.{user_id}",
            "order": "updated_at.desc",
        },
    )
    if not rows:
        return []
    out: list[dict[str, Any]] = []
    for r in rows:
        meta = r.get("meta_json")
        if isinstance(meta, dict) and meta.get("id"):
            out.append(meta)
    return out


async def fetch_remote_source_text(space_id: str, source_id: str, user_id: Optional[str]) -> Optional[str]:
    if not user_id or not is_supabase_admin_configured():
        return None
    rows = await db_select(
        "space_source_texts",
        {
            "select": "extracted_text",
            "space_id": f"eq.{space_id}",
            "source_id": f"eq.{source_id}",
            "user_id": f"eq.{user_id}",
            "limit": "1",
        },
    )
    if rows and isinstance(rows[0].get("extracted_text"), str):
        return rows[0]["extracted_text"]
    return None


async def fetch_remote_file_bytes(space_id: str, user_id: Optional[str], kind: str, filename: str) -> Optional[bytes]:
    if not user_id or not is_supabase_admin_configured():
        return None
    return await storage_download(STORAGE_BUCKET, f"{user_id}/{space_id}/{kind}/{filename}")


async def sync_tutor_session_to_supabase(session: dict[str, Any], user_id: Optional[str]) -> bool:
    if not user_id or not is_supabase_admin_configured():
        return False
    sid = session.get("id") or session.get("session_id")
    if not sid:
        return False
    res = await db_upsert(
        "tutor_sessions",
        {
            "id": sid,
            "user_id": user_id,
            "title": session.get("title") or session.get("topic") or "New Tutor Session",
            "language": session.get("language", "en-IN"),
            "session_json": session,
            "updated_at": _now_iso(),
        },
        on_conflict="id",
    )
    return res is not None
