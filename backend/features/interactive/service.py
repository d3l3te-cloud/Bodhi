"""Service layer for Bodhi Tutor (2-stage Storyboard + Parallel Animation Architect, pacing, quiz & lazy PDF notes)."""
from __future__ import annotations

import base64
import heapq
import json
import logging
import math
import re
import time
import uuid
from pathlib import Path
from typing import Any, Optional

try:
    import sympy as sp
except ImportError:
    sp = None

logger = logging.getLogger("bodhi.tutor")

from backend.core.config import DATA_DIR, LANGUAGES
from backend.core.sarvam_client import (
    chat_105b,
    clean_for_speech,
    extract_json_object,
    synthesize_script,
    transcribe_audio,
)
from backend.features.interactive.schemas import (
    StoryboardBeat,
    TutorBeat,
    TutorLesson,
    VisualOp,
    WidgetScript,
)
from backend.features.interactive.skills import (
    ANIMATION_ARCHITECT_PROMPT,
    ANIMATION_CRITIC_PROMPT,
    STORYBOARD_SKILL_PROMPT,
    STORYBOARD_VERIFIER_PROMPT,
    TUTOR_SKILL_PROMPT,
    WIDGET_DIRECTOR_PROMPT,
    WIDGET_VERIFIER_PROMPT,
    detect_tutor_intent,
)
from backend.features.spaces.exporters import build_html_document, build_pdf_document
from backend.features.spaces.service import _resolve_target_language

TUTOR_DIR = DATA_DIR / "tutor_sessions"
TUTOR_DIR.mkdir(parents=True, exist_ok=True)

_ANIM_TIME_SEC = {"none": 0.0, "low": 2.1, "medium": 3.5, "high": 4.9}
_VALID_MODES = {"animate", "hold", "recap"}
_VALID_ACTIONS = {"fresh", "extend", "hold"}
_VALID_COMPLEXITY = {"none", "low", "medium", "high"}


def _safe_id(value: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9_-]", "", value or "")
    return clean[:48] or f"tut_{uuid.uuid4().hex[:8]}"


def _session_dir(session_id: str) -> Path:
    d = TUTOR_DIR / _safe_id(session_id)
    d.mkdir(parents=True, exist_ok=True)
    return d


def _session_path(session_id: str) -> Path:
    return _session_dir(session_id) / "session.json"


def _lang_name(code: str) -> str:
    return LANGUAGES.get(code, LANGUAGES["en-IN"])["name"]


def load_session(session_id: str) -> dict[str, Any]:
    p = _session_path(session_id)
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {
        "id": _safe_id(session_id),
        "title": "New Tutor Session",
        "language": "en-IN",
        "created_at": int(time.time()),
        "updated_at": int(time.time()),
        "taught_topics": [],
        "notes_chunks": [],
        "transcript": [],
        "quizzes": [],
        "compiled_notes": None,
    }


def session_exists(session_id: str) -> bool:
    safe_id = _safe_id(session_id)
    return (TUTOR_DIR / safe_id / "session.json").is_file()


def create_session(session_id: str, owner_id: Optional[str]) -> dict[str, Any]:
    session = load_session(session_id)
    session["owner_id"] = owner_id or "guest"
    path = _session_path(session_id)
    try:
        with path.open("x", encoding="utf-8") as output:
            json.dump(session, output, ensure_ascii=False, indent=2)
    except FileExistsError:
        return load_session(session_id)
    return session


def save_session(session: dict[str, Any]) -> None:
    session["updated_at"] = int(time.time())
    _session_path(session["id"]).write_text(
        json.dumps(session, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def _detect_script_lang(text: str) -> str:
    if re.search(r"[\u0900-\u097F]", text):
        return "hi-IN"
    if re.search(r"[\u0980-\u09FF]", text):
        return "bn-IN"
    if re.search(r"[\u0B80-\u0BFF]", text):
        return "ta-IN"
    if re.search(r"[\u0C00-\u0C7F]", text):
        return "te-IN"
    if re.search(r"[\u0A80-\u0AFF]", text):
        return "gu-IN"
    if re.search(r"[\u0C80-\u0CFF]", text):
        return "kn-IN"
    if re.search(r"[\u0D00-\u0D7F]", text):
        return "ml-IN"
    if re.search(r"[\u0A00-\u0A7F]", text):
        return "pa-IN"
    if re.search(r"[\u0B00-\u0B7F]", text):
        return "od-IN"
    return "en-IN"


def _estimate_voice_sec(narration: str, language: str = "en-IN") -> float:
    words = len(re.findall(r"\S+", narration or ""))
    wps = 2.55 if language == "en-IN" else 2.2
    return round(max(2.6, words / wps), 1)


def _estimate_next_anim_sec(visual_mode: str, complexity: str) -> float:
    if visual_mode == "hold" or complexity == "none":
        return 0.0
    return _ANIM_TIME_SEC.get(complexity, 3.2)


# ---------------------------------------------------------------------------
# Server-side Geometry Sanitizer & Anti-Overlap Normalizer
# ---------------------------------------------------------------------------
def _sanitize_beat_ops(raw_ops: list[Any], scene_action: str = "extend") -> list[VisualOp]:
    """Validate ops and fix common LLM collisions (duplicate array ids, bar-on-array overlap, bounds)."""
    ops: list[VisualOp] = []
    for raw in (raw_ops or [])[:20]:
        if not isinstance(raw, dict):
            continue
        try:
            op = VisualOp.model_validate(raw)
        except Exception:
            continue
        # Ensure consistent IDs so repeated ops upsert instead of double-drawing!
        if op.action == "array":
            op.id = op.id or "arr"
            op.x = max(140.0, min(860.0, float(op.x if op.x is not None else 500.0)))
            op.y = max(155.0, min(372.0, float(op.y if op.y is not None else 258.0)))
            if op.values and len(op.values) > 12:
                op.values = op.values[:12]
        elif op.action == "node":
            op.id = op.id or f"n_{len(ops)}"
            op.x = max(92.0, min(908.0, float(op.x if op.x is not None else 500.0)))
            op.y = max(140.0, min(390.0, float(op.y if op.y is not None else 258.0)))
        elif op.action == "bar":
            op.id = op.id or f"bar_{len(ops)}"
            op.w = max(180.0, min(420.0, float(op.w if op.w is not None else 360.0)))
            op.x = max(110.0, min(900.0 - op.w, float(op.x if op.x is not None else 320.0)))
            op.y = max(142.0, min(442.0, float(op.y if op.y is not None else 225.0)))
        elif op.action in ("badge", "formula"):
            op.id = op.id or f"{op.action}_{len(ops)}"
            op.x = max(120.0, min(880.0, float(op.x if op.x is not None else 500.0)))
            op.y = max(126.0, min(474.0, float(op.y if op.y is not None else 452.0)))
            # Keep clear of mini-orb zone in top-right
            if op.x > 800 and op.y < 115:
                op.y = 132.0
        elif op.action == "code":
            op.id = op.id or "cd"
            op.w = max(240.0, min(480.0, float(op.w if op.w is not None else 400.0)))
            op.x = max(op.w / 2 + 40, min(960 - op.w / 2, float(op.x if op.x is not None else 500.0)))
            op.y = max(165.0, min(365.0, float(op.y if op.y is not None else 255.0)))
            if op.lines and len(op.lines) > 7:
                op.lines = op.lines[:7]
        elif op.action == "pointer":
            op.id = op.id or "ptr"
        ops.append(op)

    # Strip accidental "clear" when extending a scene
    if scene_action == "extend":
        ops = [o for o in ops if o.action != "clear"]

    # Collect array Y-bands so floating bars/badges/formulas/stray-nodes never sit on top of cells
    array_bands = [(o.y - 72.0, o.y + 66.0) for o in ops if o.action == "array" and o.y is not None]
    if array_bands:
        # Remove accidental `node` boxes placed directly over an `array` (e.g. stray nL/nM/nR nodes!)
        ops = [
            o for o in ops
            if not (o.action == "node" and o.y is not None and any(lo <= o.y <= hi for lo, hi in array_bands))
        ]
    bar_ys: list[float] = []
    for o in ops:
        if o.action == "bar" and o.y is not None:
            for lo, hi in array_bands:
                if lo <= o.y <= hi:
                    o.y = min(444.0, hi + 28.0) if hi + 28.0 <= 444.0 else max(136.0, lo - 34.0)
            for prev_y in bar_ys:
                if abs(o.y - prev_y) < 58.0:
                    o.y = min(444.0, prev_y + 66.0)
            bar_ys.append(o.y)
        elif o.action in ("badge", "formula") and o.y is not None:
            for lo, hi in array_bands:
                if lo <= o.y <= hi:
                    # Prefer clean lower readout band
                    o.y = 452.0 if hi < 425 else max(130.0, lo - 24.0)

    # Deduplicate exact-same array `at` timestamps (keep the last one at that slot)
    ops.sort(key=lambda x: x.at)
    deduped: list[VisualOp] = []
    for o in ops:
        if (
            o.action in ("array", "badge", "formula", "bar")
            and deduped
            and deduped[-1].action == o.action
            and deduped[-1].id == o.id
            and abs(deduped[-1].at - o.at) < 0.08
        ):
            deduped[-1] = o
        else:
            deduped.append(o)

    # Keep nodes cleanly separated AND auto-spread cramped graph clusters across the full wide stage!
    node_ops = [o for o in deduped if o.action == "node" and o.x is not None and o.y is not None]
    if len(node_ops) >= 3:
        xs = [o.x for o in node_ops]
        ys = [o.y for o in node_ops]
        span_x = max(xs) - min(xs)
        span_y = max(ys) - min(ys)
        cx = (max(xs) + min(xs)) / 2.0
        cy = (max(ys) + min(ys)) / 2.0
        # Spread narrow clusters boldly so nodes fill x: 160..840, y: 175..365!
        scale_x = min(2.2, 640.0 / span_x) if 1.0 < span_x < 500.0 else 1.0
        scale_y = min(1.85, 175.0 / span_y) if 25.0 < span_y < 140.0 else 1.0
        if scale_x > 1.08 or scale_y > 1.08:
            for o in node_ops:
                o.x = max(125.0, min(875.0, 500.0 + (o.x - cx) * scale_x))
                o.y = max(168.0, min(368.0, 268.0 + (o.y - cy) * scale_y))
                if not o.w:
                    o.w = 108.0
                if not o.h:
                    o.h = 66.0

    placed_nodes: list[tuple[float, float]] = []
    for o in deduped:
        if o.action == "node" and o.x is not None and o.y is not None:
            for px, py in placed_nodes:
                if abs(o.x - px) < 120 and abs(o.y - py) < 76:
                    o.x = min(885.0, o.x + 155.0)
            placed_nodes.append((o.x, o.y))

    return deduped


def _align_ops_to_narration(narration: str, sync_map: list[Any], ops: list[VisualOp]) -> list[VisualOp]:
    """Align op `at` fractions strictly to real phrase positions inside the spoken narration!"""
    text = (narration or "").strip()
    low = text.lower()
    if not text or not ops:
        return ops

    def _find_ratio(phrase: str) -> Optional[float]:
        p = (phrase or "").strip().lower()
        if not p:
            return None
        idx = low.find(p)
        if idx != -1:
            return max(0.03, min(0.88, idx / max(1, len(low))))
        # Token overlap fallback for slight paraphrases
        toks = [t for t in re.findall(r"[a-z0-9]+", p) if len(t) > 1 or t.isupper()]
        if not toks:
            return None
        for win_tok in toks:
            m = re.search(rf"\b{re.escape(win_tok)}\b", low)
            if m:
                return max(0.03, min(0.88, m.start() / max(1, len(low))))
        return None

    for op in ops:
        if op.action in ("clear", "clear_overlays", "title", "subtitle"):
            continue
        if op.phrase:
            r = _find_ratio(op.phrase)
            if r is not None:
                # Slight 0.02 anticipation lead so the eye lands right as TTS hits the phrase!
                op.at = round(max(0.03, r - 0.02), 3)

    ops.sort(key=lambda x: x.at)
    # Keep sequential same-edge ops (e.g. traverse_edge -> highlight_edge) spaced so motion visibly plays!
    prev_edge_key: Optional[tuple[str, str]] = None
    prev_at = -1.0
    for op in ops:
        if op.action in ("traverse_edge", "highlight_edge") and op.from_id and op.to_id:
            ek = (op.from_id, op.to_id)
            if ek == prev_edge_key and op.at <= prev_at + 0.04:
                op.at = round(min(0.92, prev_at + 0.14), 3)
            prev_edge_key = ek
            prev_at = op.at
    return ops


def _validate_lesson(raw: dict[str, Any], topic: str, language: str) -> TutorLesson:
    beats: list[TutorBeat] = []
    for idx, b in enumerate((raw.get("beats") or [])[:6]):
        narration = clean_for_speech(str(b.get("narration") or ""), keep_v4_tags=False)
        if not narration:
            continue
        ops = _sanitize_beat_ops(b.get("ops") or [], scene_action="fresh" if idx == 0 else "extend")
        beats.append(
            TutorBeat(
                id=str(b.get("id") or f"b{idx + 1}"),
                narration=narration,
                caption=str(b.get("caption") or narration).strip(),
                ops=ops,
            )
        )
    if not beats:
        raise ValueError("No valid lesson beats generated")

    return TutorLesson(
        topic=str(raw.get("topic") or topic).strip(),
        language=language,
        accent=str(raw.get("accent") or "#f6b25e"),
        beats=beats,
        check_in=clean_for_speech(
            str(raw.get("check_in") or "Did that click? Ask anything, continue, or say quiz me."),
            keep_v4_tags=False,
        ),
        notes_md=str(raw.get("notes_md") or "").strip(),
    )


def _validate_storyboard(raw: dict[str, Any], topic: str, language: str) -> tuple[str, str, list[StoryboardBeat], str, str]:
    raw_beats = (raw.get("beats") or [])[:7]
    temp: list[dict[str, Any]] = []
    for idx, b in enumerate(raw_beats):
        narration = clean_for_speech(str(b.get("narration") or ""), keep_v4_tags=False)
        if not narration:
            continue
        vm = str(b.get("visual_mode") or "animate").lower()
        if vm not in _VALID_MODES:
            vm = "animate"
        sa = str(b.get("scene_action") or ("fresh" if idx == 0 else ("hold" if vm == "hold" else "extend"))).lower()
        if sa not in _VALID_ACTIONS:
            sa = "hold" if vm == "hold" else ("fresh" if idx == 0 else "extend")
        cx = str(b.get("complexity") or ("none" if vm == "hold" else "medium")).lower()
        if cx not in _VALID_COMPLEXITY:
            cx = "none" if vm == "hold" else "medium"
        if vm == "hold":
            sa = "hold"
            cx = "none"
        brief = "" if vm == "hold" else str(b.get("visual_brief") or "").strip()
        if vm != "hold" and not brief:
            brief = str(b.get("caption") or narration)[:180]
        temp.append({
            "id": str(b.get("id") or f"b{idx + 1}"),
            "narration": narration,
            "caption": str(b.get("caption") or narration).strip(),
            "visual_mode": vm,
            "scene_action": sa,
            "complexity": cx,
            "visual_brief": brief,
        })
    if not temp:
        raise ValueError("No valid storyboard beats generated")

    # Force Beat 1 to actually show something visual
    if temp[0]["visual_mode"] == "hold":
        temp[0]["visual_mode"] = "animate"
        temp[0]["scene_action"] = "fresh"
        temp[0]["complexity"] = "low"
        temp[0]["visual_brief"] = temp[0]["visual_brief"] or f"Crisp title card and starter visual for {topic}."
    else:
        temp[0]["scene_action"] = "fresh"

    beats: list[StoryboardBeat] = []
    for i, item in enumerate(temp):
        nxt_mode = temp[i + 1]["visual_mode"] if i + 1 < len(temp) else "hold"
        nxt_cx = temp[i + 1]["complexity"] if i + 1 < len(temp) else "none"
        est_voice = _estimate_voice_sec(item["narration"], language)
        est_next = _estimate_next_anim_sec(nxt_mode, nxt_cx)
        beats.append(
            StoryboardBeat(
                **item,
                next_anim_complexity=nxt_cx if nxt_mode != "hold" else "none",
                est_voice_sec=est_voice,
                est_next_anim_sec=est_next,
                buys_time=est_voice >= est_next,
            )
        )

    title = str(raw.get("topic") or topic).strip()
    accent = str(raw.get("accent") or "#f6b25e").strip()
    check_in = clean_for_speech(
        str(raw.get("check_in") or "Did that click? Ask anything, continue, or take a timed quiz."),
        keep_v4_tags=False,
    )
    notes_md = str(raw.get("notes_md") or "").strip()
    return title, accent, beats, check_in, notes_md


# ---------------------------------------------------------------------------
# Stage 1: Fast Storyboard Planner (selects important moments + look-ahead pacing)
# ---------------------------------------------------------------------------
async def plan_lesson(
    session_id: str,
    topic: str,
    language: str = "auto",
    is_followup: bool = False,
) -> dict[str, Any]:
    session = load_session(session_id)
    detected = _detect_script_lang(topic)
    eff_lang = _resolve_target_language(
        topic,
        language,
        detected if language == "auto" else session.get("language", "en-IN"),
    )
    lang_label = _lang_name(eff_lang)

    recent_context = ""
    if is_followup and session.get("transcript"):
        tail = session["transcript"][-5:]
        recent_context = "Previously taught in this session:\n" + "\n".join(
            f"- {t.get('role')}: {t.get('text', '')[:240]}" for t in tail
        )

    user_prompt = (
        f"{'Learner follow-up question' if is_followup else 'Plan a short visual lesson'}: \"{topic}\"\n"
        f"Language: {lang_label} ({eff_lang}) — write ALL topic, narration, caption, check_in & notes in {lang_label} native script.\n"
        f"{recent_context}\n"
        f"Create 4 to 6 crisp beats. Only 2–4 beats should be `animate`/`recap`; use `hold` for intuition/bridge lines. "
        f"Remember LOOK-AHEAD PACING: lengthen any beat's narration BEFORE a `high`/`medium` beat to buy time for its animation! Raw JSON only."
    )

    raw_str = await chat_105b(
        [
            {"role": "system", "content": STORYBOARD_SKILL_PROMPT},
            {"role": "user", "content": user_prompt},
        ],
        temperature=0.35,
        max_tokens=3600,
        reasoning_effort="none",
    )

    try:
        parsed = _extract_json_resilient(raw_str)
        title, accent, beats, check_in, notes_md = _validate_storyboard(parsed, topic, eff_lang)
    except Exception:
        raw_str = await chat_105b(
            [
                {"role": "system", "content": STORYBOARD_SKILL_PROMPT + "\nCRITICAL: Output ONLY valid minified JSON with NO markdown fences. Escape all backslashes inside JSON strings as \\\\."},
                {"role": "user", "content": f"Topic: {topic}. Language: {lang_label} ({eff_lang}). 4 beats."},
            ],
            temperature=0.2,
            max_tokens=3000,
            reasoning_effort="none",
        )
        parsed = _extract_json_resilient(raw_str)
        title, accent, beats, check_in, notes_md = _validate_storyboard(parsed, topic, eff_lang)

    # STAGE 1.5: Independent Fact-Checker & Cross-Beat Consistency Pass!
    fact_sheet, plan_issues, beats = await _verify_storyboard_facts(title, eff_lang, beats)

    # Silently cache transcript + notes chunk + verified fact_sheet for lazy notes & Beat 2+ checks!
    if session["title"] == "New Tutor Session" or not session.get("taught_topics"):
        session["title"] = title[:70]
    session["language"] = eff_lang
    session["last_fact_sheet"] = fact_sheet
    if title not in session["taught_topics"]:
        session["taught_topics"].append(title)
    session["transcript"].append({"role": "user", "text": topic, "ts": int(time.time())})
    for b in beats:
        session["transcript"].append({"role": "tutor", "text": b.narration, "caption": b.caption, "ts": int(time.time())})
    if notes_md:
        session["notes_chunks"].append({"topic": title, "md": notes_md})
    session["compiled_notes"] = None
    save_session(session)

    return {
        "session_id": session["id"],
        "topic": title,
        "language": eff_lang,
        "accent": accent,
        "check_in": check_in,
        "fact_sheet": fact_sheet,
        "verification_issues": plan_issues,
        "beats": [b.model_dump() for b in beats],
        "has_notes": bool(session.get("notes_chunks") or session.get("transcript")),
        "taught_count": len(session["taught_topics"]),
    }


# ---------------------------------------------------------------------------
# Stage 2: Dedicated Animation Architect (runs in background parallel to voice!)
# ---------------------------------------------------------------------------
def _extract_json_resilient(raw_str: str) -> Any:
    """Extract JSON robustly even with unescaped LaTeX backslashes, trailing commas, or `]},\"color\":` glitches."""
    try:
        return extract_json_object(raw_str)
    except Exception:
        repaired = re.sub(r'\]\s*\}\s*,\s*"([a-zA-Z_]+)"\s*:', r'],"\1":', raw_str)
        repaired = re.sub(r",\s*([}\]])", r"\1", repaired)
        repaired = re.sub(r'\\(?!["\\/bfnrt]|u[0-9a-fA-F]{4})', r"\\\\", repaired)
        return extract_json_object(repaired)


def _solve_visual_math(topic: str, visual_brief: str = "", fact_sheet: str = "") -> str:
    """Run recognized physics/math facts through SymPy before the widget director sees them."""
    if sp is None:
        return "Solver unavailable; use only the verified fact sheet."

    text = " ".join([topic, visual_brief, fact_sheet]).lower()
    results: list[str] = []
    try:
        if "derivative" in text or "slope" in text:
            x = sp.Symbol("x")
            results.append(f"d(x^2)/dx = {sp.diff(x**2, x)}")

        if "free fall" in text or "gravity" in text or "velocity" in text:
            u, g, t, v = sp.symbols("u g t v")
            results.append(f"v = {sp.solve(v - u - g*t, v)[0]}")

        if "momentum" in text:
            p, m, v = sp.symbols("p m v")
            results.append(f"p = {sp.solve(p - m*v, p)[0]}")

        formula = re.search(r"\b([a-z]\s*=[^.;,\n]{2,80})", text)
        if formula:
            left, right = formula.group(1).split("=", 1)
            expr = sp.sympify(right.strip(), locals={"x": sp.Symbol("x")})
            results.append(f"{left.strip()} = {sp.simplify(expr)}")
    except (sp.SympifyError, TypeError, ValueError, IndexError):
        return "No numeric solve required; use only the verified fact sheet."

    return "; ".join(results) if results else "No numeric solve required; use only the verified fact sheet."


_WIDGET_STATE_KEYS = {
    "matrix": {"values", "highlight", "found", "dim", "pointers", "caption"},
    "graph": {"nodes", "edges", "highlight", "active_edge", "caption"},
    "tree": {"nodes", "edges", "highlight", "caption"},
    "physics": {"box", "time", "gravity", "caption"},
    "molecule": {"atoms", "bonds", "highlight", "caption"},
}


def _safe_list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _sanitize_widget_state(widget: str, state: dict[str, Any]) -> dict[str, Any]:
    """Keep only the reusable widget's supported state fields."""
    allowed = _WIDGET_STATE_KEYS.get(widget, set())
    clean = {key: value for key, value in (state or {}).items() if key in allowed}

    if widget == "matrix":
        clean["values"] = [
            value for value in _safe_list(clean.get("values"))[:12]
            if isinstance(value, (str, int, float, bool))
        ]
        for key in ("highlight", "found", "dim"):
            clean[key] = [
                value for value in _safe_list(clean.get(key))[:12]
                if isinstance(value, (int, str))
            ]
        clean["pointers"] = [
            {
                key: pointer[key]
                for key in ("label", "index", "color")
                if key in pointer
            }
            for pointer in _safe_list(clean.get("pointers"))[:6]
            if isinstance(pointer, dict)
        ]
    elif widget in ("graph", "tree"):
        clean["nodes"] = [
            {
                key: node[key]
                for key in ("id", "label", "sublabel")
                if key in node
            }
            for node in _safe_list(clean.get("nodes"))[:12]
            if isinstance(node, dict)
        ]
        clean["edges"] = [
            {
                key: edge[key]
                for key in ("from", "to", "label")
                if key in edge
            }
            for edge in _safe_list(clean.get("edges"))[:18]
            if isinstance(edge, dict)
        ]
        clean["highlight"] = [
            value for value in _safe_list(clean.get("highlight"))[:12]
            if isinstance(value, (int, str))
        ]
        active_edge = clean.get("active_edge")
        if isinstance(active_edge, dict):
            clean["active_edge"] = {
                key: active_edge[key]
                for key in ("from", "to")
                if key in active_edge
            }
    elif widget == "physics":
        box = clean.get("box", {})
        if isinstance(box, dict):
            clean_box = {
                key: box[key]
                for key in ("label", "position", "velocity", "acceleration", "force")
                if key in box
            }
            for vector_key in ("position", "velocity", "acceleration", "force"):
                vector = clean_box.get(vector_key)
                if isinstance(vector, dict):
                    clean_box[vector_key] = {
                        key: vector[key]
                        for key in ("x", "y")
                        if key in vector
                    }
            clean["box"] = clean_box
        else:
            clean["box"] = {}
    elif widget == "molecule":
        clean["atoms"] = [
            {
                key: atom[key]
                for key in ("id", "label", "color")
                if key in atom
            }
            for atom in _safe_list(clean.get("atoms"))[:12]
            if isinstance(atom, dict)
        ]
        clean["bonds"] = [
            {
                key: bond[key]
                for key in ("from", "to", "label")
                if key in bond
            }
            for bond in _safe_list(clean.get("bonds"))[:18]
            if isinstance(bond, dict)
        ]
        clean["highlight"] = [
            value for value in _safe_list(clean.get("highlight"))[:12]
            if isinstance(value, (int, str))
        ]

    return clean


def _word_proportional_at(narrations: list[str]) -> list[float]:
    """Map each step to the word boundary where its spoken line begins."""
    counts = [len(re.findall(r"\S+", text or "")) for text in narrations]
    total = sum(counts)
    if total <= 0:
        return [0.0] * len(narrations)
    cumulative = 0
    positions: list[float] = []
    for count in counts:
        positions.append(round(cumulative / total, 3))
        cumulative += count
    return positions


def _unsupported_numbers(text: str, source_text: str) -> list[str]:
    """Reject numbers that do not appear in the verified source."""
    source_numbers = set(re.findall(r"(?<![\w])[-+]?\d+(?:\.\d+)?(?![\w])", source_text))
    script_numbers = re.findall(r"(?<![\w])[-+]?\d+(?:\.\d+)?(?![\w])", text)
    return sorted({
        number
        for number in script_numbers
        if number not in source_numbers and number not in {"0", "1", "0.0", "1.0"}
    })


def _validate_widget_script(
    raw: dict[str, Any],
    topic: str,
    source_text: str = "",
    solver_facts: str = "",
) -> WidgetScript:
    script = WidgetScript.model_validate(raw)
    cleaned_steps = []
    source = " ".join([source_text, solver_facts, topic])
    for idx, step in enumerate(script.steps):
        narration = clean_for_speech(step.narration, keep_v4_tags=False)
        if not narration:
            continue
        if len(re.findall(r"\S+", narration)) > 32:
            raise ValueError("Widget narration step is too long")
        unsupported = _unsupported_numbers(narration, source)
        if unsupported:
            raise ValueError(f"Unsupported number(s) in narration: {', '.join(unsupported)}")
        state = _sanitize_widget_state(script.widget, step.state)
        state_text = json.dumps(state, ensure_ascii=False)
        unsupported = _unsupported_numbers(state_text, source)
        if unsupported:
            raise ValueError(f"Unsupported number(s) in widget state: {', '.join(unsupported)}")
        cleaned_steps.append(
            {
                "id": step.id or f"s{idx + 1}",
                "narration": narration,
                "at": 0.0,
                "state": state,
            }
        )
    if len(cleaned_steps) < 2:
        raise ValueError("Widget director returned fewer than two valid steps")
    narrations = [item["narration"] for item in cleaned_steps]
    positions = _word_proportional_at(narrations)
    for item, at in zip(cleaned_steps, positions):
        item["at"] = at
    return WidgetScript(
        widget=script.widget,
        title=script.title.strip() or topic,
        steps=cleaned_steps,
    )


def _generic_widget_script(topic: str) -> WidgetScript:
    return WidgetScript.model_validate(
        {
            "widget": "graph",
            "title": topic,
            "steps": [
                {
                    "id": "s1",
                    "at": 0.0,
                    "narration": "Let us focus on the main idea.",
                    "state": {
                        "nodes": [{"id": "main", "label": topic}],
                        "edges": [],
                        "caption": "Main idea",
                    },
                },
                {
                    "id": "s2",
                    "at": 1.0,
                    "narration": "Keep this central point in mind.",
                    "state": {
                        "nodes": [{"id": "main", "label": topic}],
                        "edges": [],
                        "highlight": ["main"],
                        "caption": "Core takeaway",
                    },
                },
            ],
        }
    )


async def _verify_widget_script(
    script: WidgetScript,
    topic: str,
    source_text: str,
    solver_facts: str,
) -> WidgetScript:
    """A second model pass checks facts, relevance, and screen-to-spoken alignment."""
    raw_str = await chat_105b(
        [
            {"role": "system", "content": WIDGET_VERIFIER_PROMPT},
            {
                "role": "user",
                "content": (
                    f"Topic: {topic}\n"
                    f"Verified source of truth: {source_text}\n"
                    f"Deterministic solver facts: {solver_facts}\n"
                    f"Draft widget script: {json.dumps(script.model_dump(), ensure_ascii=False)}\n"
                    "Verify it. Return the exact corrected script if safe; otherwise return ok:false."
                ),
            },
        ],
        temperature=0.0,
        max_tokens=1800,
        reasoning_effort="none",
    )
    parsed = _extract_json_resilient(raw_str)
    if not isinstance(parsed, dict) or not parsed.get("ok", False):
        issues = parsed.get("issues", []) if isinstance(parsed, dict) else []
        raise ValueError(f"Widget verifier rejected draft: {issues}")
    corrected = parsed.get("script")
    if not isinstance(corrected, dict):
        raise ValueError("Widget verifier returned no corrected script")
    return _validate_widget_script(
        corrected,
        topic,
        source_text=source_text,
        solver_facts=solver_facts,
    )


def _parse_ops_and_sync(raw_str: str) -> tuple[list[Any], list[Any]]:
    parsed = _extract_json_resilient(raw_str)
    if isinstance(parsed, dict):
        return (parsed.get("ops") or []), (parsed.get("sync_map") or [])
    if isinstance(parsed, list):
        return parsed, []
    return [], []


def _parse_num(raw: Any) -> Optional[float]:
    if raw is None:
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", str(raw))
    if not m:
        return None
    val = float(m.group(0))
    return int(val) if val.is_integer() else val


def _compute_math_audit(topic: str, previous_ops: list[dict[str, Any]], ops: list[VisualOp]) -> str:
    """Deterministic Python math check for weighted graphs (Dijkstra!) & sorted arrays (Binary Search!)."""
    notes: list[str] = []
    combined: list[dict[str, Any]] = list(previous_ops or []) + [o.to_dict() for o in ops]

    # 1. Weighted graph / shortest-path check via real Python heapq Dijkstra!
    edges: dict[str, list[tuple[str, float]]] = {}
    node_dist_claimed: dict[str, float] = {}
    sources: list[str] = []
    for o in combined:
        act = o.get("action")
        if act == "connect" and o.get("from") and o.get("to"):
            w = _parse_num(o.get("label"))
            if w is not None and w >= 0:
                u, v = str(o["from"]), str(o["to"])
                edges.setdefault(u, [])
                # Replace duplicate edge weight
                edges[u] = [(dst, wt) for (dst, wt) in edges[u] if dst != v] + [(v, w)]
        elif act == "node" and o.get("id"):
            d = _parse_num(o.get("sublabel"))
            if d is not None:
                nid = str(o["id"])
                node_dist_claimed[nid] = d
                if d == 0 and nid not in sources:
                    sources.append(nid)
        elif act == "update_label" and o.get("target"):
            d = _parse_num(o.get("sublabel"))
            if d is not None:
                node_dist_claimed[str(o["target"])] = d

    if edges and sources:
        src = sources[0]
        dist: dict[str, float] = {src: 0}
        pq: list[tuple[float, str]] = [(0, src)]
        while pq:
            cd, u = heapq.heappop(pq)
            if cd > dist.get(u, float("inf")):
                continue
            for v, w in edges.get(u, []):
                nd = cd + w
                nd_clean = int(nd) if float(nd).is_integer() else round(nd, 2)
                if nd < dist.get(v, float("inf")):
                    dist[v] = nd_clean
                    heapq.heappush(pq, (nd_clean, v))
        dist_str = ", ".join(f"{k}={v}" for k, v in sorted(dist.items()))
        notes.append(f"Python Dijkstra exact shortest distances from {src}: {dist_str}.")
        edge_sums = []
        for u, nbrs in edges.items():
            if u in dist:
                for v, w in nbrs:
                    s = dist[u] + w
                    s_clean = int(s) if float(s).is_integer() else round(s, 2)
                    edge_sums.append(f"{u}->{v}(w={w}): {dist[u]}+{w}={s_clean}")
        if edge_sums:
            notes.append("Exact edge relaxations: " + "; ".join(edge_sums[:12]) + ".")
        # Flag direct draft mismatches where claimed distance < true shortest distance OR differs on locked node!
        for o in ops:
            if o.action in ("node", "update_label"):
                nid = str(o.id if o.action == "node" else (o.target or ""))
                claimed = _parse_num(o.sublabel)
                if nid in dist and claimed is not None and claimed != dist[nid]:
                    flag = "IMPOSSIBLE (shorter than true shortest!)" if claimed < dist[nid] else f"CHECK: claimed d={claimed}, true shortest is d={dist[nid]} (only keep {claimed} if this is explicitly an earlier intermediate relaxation before discovering the shorter path!)"
                    notes.append(f"MISMATCH on node {nid}: draft sets sublabel='{o.sublabel}' ({flag}).")

    # 2. Sorted array / Binary Search mid check
    if "binary search" in (topic or "").lower():
        for o in ops:
            if o.action == "array" and isinstance(o.values, list) and len(o.values) >= 2:
                nums = [x for x in o.values if isinstance(x, (int, float))]
                if len(nums) == len(o.values):
                    if nums != sorted(nums):
                        notes.append(f"MISMATCH: Binary Search array {nums} is NOT sorted ascending!")
                    if o.pointers and isinstance(o.pointers, list):
                        pmap = {str(p.get("label", "")).upper(): p.get("index") for p in o.pointers if isinstance(p, dict)}
                        l_idx = pmap.get("L")
                        r_idx = pmap.get("R")
                        m_idx = pmap.get("M")
                        if isinstance(l_idx, int) and isinstance(r_idx, int) and isinstance(m_idx, int):
                            exp_m = (l_idx + r_idx) // 2
                            if m_idx != exp_m and 0 <= exp_m < len(nums):
                                notes.append(f"MISMATCH: with L={l_idx}, R={r_idx}, exact mid=(L+R)//2 is {exp_m} (value {nums[exp_m]}), NOT {m_idx}!")

    return "\n".join(notes) if notes else "No graph/array contradiction detected by static audit — still double-check all arithmetic, weights, directions & labels against narration!"


async def _verify_storyboard_facts(
    topic: str,
    language: str,
    beats: list[StoryboardBeat],
) -> tuple[str, list[str], list[StoryboardBeat]]:
    """Stage 1.5: Independent LLM check over ALL draft beats for arithmetic/edge/cross-beat accuracy."""
    draft_payload = [
        {
            "id": b.id,
            "narration": b.narration,
            "caption": b.caption,
            "visual_mode": b.visual_mode,
            "scene_action": b.scene_action,
            "complexity": b.complexity,
            "visual_brief": b.visual_brief,
        }
        for b in beats
    ]
    lang_label = _lang_name(language)
    prompt = (
        f"Topic: {topic} | Language: {lang_label} ({language})\n"
        f"Audit this draft storyboard. Verify EVERY number, edge weight, graph distance (compute d(v)=d(u)+w step-by-step!), array index, formula, and cross-beat consistency:\n"
        f"{json.dumps(draft_payload, ensure_ascii=False)}\n"
        f"Return JSON `{{\"ok\":..., \"issues\":[...], \"fact_sheet\":\"...\", \"beats\":[...]}}`."
    )
    try:
        raw_str = await chat_105b(
            [
                {"role": "system", "content": STORYBOARD_VERIFIER_PROMPT},
                {"role": "user", "content": prompt},
            ],
            temperature=0.1,
            max_tokens=3200,
            reasoning_effort="none",
        )
        ver = _extract_json_resilient(raw_str)
        if not isinstance(ver, dict):
            return "", [], beats
        fact_sheet = str(ver.get("fact_sheet") or "").strip()
        issues = [str(x) for x in (ver.get("issues") or []) if x]
        if issues:
            logger.info("Storyboard fact-check fixed %d issue(s) for '%s': %s", len(issues), topic, issues)
        if not ver.get("ok", True) and isinstance(ver.get("beats"), list) and len(ver["beats"]) >= 2:
            # Re-validate corrected beats safely
            _, _, fixed_beats, _, _ = _validate_storyboard(
                {"topic": topic, "beats": ver["beats"]},
                topic,
                language,
            )
            return fact_sheet, issues, fixed_beats
        return fact_sheet, issues, beats
    except Exception as exc:
        logger.warning("Storyboard verifier skipped (%s); keeping draft beats.", exc)
        return "", [], beats


async def animate_beat(
    session_id: str,
    topic: str,
    beat_id: str,
    narration: str,
    caption: str = "",
    visual_brief: str = "",
    fact_sheet: str = "",
    scene_action: str = "extend",
    complexity: str = "medium",
    visual_mode: str = "animate",
    language: str = "en-IN",
    previous_ops: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Return a reusable widget script; the AI chooses only widget type and values."""
    if visual_mode == "hold" or scene_action == "hold" or complexity == "none":
        return {
            "beat_id": beat_id,
            "widget_script": None,
            "ops": [],
            "sync_map": [],
            "verified": True,
            "verification_issues": [],
            "held": True,
            "elapsed_ms": 0,
        }

    t0 = time.perf_counter()
    if not fact_sheet:
        fact_sheet = str(load_session(session_id).get("last_fact_sheet") or "")
    solver_facts = _solve_visual_math(topic, visual_brief, fact_sheet)
    lang_label = _lang_name(language)
    source_text = " ".join([fact_sheet, visual_brief, caption, narration, topic])
    user_prompt = (
        f"Topic: {topic}\n"
        f"Beat ID: {beat_id}\n"
        f"Language: {lang_label} ({language})\n"
        f"Main teaching brief: {visual_brief or caption or narration}\n"
        f"Verified fact sheet: {fact_sheet or 'No extra facts.'}\n"
        f"Deterministic solver facts: {solver_facts}\n"
        f"Create 2 to 4 student-oriented steps. Include one spoken line per step."
    )

    raw_script: dict[str, Any] | None = None
    try:
        raw_str = await chat_105b(
            [
                {"role": "system", "content": WIDGET_DIRECTOR_PROMPT},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.15,
            max_tokens=1800,
            reasoning_effort="none",
        )
        raw_script = _extract_json_resilient(raw_str)
    except Exception as exc:
        logger.warning("Widget director %s failed (%s); using clean topic fallback.", beat_id, exc)

    verified = False
    verification_issues: list[str] = []
    try:
        script = _validate_widget_script(
            raw_script or {},
            topic,
            source_text=source_text,
            solver_facts=solver_facts,
        )
    except Exception as exc:
        logger.warning("Widget director %s returned invalid JSON (%s); using clean topic fallback.", beat_id, exc)
        script = _generic_widget_script(topic)
        script = _validate_widget_script(
            script.model_dump(),
            topic,
            source_text=source_text,
            solver_facts=solver_facts,
        )

    try:
        script = await _verify_widget_script(script, topic, source_text, solver_facts)
        verified = True
    except Exception as exc:
        verification_issues = ["Verification failed; a safe fallback was used."]
        logger.warning("Widget verifier %s rejected draft (%s); using safe topic fallback.", beat_id, exc)
        script = _validate_widget_script(
            _generic_widget_script(topic).model_dump(),
            topic,
            source_text=source_text,
            solver_facts=solver_facts,
        )

    return {
        "beat_id": beat_id,
        "widget_script": script.model_dump(),
        "ops": [],
        "sync_map": [],
        "verified": verified,
        "verification_issues": verification_issues,
        "held": False,
        "elapsed_ms": int((time.perf_counter() - t0) * 1000),
    }


async def _animate_raw_beat(
    session_id: str,
    topic: str,
    beat_id: str,
    narration: str,
    caption: str = "",
    visual_brief: str = "",
    fact_sheet: str = "",
    scene_action: str = "extend",
    complexity: str = "medium",
    visual_mode: str = "animate",
    language: str = "en-IN",
    previous_ops: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    if visual_mode == "hold" or scene_action == "hold" or complexity == "none":
        return {"beat_id": beat_id, "ops": [], "sync_map": [], "verified": True, "verification_issues": [], "held": True, "elapsed_ms": 0}

    t0 = time.perf_counter()
    if not fact_sheet:
        fact_sheet = str(load_session(session_id).get("last_fact_sheet") or "")
    prev_list = previous_ops or []
    prev_compact = json.dumps(prev_list[-28:], ensure_ascii=False)[:3200] if prev_list else "[]"
    lang_label = _lang_name(language)
    op_cap_hint = {"low": "2 to 5 ops", "medium": "4 to 7 ops", "high": "5 to 10 ops"}.get(complexity, "4 to 7 ops")
    fact_block = f"Verified Canonical Fact Sheet (source of truth!): {fact_sheet}\n" if fact_sheet else ""

    user_prompt = (
        f"Topic: {topic}\n"
        f"Beat ID: {beat_id} | Scene action: {scene_action} | Complexity: {complexity} ({op_cap_hint}) | Mode: {visual_mode}\n"
        f"Language for on-canvas text: {lang_label} ({language}) — keep node/code tokens concise (S, A, B, C, L, R, M, HEAD, NULL, O(log n)).\n"
        f"{fact_block}"
        f"EXACT spoken narration (sync every phrase accurately!): \"{narration}\"\n"
        f"Caption: \"{caption}\"\n"
        f"Director's Visual Brief: {visual_brief or caption or narration}\n"
        f"Existing stage elements & edges (reuse exact IDs & edge directions when extending!): {prev_compact}\n\n"
        f"FIRST produce `sync_map` matching EVERY spoken phrase to the single exact node/edge/cell it names (e.g. if narration says 'B to C', traverse_edge from:'B' to:'C' ONLY with dim_others:true!). "
        f"Spread graph nodes widely across x:150..850, y:170..365 so they look bold and large! "
        f"Attach exact `phrase` substrings to key ops, put `color` BEFORE `pointers` in arrays, and return ONLY `{{\"sync_map\":[...], \"ops\":[...]}}`."
    )

    ops: list[VisualOp] = []
    sync_map: list[Any] = []
    try:
        raw_str = await chat_105b(
            [
                {"role": "system", "content": ANIMATION_ARCHITECT_PROMPT},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.2,
            max_tokens=3000,
            reasoning_effort="none",
        )
        raw_ops, sync_map = _parse_ops_and_sync(raw_str)
        ops = _sanitize_beat_ops(raw_ops, scene_action=scene_action)
        ops = _align_ops_to_narration(narration, sync_map, ops)
    except Exception as exc1:
        logger.warning("animate_beat %s first attempt failed (%s); retrying cleanly…", beat_id, exc1)
        try:
            raw_str = await chat_105b(
                [
                    {"role": "system", "content": ANIMATION_ARCHITECT_PROMPT + "\nCRITICAL: Strict valid JSON ONLY. Double-check every `{` and `}`."},
                    {"role": "user", "content": user_prompt},
                ],
                temperature=0.1,
                max_tokens=2600,
                reasoning_effort="none",
            )
            raw_ops, sync_map = _parse_ops_and_sync(raw_str)
            ops = _sanitize_beat_ops(raw_ops, scene_action=scene_action)
            ops = _align_ops_to_narration(narration, sync_map, ops)
        except Exception as exc2:
            logger.warning("animate_beat %s retry failed (%s); using clean fallback.", beat_id, exc2)

    # STAGE 2.5: Script-vs-Animation Double-Check + Deterministic Python Math Audit!
    verified = False
    verification_issues: list[str] = []
    if ops:
        python_audit = _compute_math_audit(topic, prev_list, ops)
        critic_prompt = (
            f"Topic: {topic} | Beat: {beat_id} | Scene action: {scene_action}\n"
            f"{fact_block}"
            f"Spoken narration: \"{narration}\"\n"
            f"Caption: \"{caption}\"\n"
            f"Existing stage elements & edges: {prev_compact}\n"
            f"DETERMINISTIC PYTHON MATH AUDIT:\n{python_audit}\n\n"
            f"DRAFT ANIMATION OPS TO DOUBLE-CHECK:\n{json.dumps([o.to_dict() for o in ops], ensure_ascii=False)}\n\n"
            f"Verify EVERY number, distance, edge direction, missing final update, and non-overlap rule. "
            f"Return `{{\"ok\":true,\"issues\":[]}}` ONLY if 100% spotless; otherwise return `{{\"ok\":false,\"issues\":[...],\"ops\":[...COMPLETE corrected ops...]}}`."
        )
        try:
            c_raw = await chat_105b(
                [
                    {"role": "system", "content": ANIMATION_CRITIC_PROMPT},
                    {"role": "user", "content": critic_prompt},
                ],
                temperature=0.05,
                max_tokens=2800,
                reasoning_effort="none",
            )
            try:
                ver = _extract_json_resilient(c_raw)
            except Exception:
                # Tight retry asking for strict JSON without unescaped quotes in `issues`
                c_raw = await chat_105b(
                    [
                        {"role": "system", "content": ANIMATION_CRITIC_PROMPT + "\nCRITICAL: Strict valid JSON ONLY. Use single quotes inside strings, NO trailing commas."},
                        {"role": "user", "content": critic_prompt},
                    ],
                    temperature=0.0,
                    max_tokens=2400,
                    reasoning_effort="none",
                )
                ver = _extract_json_resilient(c_raw)
            if isinstance(ver, dict):
                verified = True
                verification_issues = [str(x) for x in (ver.get("issues") or []) if x]
                if not ver.get("ok", True) and isinstance(ver.get("ops"), list) and ver["ops"]:
                    fixed_ops = _sanitize_beat_ops(ver["ops"], scene_action=scene_action)
                    if fixed_ops:
                        ops = _align_ops_to_narration(narration, sync_map, fixed_ops)
                        logger.info("Animation critic fixed %s (%d issue(s)): %s", beat_id, len(verification_issues), verification_issues)
        except Exception as exc_c:
            logger.warning("animate_beat %s critic pass skipped (%s)", beat_id, exc_c)

    if not ops:
        ops = _sanitize_beat_ops(
            [
                {"action": "title", "at": 0.02, "text": topic[:36]} if scene_action == "fresh" else {"action": "clear_overlays", "at": 0.0},
                {"action": "badge", "at": 0.12, "id": "fallback_bg", "text": (caption or topic)[:52], "x": 500, "y": 454, "color": "#f6b25e"},
            ],
            scene_action=scene_action,
        )

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return {
        "beat_id": beat_id,
        "sync_map": sync_map,
        "verified": verified,
        "verification_issues": verification_issues,
        "ops": [op.to_dict() for op in ops],
        "held": False,
        "elapsed_ms": elapsed_ms,
    }


# ---------------------------------------------------------------------------
# Legacy single-shot endpoint (kept intact for compatibility / quick tests)
# ---------------------------------------------------------------------------
async def teach_topic(
    session_id: str,
    topic: str,
    language: str = "auto",
    is_followup: bool = False,
) -> dict[str, Any]:
    session = load_session(session_id)
    detected = _detect_script_lang(topic)
    eff_lang = _resolve_target_language(topic, language, detected if language == "auto" else session.get("language", "en-IN"))
    lang_label = _lang_name(eff_lang)

    recent_context = ""
    if is_followup and session.get("transcript"):
        tail = session["transcript"][-4:]
        recent_context = "Previously taught in this session:\n" + "\n".join(
            f"- {t.get('role')}: {t.get('text', '')[:240]}" for t in tail
        )

    user_prompt = (
        f"{'Learner follow-up question' if is_followup else 'Teach this topic visually'}: \"{topic}\"\n"
        f"Language: {lang_label} ({eff_lang}) — write ALL narration, captions, titles, badges, check-in & notes in {lang_label} native script.\n"
        f"{recent_context}\n"
        f"Return 3 to 5 crisp, visually animated beats. Raw JSON only."
    )

    raw_str = await chat_105b(
        [
            {"role": "system", "content": TUTOR_SKILL_PROMPT},
            {"role": "user", "content": user_prompt},
        ],
        temperature=0.35,
        max_tokens=4500,
        reasoning_effort="none",
    )

    try:
        parsed = _extract_json_resilient(raw_str)
        lesson = _validate_lesson(parsed, topic, eff_lang)
    except Exception:
        raw_str = await chat_105b(
            [
                {"role": "system", "content": TUTOR_SKILL_PROMPT + "\nCRITICAL: Output ONLY valid minified JSON with NO markdown fences."},
                {"role": "user", "content": f"Topic: {topic}. Language: {lang_label} ({eff_lang}). 3 beats."},
            ],
            temperature=0.2,
            max_tokens=3800,
            reasoning_effort="none",
        )
        parsed = _extract_json_resilient(raw_str)
        lesson = _validate_lesson(parsed, topic, eff_lang)

    if session["title"] == "New Tutor Session" or not session.get("taught_topics"):
        session["title"] = lesson.topic[:70]
    session["language"] = eff_lang
    if lesson.topic not in session["taught_topics"]:
        session["taught_topics"].append(lesson.topic)
    session["transcript"].append({"role": "user", "text": topic, "ts": int(time.time())})
    for b in lesson.beats:
        session["transcript"].append({"role": "tutor", "text": b.narration, "caption": b.caption, "ts": int(time.time())})
    if lesson.notes_md:
        session["notes_chunks"].append({"topic": lesson.topic, "md": lesson.notes_md})
    session["compiled_notes"] = None
    save_session(session)

    return {
        "session_id": session["id"],
        "topic": lesson.topic,
        "language": lesson.language,
        "accent": lesson.accent,
        "check_in": lesson.check_in,
        "beats": [
            {
                "id": b.id,
                "narration": b.narration,
                "caption": b.caption,
                "ops": [op.to_dict() for op in b.ops],
            }
            for b in lesson.beats
        ],
        "has_notes": bool(session.get("notes_chunks") or session.get("transcript")),
        "taught_count": len(session["taught_topics"]),
    }


async def process_voice_command(
    session_id: str,
    audio_bytes: bytes,
    filename: str = "speech.wav",
    content_type: str = "audio/wav",
    language: str = "auto",
) -> dict[str, Any]:
    transcript, detected_lang = await transcribe_audio(
        audio_bytes=audio_bytes,
        filename=filename,
        content_type=content_type,
        language_code="unknown",
        mode="codemix",
    )
    if not transcript.strip():
        return {"empty": True, "transcript": ""}

    session = load_session(session_id)
    has_history = bool(session.get("taught_topics") or session.get("transcript"))
    intent, timed = detect_tutor_intent(transcript, has_history=has_history)
    eff_lang = _resolve_target_language(transcript, language, detected_lang)

    return {
        "empty": False,
        "transcript": transcript,
        "detected_language": detected_lang,
        "language": eff_lang,
        "intent": intent,
        "timed": timed,
    }


async def speak_beat(text: str, language: str = "en-IN", speaker: str = "auto") -> dict[str, Any]:
    pure = clean_for_speech(text, keep_v4_tags=False)
    if not pure:
        return {"audio_base64": "", "mime_type": "audio/wav", "duration": 0.0}
    speaker_override = None if (not speaker or speaker == "auto") else speaker
    wav_bytes, _model, duration_sec, _notes = await synthesize_script(
        segments=[{"role": "narration", "text": pure}],
        language_code=language if language in LANGUAGES else "en-IN",
        preferred_model="bulbul:v4-flash",
        pace=1.03,
        speaker_override=speaker_override,
    )
    return {
        "audio_base64": base64.b64encode(wav_bytes).decode("ascii"),
        "mime_type": "audio/wav",
        "duration": duration_sec,
        "spoken_text": pure,
    }


async def generate_tutor_quiz(
    session_id: str,
    language: str = "auto",
    num_questions: int = 4,
    timed: bool = True,
    seconds_per_q: int = 20,
) -> dict[str, Any]:
    session = load_session(session_id)
    eff_lang = session.get("language", "en-IN") if language == "auto" else language
    lang_label = _lang_name(eff_lang)
    count = max(3, min(8, num_questions))

    taught_text = "\n\n".join(
        f"Topic: {c['topic']}\n{c['md']}" for c in (session.get("notes_chunks") or [])
    )
    if not taught_text.strip():
        taught_text = "\n".join(t.get("text", "") for t in (session.get("transcript") or [])[-12:])
    if not taught_text.strip():
        raise ValueError("Learn a topic first so I can quiz you on it!")

    prompt = (
        f"Create a crisp {count}-question multiple-choice quiz testing ONLY what was just taught below.\n"
        f"Write ALL text in {lang_label} ({eff_lang}) native script. Use LaTeX (`$...$`) strictly for real math/physics formulas.\n"
        f'Return ONLY valid JSON array: [{{"question":"...","options":["A","B","C","D"],"answer_index":0,"explanation":"Short 1-sentence reason."}}]\n\n'
        f"--- TAUGHT SESSION ---\n{taught_text[:10000]}"
    )
    raw = await chat_105b(
        [
            {"role": "system", "content": "Output ONLY a valid JSON array of quiz questions."},
            {"role": "user", "content": prompt},
        ],
        temperature=0.35,
        max_tokens=3000,
        reasoning_effort="none",
    )
    questions = extract_json_object(raw)
    if not isinstance(questions, list) or not questions:
        raise RuntimeError("Could not build quiz. Please try again.")

    quiz_rec = {
        "id": f"tqz_{uuid.uuid4().hex[:8]}",
        "topic": session.get("title", "Tutor Quiz"),
        "language": eff_lang,
        "timed": timed,
        "seconds_per_q": seconds_per_q,
        "questions": questions[:count],
        "created_at": int(time.time()),
    }
    session.setdefault("quizzes", []).append(quiz_rec)
    session["compiled_notes"] = None
    save_session(session)
    return quiz_rec


async def generate_lazy_notes(
    session_id: str,
    language: str = "auto",
    force_regenerate: bool = False,
) -> dict[str, Any]:
    """Generate clean PDF + MathJax HTML study notes strictly ON DEMAND from cached session material."""
    session = load_session(session_id)
    existing = session.get("compiled_notes")
    if existing and not force_regenerate:
        pdf_path = _session_dir(session_id) / Path(existing.get("pdf_file", "")).name
        html_path = _session_dir(session_id) / Path(existing.get("html_file", "")).name
        if pdf_path.exists() and html_path.exists():
            return existing

    eff_lang = session.get("language", "en-IN") if language == "auto" else language
    lang_label = _lang_name(eff_lang)

    raw_chunks = "\n\n".join(
        f"### {c['topic']}\n{c['md']}" for c in (session.get("notes_chunks") or [])
    )
    transcript_tail = "\n".join(
        f"- {t['role'].title()}: {t['text']}" for t in (session.get("transcript") or [])[-24:]
    )
    if not raw_chunks.strip() and not transcript_tail.strip():
        raise ValueError("No lesson taught yet — learn a topic first to generate notes!")

    prompt = (
        f"Compile polished, structured, revision-ready study notes from the Bodhi Tutor session below in {lang_label} ({eff_lang}) native script.\n"
        f"Include: Key Concepts, Core Definitions/Steps, Examples, Equations (LaTeX `$...$` / `$$...$$` ONLY for genuine math/physics formulas — never dates/words!), and a Quick Recap.\n"
        f"Start with `# <Clean Title>` on line 1. Clean Markdown only.\n\n"
        f"{raw_chunks[:12000]}\n\n{transcript_tail[:4000]}"
    )
    md_full = await chat_105b(
        [
            {"role": "system", "content": "You are Bodhi's academic note-writer. Produce crisp, memorable revision notes in clean Markdown."},
            {"role": "user", "content": prompt},
        ],
        temperature=0.25,
        max_tokens=4500,
        reasoning_effort="none",
    )

    lines = md_full.strip().splitlines()
    if lines and lines[0].startswith("# "):
        title = lines[0][2:].strip()
        body_md = "\n".join(lines[1:]).strip()
    else:
        title = f"{session.get('title', 'Bodhi Tutor')} — Notes"
        body_md = md_full.strip()

    subtitle = f"Bodhi Tutor session notes · {', '.join(session.get('taught_topics', [])[:4]) or title}"

    pdf_bytes = build_pdf_document(title, subtitle, body_md)
    html_bytes = build_html_document(title, subtitle, body_md, language=eff_lang)

    sdir = _session_dir(session_id)
    pdf_file = f"tutor_notes_{session['id']}.pdf"
    html_file = f"tutor_notes_{session['id']}.html"
    (sdir / pdf_file).write_bytes(pdf_bytes)
    (sdir / html_file).write_bytes(html_bytes)

    compiled = {
        "title": title,
        "language": eff_lang,
        "pdf_file": pdf_file,
        "html_file": html_file,
        "pdf_size": len(pdf_bytes),
        "html_size": len(html_bytes),
        "pdf_url": f"/api/interactive/notes/{session['id']}/{pdf_file}",
        "html_url": f"/api/interactive/notes/{session['id']}/{html_file}",
        "html_download_url": f"/api/interactive/notes/{session['id']}/{html_file}",
        "created_at": int(time.time()),
    }
    session["compiled_notes"] = compiled
    save_session(session)
    return compiled


def get_notes_file_path(session_id: str, filename: str) -> Optional[Path]:
    clean = Path(filename).name
    target = (_session_dir(session_id) / clean).resolve()
    if target.exists() and str(target).startswith(str(TUTOR_DIR.resolve())):
        return target
    return None
