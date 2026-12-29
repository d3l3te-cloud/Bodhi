"""Pydantic schemas for Bodhi Tutor — Verified Slide-Deck Teacher with MathJax & clean voiceover."""
from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

TutorLanguage = Literal[
    "auto", "en-IN", "hi-IN", "bn-IN", "ta-IN", "te-IN",
    "mr-IN", "gu-IN", "kn-IN", "ml-IN", "pa-IN", "od-IN",
]


class SlideImage(BaseModel):
    url: str
    caption: str = ""
    source: str = "Wikimedia Commons"
    source_url: str = ""
    credit: str = ""


class TutorSlide(BaseModel):
    id: str
    index: int
    tag: str = "Concept"
    title: str
    bullets: list[str] = Field(default_factory=list)
    formula: str = ""
    example: str = ""
    key_takeaway: str = ""
    image_query: str = ""
    image: Optional[SlideImage] = None
    narration: str = ""


class TeachReq(BaseModel):
    session_id: str = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    topic: str = Field(min_length=2, max_length=600)
    language: TutorLanguage = "auto"
    is_followup: bool = False


class SpeakReq(BaseModel):
    text: str = Field(min_length=1, max_length=2400)
    language: TutorLanguage = "en-IN"
    speaker: str = Field(default="auto", max_length=60)
    session_id: Optional[str] = Field(default=None, max_length=64)
    slide_id: Optional[str] = Field(default=None, max_length=64)


class QuizReq(BaseModel):
    session_id: str = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    language: TutorLanguage = "auto"
    num_questions: int = Field(default=5, ge=3, le=10)
    timed: bool = True
    seconds_per_q: int = Field(default=25, ge=10, le=90)


class NotesReq(BaseModel):
    session_id: str = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    language: TutorLanguage = "auto"
    force_regenerate: bool = False


class SlidesExportReq(BaseModel):
    session_id: str = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    format: Literal["pdf", "html"] = "pdf"
