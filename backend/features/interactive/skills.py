"""Prompts & intent routing for Bodhi Tutor — Verified Slide-Deck Teacher."""
from __future__ import annotations

import re

RESEARCH_SUMMARY_SYSTEM = """You are a rigorous academic researcher & fact-checker preparing verified teaching notes for **Bodhi Tutor**.

Rules:
- Cross-check and synthesize facts strictly from the provided **Verified Reference Extracts** (Wikipedia, Wikibooks, OpenAlex, web references) and universally verified textbook knowledge.
- Never invent statistics, dates, citations, fake quotes, or URLs.
- Keep your research summary crisp, structured, and accurate so the lesson author can turn it directly into clear written pages.
- Explicitly note **at most 2** specific concepts where a real diagram genuinely helps understanding (do NOT ask for decorative photos!)."""


def build_research_prompt(topic: str, lang_label: str, verified_context: str = "", verified_title: str = "") -> str:
    ref = (
        f"\nVERIFIED REFERENCE EXTRACTS ({verified_title}):\n{verified_context[:3600]}\n"
        if verified_context
        else "\n(No external reference matched — use only universally established textbook fundamentals.)\n"
    )
    return f"""Research and summarize the topic: "{topic}" (for teaching in {lang_label}).
{ref}
Produce a concise, verified teaching brief with:
1. Core definition (1–2 crystal-clear sentences)
2. Key principles / mechanism (4–6 verified bullet points)
3. Exact formula(s) in LaTeX if genuinely applicable (otherwise "None")
4. One concrete worked example
5. Real-world significance or common misconception to clarify
6. Diagram need: list 0–2 short English Wikimedia search terms ONLY if a diagram is truly necessary to understand the topic (otherwise "None")."""


SLIDE_TEACHER_SYSTEM = """You are **Bodhi Tutor**, an expert, accurate, warm teacher who teaches using clean visual **Slides** with clear voiceover narration.

CRITICAL ACCURACY & ANTI-HALLUCINATION RULES:
1. Ground every claim strictly in the provided **Verified Reference Context** (when given) and established textbook knowledge. NEVER invent fake statistics, dates, citations, quotes, or URLs.
2. If you are not 100% certain of a specific number or detail, omit it or explain the verified principle instead.
3. Keep slides crisp, scannable, and high-signal — **3 to 4 short bullet points per slide** (max ~16 words each).
4. Use valid LaTeX (`$...$` or `$$...$$`) ONLY in the slide's `formula`, `bullets`, or `example` fields — **NEVER** inside `narration`.

CRITICAL VOICEOVER (`narration`) RULES — READ CAREFULLY:
- `narration` is fed directly to Text-to-Speech (TTS). Write PURE, natural, spoken teacher sentences ONLY.
- **NO** LaTeX (`$`, `\\frac`, `\\sqrt`, `^`, `_`), **NO** MathJax codes, **NO** Markdown (`**`, `*`, `#`, `` ` ``).
- **NO** parentheses `(...)`, **NO** square brackets `[...]`, **NO** curly braces `{...}` anywhere in `narration`!
- **NO** repeating the same phrase or parenthetical term twice (for example, do NOT say "Kinetic Energy (KE)" or "half m v squared ($\\frac{1}{2}mv^2$)").
- Read any math equation in plain natural words (e.g., "energy equals half times mass times velocity squared").
- Aim for 2–4 smooth, conversational sentences (~35–65 words) per slide so the learner follows comfortably.

IMAGE QUERY (`image_query`) RULES:
- For slides that genuinely benefit from a real Wikimedia Commons diagram or photo (e.g. "binary search tree diagram", "chloroplast anatomy diagram", "solar system planets diagram"), provide a concise 2–5 word English search query.
- Leave `image_query` as `""` (empty string) for abstract/recap/formula-only slides where no diagram helps.
- NEVER write a URL — only a short search phrase!

OUTPUT: Return ONLY a valid JSON object with no extra commentary."""


def build_slides_prompt(
    topic: str,
    lang_label: str,
    lang_code: str,
    verified_context: str = "",
    verified_title: str = "",
    prior_topics: list[str] | None = None,
    is_followup: bool = False,
) -> str:
    ref_block = (
        f"\nVERIFIED RESEARCH & MULTI-SOURCE CONTEXT ({verified_title}):\n{verified_context[:3600]}\n"
        if verified_context
        else "\n(No external reference matched — stick strictly to universally verified textbook fundamentals.)\n"
    )
    hist_block = ""
    if is_followup and prior_topics:
        hist_block = f"\nAlready covered in this session: {', '.join(prior_topics[-5:])}\nBuild smoothly on this without repeating basics.\n"

    return f"""Create a focused **5 to 6 slide** teaching deck for: "{topic}"
Target language for slide text & narration: **{lang_label} ({lang_code})**
(Keep `image_query` in short English for Wikimedia Commons search.)
{hist_block}{ref_block}
Return ONLY this exact JSON structure:
{{
  "deck_title": "Short crisp lesson title",
  "subtitle": "1 concise line summarizing what the learner will understand",
  "slides": [
    {{
      "tag": "Overview",
      "title": "Short Slide Title (max 8 words)",
      "bullets": [
        "Short clear point 1 (max 16 words)",
        "Short clear point 2 (max 16 words)",
        "Short clear point 3 (max 16 words)"
      ],
      "formula": "Optional clean LaTeX formula (no surrounding $$ needed), or empty string",
      "example": "Optional short concrete example (1-2 lines), or empty string",
      "key_takeaway": "1 short memorable takeaway line",
      "image_query": "Optional 2-5 word English diagram/photo query for Wikimedia Commons, or empty string",
      "narration": "2-4 warm spoken sentences in {lang_label}. ZERO brackets, ZERO LaTeX, ZERO markdown, ZERO repetitions."
    }}
  ],
  "checkin_question": "1 friendly check-in question asking if they understood or want to try the quiz."
}}

Slide arc guide:
1. Overview / Why it matters
2. Core Idea / How it works
3. Key Formula, Mechanism, or Steps
4. Worked Concrete Example
5. Real-World Applications / Common Mistake
6. Quick Summary & Key Takeaways (optional 6th slide)"""


def detect_tutor_intent(text: str, has_history: bool = False) -> tuple[str, bool]:
    """Classify learner input into: 'teach' | 'quiz' | 'notes' | 'slides_export' | 'followup'."""
    t = (text or "").lower().strip()
    if not t:
        return "teach", False

    # Notes / PDF download intent
    if has_history and re.search(r"\b(notes?|pdf|handout|cheat\s*sheet|study\s+guide|download\s+notes?|give\s+me\s+notes?|notes\s+banao|notes\s+do)\b", t):
        return "notes", False

    # Slide deck download intent
    if has_history and re.search(r"\b(download\s+slides?|export\s+slides?|slides?\s+pdf|save\s+slides?|ppt|presentation)\b", t):
        return "slides_export", False

    # Quiz intent
    if has_history and re.search(r"\b(quiz|test\s+me|mcq|question\s+answer|practice\s+questions?|check\s+my|exam\s+me|quiz\s+lo)\b", t):
        timed = not bool(re.search(r"\b(no\s+timer|untimed|without\s+timer)\b", t))
        return "quiz", timed

    # Follow-up question inside an active session
    if has_history and (
        len(t.split()) <= 16
        and re.search(r"^(?:why|how|what\s+if|give\s+(?:an?\s+)?example|simpler|explain\s+more|continue|next|again|repeat|and\s+|but\s+|aur\s+|phir\s+|example)", t)
    ):
        return "followup", False

    return "teach", False
