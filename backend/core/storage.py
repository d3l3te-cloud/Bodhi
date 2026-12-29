"""Local JSON/file persistence for Bodhi Spaces (NotebookLM-style multi-source workspaces).

Swap this module later for Postgres / Supabase / Firestore once Auth is added.
Automatically migrates any legacy `data/sources/*` items into an initial Space on first read.
"""
from __future__ import annotations

import json
import re
import shutil
import time
import uuid
from pathlib import Path
from typing import Any, Optional

from backend.core.config import AUDIO_DIR, DATA_DIR, SOURCES_DIR

SPACES_DIR = DATA_DIR / "spaces"
SPACES_DIR.mkdir(parents=True, exist_ok=True)

SPACE_ACCENTS = ["#f6b25e", "#38bdf8", "#34d399", "#fb7185", "#a78bfa", "#f97316"]


def _safe_id(value: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9_-]", "", value)
    if not clean:
        raise ValueError("Invalid identifier")
    return clean


def _space_dir(space_id: str) -> Path:
    return SPACES_DIR / _safe_id(space_id)


def _space_meta_path(space_id: str) -> Path:
    return _space_dir(space_id) / "space.json"


def _space_sources_dir(space_id: str) -> Path:
    return _space_dir(space_id) / "sources"


def _empty_artifacts() -> dict[str, Any]:
    return {
        "summaries": {},
        "audios": [],
        "infographics": {},
        "quizzes": {},
        "flashcards": {},
        "exports": [],
    }


def _migrate_legacy_sources_once() -> None:
    """If legacy `data/sources/` has PDFs and no spaces exist yet, wrap them into a Space."""
    if not SOURCES_DIR.exists():
        return
    if any(p.is_dir() and (p / "space.json").exists() for p in SPACES_DIR.iterdir()):
        return
    legacy_dirs = [p for p in SOURCES_DIR.iterdir() if p.is_dir() and (p / "meta.json").exists()]
    if not legacy_dirs:
        return

    space = create_space(
        name="My Study Space",
        description="Migrated from your previous documents",
        accent=SPACE_ACCENTS[0],
    )
    space_id = space["id"]
    src_root = _space_sources_dir(space_id)
    src_root.mkdir(parents=True, exist_ok=True)

    migrated_sources: list[dict[str, Any]] = []
    migrated_chat: list[dict[str, Any]] = []
    migrated_artifacts = _empty_artifacts()

    for old_dir in legacy_dirs:
        try:
            old_meta = json.loads((old_dir / "meta.json").read_text(encoding="utf-8"))
            sid = _safe_id(old_meta["id"])
            dst = src_root / sid
            shutil.copytree(old_dir, dst, dirs_exist_ok=True)
            migrated_sources.append(
                {
                    "id": sid,
                    "filename": old_meta.get("filename", "document.pdf"),
                    "page_count": old_meta.get("page_count", 1),
                    "word_count": old_meta.get("word_count", 0),
                    "char_count": old_meta.get("char_count", 0),
                    "extraction_engine": old_meta.get("extraction_engine", "pymupdf-fallback"),
                    "detected_language": old_meta.get("detected_language", "en-IN"),
                    "created_at": old_meta.get("created_at", int(time.time())),
                    "enabled": True,
                }
            )
            if old_meta.get("chat_history") and not migrated_chat:
                migrated_chat = old_meta["chat_history"]
            old_art = old_meta.get("artifacts") or {}
            migrated_artifacts["summaries"].update(old_art.get("summaries") or {})
            migrated_artifacts["audios"].extend(old_art.get("audios") or [])
            migrated_artifacts["infographics"].update(old_art.get("infographics") or {})
            migrated_artifacts["quizzes"].update(old_art.get("quizzes") or {})
        except Exception:
            continue

    if migrated_sources:
        space["sources"] = migrated_sources
        space["chat_history"] = migrated_chat
        space["artifacts"] = migrated_artifacts
        space["updated_at"] = int(time.time())
        update_space(space_id, space)


# ---------------------------------------------------------------------------
# Space CRUD
# ---------------------------------------------------------------------------
def create_space(name: str, description: str = "", accent: str = "", owner_id: str = "guest") -> dict[str, Any]:
    space_id = f"spc_{uuid.uuid4().hex[:10]}"
    sdir = _space_dir(space_id)
    _space_sources_dir(space_id).mkdir(parents=True, exist_ok=True)

    existing_count = sum(1 for p in SPACES_DIR.iterdir() if p.is_dir() and (p / "space.json").exists())
    chosen_accent = accent or SPACE_ACCENTS[existing_count % len(SPACE_ACCENTS)]
    now = int(time.time())

    meta = {
        "id": space_id,
        "owner_id": owner_id or "guest",
        "name": name.strip()[:80] or "Untitled Space",
        "description": description.strip()[:200],
        "accent": chosen_accent,
        "default_language": "en-IN",
        "created_at": now,
        "updated_at": now,
        "sources": [],
        "chat_history": [],
        "artifacts": _empty_artifacts(),
    }
    _space_meta_path(space_id).write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return meta


def restore_space_from_remote(meta: dict[str, Any], owner_id: str) -> None:
    """Save a Space restored from Supabase DB into local disk cache under the verified owner_id."""
    sid = meta.get("id")
    if not sid:
        return
    meta = dict(meta)
    meta["owner_id"] = owner_id
    _space_sources_dir(sid).mkdir(parents=True, exist_ok=True)
    _space_meta_path(sid).write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")


def list_spaces(user_id: Optional[str] = None) -> list[dict[str, Any]]:
    _migrate_legacy_sources_once()
    items: list[dict[str, Any]] = []
    for p in SPACES_DIR.iterdir():
        mp = p / "space.json"
        if p.is_dir() and mp.exists():
            try:
                m = json.loads(mp.read_text(encoding="utf-8"))
                owner = m.get("owner_id") or "guest"
                # Strict per-user isolation when authenticated via Supabase Google OAuth
                if user_id:
                    if owner != user_id:
                        continue
                else:
                    if owner != "guest":
                        continue
                art = m.get("artifacts") or {}
                items.append(
                    {
                        "id": m["id"],
                        "owner_id": owner,
                        "name": m.get("name", "Untitled Space"),
                        "description": m.get("description", ""),
                        "accent": m.get("accent", SPACE_ACCENTS[0]),
                        "default_language": m.get("default_language", "en-IN"),
                        "source_count": len(m.get("sources") or []),
                        "message_count": len(m.get("chat_history") or []),
                        "artifact_count": (
                            len(art.get("summaries") or {})
                            + len(art.get("audios") or [])
                            + len(art.get("infographics") or {})
                            + len(art.get("quizzes") or {})
                            + len(art.get("exam_packs") or [])
                        ),
                        "created_at": m.get("created_at", 0),
                        "updated_at": m.get("updated_at", 0),
                    }
                )
            except Exception:
                continue
    items.sort(key=lambda x: x["updated_at"], reverse=True)
    return items


def get_space(space_id: str, user_id: Optional[str] = None) -> Optional[dict[str, Any]]:
    _migrate_legacy_sources_once()
    mp = _space_meta_path(space_id)
    if not mp.exists():
        return None
    meta = json.loads(mp.read_text(encoding="utf-8"))
    if user_id is not None:
        owner = meta.get("owner_id") or "guest"
        if owner != user_id:
            return None
    return meta


def update_space(space_id: str, meta: dict[str, Any]) -> None:
    meta["updated_at"] = int(time.time())
    _space_meta_path(space_id).write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")


def delete_space(space_id: str) -> bool:
    sdir = _space_dir(space_id)
    if not sdir.exists():
        return False
    shutil.rmtree(sdir)
    return True


# ---------------------------------------------------------------------------
# Sources inside a Space
# ---------------------------------------------------------------------------
def add_source_to_space(
    space_id: str,
    filename: str,
    pdf_bytes: bytes,
    extracted_text: str,
    page_count: int,
    extraction_engine: str,
    detected_language: str = "en-IN",
    file_extension: str = ".pdf",
) -> dict[str, Any]:
    extension = file_extension.lower()
    if extension not in {".pdf", ".docx", ".txt"}:
        raise ValueError("Unsupported source file type.")
    meta = get_space(space_id)
    if not meta:
        raise FileNotFoundError("Space not found")

    source_id = f"src_{uuid.uuid4().hex[:10]}"
    src_dir = _space_sources_dir(space_id) / source_id
    src_dir.mkdir(parents=True, exist_ok=True)
    (src_dir / f"original{extension}").write_bytes(pdf_bytes)
    (src_dir / "content.txt").write_text(extracted_text, encoding="utf-8")

    entry = {
        "id": source_id,
        "filename": filename,
        "file_type": extension[1:],
        "page_count": page_count,
        "word_count": len(extracted_text.split()),
        "char_count": len(extracted_text),
        "extraction_engine": extraction_engine,
        "detected_language": detected_language,
        "created_at": int(time.time()),
        "enabled": True,
    }
    meta.setdefault("sources", []).insert(0, entry)
    update_space(space_id, meta)
    return entry


def get_space_source_text(space_id: str, source_id: str) -> str:
    txt_path = _space_sources_dir(space_id) / _safe_id(source_id) / "content.txt"
    if not txt_path.exists():
        return ""
    return txt_path.read_text(encoding="utf-8")


def get_space_source_pdf_path(space_id: str, source_id: str) -> Optional[Path]:
    pdf_path = (_space_sources_dir(space_id) / _safe_id(source_id) / "original.pdf").resolve()
    if pdf_path.exists() and str(pdf_path).startswith(str(_space_dir(space_id).resolve())):
        return pdf_path
    return None


def delete_source_from_space(space_id: str, source_id: str) -> bool:
    meta = get_space(space_id)
    if not meta:
        return False
    before = len(meta.get("sources") or [])
    meta["sources"] = [s for s in (meta.get("sources") or []) if s["id"] != source_id]
    if len(meta["sources"]) == before:
        return False
    src_dir = _space_sources_dir(space_id) / _safe_id(source_id)
    if src_dir.exists():
        shutil.rmtree(src_dir)
    update_space(space_id, meta)
    return True


def toggle_source_in_space(space_id: str, source_id: str, enabled: bool) -> Optional[dict[str, Any]]:
    meta = get_space(space_id)
    if not meta:
        return None
    for s in meta.get("sources") or []:
        if s["id"] == source_id:
            s["enabled"] = bool(enabled)
            update_space(space_id, meta)
            return s
    return None


def _space_audio_dir(space_id: str) -> Path:
    d = _space_dir(space_id) / "audio"
    d.mkdir(parents=True, exist_ok=True)
    return d


def save_space_audio(space_id: str, audio_bytes: bytes, ext: str = "wav") -> str:
    audio_id = f"aud_{uuid.uuid4().hex[:10]}.{ext}"
    (_space_audio_dir(space_id) / audio_id).write_bytes(audio_bytes)
    return audio_id


def get_space_audio_path(space_id: str, audio_id: str) -> Optional[Path]:
    clean = Path(audio_id).name
    target = (_space_audio_dir(space_id) / clean).resolve()
    if target.exists() and str(target).startswith(str(_space_dir(space_id).resolve())):
        return target
    # Legacy fallback for episodes created before per-space audio folders
    return get_audio_path(clean)


def delete_space_audio(space_id: str, record_id: str) -> bool:
    meta = get_space(space_id)
    if not meta:
        return False
    audios = (meta.get("artifacts") or {}).get("audios") or []
    target_rec = next((a for a in audios if a.get("id") == record_id), None)
    if not target_rec:
        return False
    meta["artifacts"]["audios"] = [a for a in audios if a.get("id") != record_id]
    audio_file = target_rec.get("audio_file")
    if audio_file:
        p = _space_audio_dir(space_id) / Path(audio_file).name
        if p.exists():
            p.unlink()
    update_space(space_id, meta)
    return True


def _space_exports_dir(space_id: str) -> Path:
    d = _space_dir(space_id) / "exports"
    d.mkdir(parents=True, exist_ok=True)
    return d


def save_space_export(space_id: str, filename: str, content_bytes: bytes) -> str:
    ext = Path(filename).suffix.lower() or ".bin"
    clean_stem = re.sub(r"[^a-zA-Z0-9_-]", "-", Path(filename).stem)[:48].strip("-") or "bodhi-export"
    stored_name = f"{clean_stem}_{uuid.uuid4().hex[:6]}{ext}"
    (_space_exports_dir(space_id) / stored_name).write_bytes(content_bytes)
    return stored_name


def get_space_export_path(space_id: str, filename: str) -> Optional[Path]:
    clean = Path(filename).name
    target = (_space_exports_dir(space_id) / clean).resolve()
    if target.exists() and str(target).startswith(str(_space_dir(space_id).resolve())):
        return target
    return None


def delete_space_export(space_id: str, record_id: str) -> bool:
    meta = get_space(space_id)
    if not meta:
        return False
    exports = (meta.get("artifacts") or {}).get("exports") or []
    target_rec = next((e for e in exports if e.get("id") == record_id), None)
    if not target_rec:
        return False
    meta["artifacts"]["exports"] = [e for e in exports if e.get("id") != record_id]
    fname = target_rec.get("stored_name")
    if fname:
        p = _space_exports_dir(space_id) / Path(fname).name
        if p.exists():
            p.unlink()
    update_space(space_id, meta)
    return True


def save_audio_file(audio_bytes: bytes, ext: str = "wav") -> str:
    audio_id = f"aud_{uuid.uuid4().hex[:10]}.{ext}"
    (AUDIO_DIR / audio_id).write_bytes(audio_bytes)
    return audio_id


def get_audio_path(audio_id: str) -> Optional[Path]:
    clean = Path(audio_id).name
    target = (AUDIO_DIR / clean).resolve()
    if target.exists() and str(target).startswith(str(AUDIO_DIR.resolve())):
        return target
    return None
