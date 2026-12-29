"""Core configuration, paths, language catalog, and Bulbul v4 voice registry for Bodhi."""
from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = BASE_DIR / "data"
SOURCES_DIR = DATA_DIR / "sources"
AUDIO_DIR = DATA_DIR / "audio"
BRAND_DIR = BASE_DIR / "brand"
FRONTEND_DIR = BASE_DIR / "frontend"

for _d in (DATA_DIR, SOURCES_DIR, AUDIO_DIR):
    _d.mkdir(parents=True, exist_ok=True)

load_dotenv(BASE_DIR / ".env")

APP_ENV = os.getenv("APP_ENV", "development").strip().lower()
IS_PRODUCTION = APP_ENV in {"prod", "production"}

LANGUAGES: dict[str, dict[str, str]] = {
    "en-IN": {"name": "English", "native": "English", "mayura": "1"},
    "hi-IN": {"name": "Hindi", "native": "हिन्दी", "mayura": "1"},
    "bn-IN": {"name": "Bengali", "native": "বাংলা", "mayura": "1"},
    "ta-IN": {"name": "Tamil", "native": "தமிழ்", "mayura": "1"},
    "te-IN": {"name": "Telugu", "native": "తెలుగు", "mayura": "1"},
    "mr-IN": {"name": "Marathi", "native": "मराठी", "mayura": "1"},
    "gu-IN": {"name": "Gujarati", "native": "ગુજરાતી", "mayura": "1"},
    "kn-IN": {"name": "Kannada", "native": "ಕನ್ನಡ", "mayura": "1"},
    "ml-IN": {"name": "Malayalam", "native": "മലയാളം", "mayura": "1"},
    "pa-IN": {"name": "Punjabi", "native": "ਪੰਜਾਬੀ", "mayura": "1"},
    "od-IN": {"name": "Odia", "native": "ଓଡ଼ିଆ", "mayura": "1"},
}

# Verified Bulbul v4 Pro speaker IDs from Sarvam docs (with pair for Flash conversations).
# Odia & Malayalam on Pro accept any Pro voice + language_code (per Bulbul v4 Pro best practices).
BULBUL_V4_VOICES: dict[str, dict[str, str]] = {
    "en-IN": {
        "narration": "payal_en_edtech",
        "host_a": "dev_en_conversational",
        "host_b": "deven_en_conversation",
    },
    "hi-IN": {
        "narration": "shruti_hi_edtech",
        "host_a": "ritu_hi_conversation",
        "host_b": "mohit_hi_conversational",
    },
    "bn-IN": {
        "narration": "bimal_bn_suspense",
        "host_a": "ritu_hi_conversation",
        "host_b": "shubh_en_narration",
    },
    "mr-IN": {
        "narration": "mrunal_mr_narration",
        "host_a": "mrunal_mr_narration",
        "host_b": "mukul_mr_stories",
    },
    "ta-IN": {
        "narration": "gokul_ta_narration",
        "host_a": "gokul_ta_narration",
        "host_b": "dev_en_conversational",
    },
    "te-IN": {
        "narration": "kavitha_te_narration",
        "host_a": "kavitha_te_narration",
        "host_b": "tarun_te_narration",
    },
    "kn-IN": {
        "narration": "suchitra_kn_narration",
        "host_a": "suchitra_kn_narration",
        "host_b": "dev_en_conversational",
    },
    "gu-IN": {
        "narration": "shruti_hi_edtech",
        "host_a": "ritu_hi_conversation",
        "host_b": "mohit_hi_conversational",
    },
    "pa-IN": {
        "narration": "simran_hi_narration",
        "host_a": "simran_hi_conversation",
        "host_b": "mohit_hi_conversational",
    },
    "ml-IN": {
        "narration": "shubh_en_narration",
        "host_a": "aparna_en_companion",
        "host_b": "dev_en_conversational",
    },
    "od-IN": {
        "narration": "shubh_en_narration",
        "host_a": "ritu_hi_conversation",
        "host_b": "mohit_hi_conversational",
    },
}

# Curated friendly voice personas (verified Bulbul v4 IDs from Sarvam docs).
VOICE_PRESETS: list[dict[str, str]] = [
    {"id": "auto", "label": "Auto (Match language)", "lang": "any", "style": "Adaptive"},
    {"id": "aparna_en_companion", "label": "Aparna", "lang": "en-IN", "style": "Warm & calm"},
    {"id": "payal_en_edtech", "label": "Payal", "lang": "en-IN", "style": "Clear teacher"},
    {"id": "dev_en_conversational", "label": "Dev", "lang": "en-IN", "style": "Conversational"},
    {"id": "deven_en_conversation", "label": "Deven", "lang": "en-IN", "style": "Podcast host"},
    {"id": "shubh_en_narration", "label": "Shubh", "lang": "en-IN", "style": "Deep narrator"},
    {"id": "ritu_hi_conversation", "label": "Ritu", "lang": "hi-IN", "style": "Friendly Hindi"},
    {"id": "mohit_hi_conversational", "label": "Mohit", "lang": "hi-IN", "style": "Warm Hindi"},
    {"id": "shruti_hi_edtech", "label": "Shruti", "lang": "hi-IN", "style": "Hindi teacher"},
    {"id": "simran_hi_narration", "label": "Simran", "lang": "hi-IN", "style": "Calm narration"},
    {"id": "anand_hi_documentary", "label": "Anand", "lang": "hi-IN", "style": "Documentary"},
    {"id": "bimal_bn_suspense", "label": "Bimal", "lang": "bn-IN", "style": "Bengali deep"},
    {"id": "mrunal_mr_narration", "label": "Mrunal", "lang": "mr-IN", "style": "Marathi clear"},
    {"id": "gokul_ta_narration", "label": "Gokul", "lang": "ta-IN", "style": "Tamil clear"},
    {"id": "kavitha_te_narration", "label": "Kavitha", "lang": "te-IN", "style": "Telugu warm"},
    {"id": "tarun_te_narration", "label": "Tarun", "lang": "te-IN", "style": "Telugu clear"},
    {"id": "suchitra_kn_narration", "label": "Suchitra", "lang": "kn-IN", "style": "Kannada clear"},
]

ALLOWED_VOICE_IDS: set[str] = {v["id"] for v in VOICE_PRESETS if v["id"] != "auto"}

# Only these 12 tags are supported by Bulbul v4 Pro (always written in English).
PRO_EMOTION_TAGS = {"happy", "sad", "angry", "fear", "confused", "lust", "whisper", "shout"}
PRO_SOUND_TAGS = {"LAUGH", "CRY", "SIGH", "COUGH"}


def get_sarvam_api_key() -> str:
    load_dotenv(BASE_DIR / ".env", override=True)
    return os.getenv("SARVAM_API_KEY", "").strip()


def get_sarvam_chat_base() -> str:
    load_dotenv(BASE_DIR / ".env", override=True)
    return os.getenv("SARVAM_BASE_URL", "https://api.sarvam.ai/v2").rstrip("/")


def get_sarvam_llm_model() -> str:
    load_dotenv(BASE_DIR / ".env", override=True)
    return os.getenv("SARVAM_MODEL", "sarvam-105b").strip() or "sarvam-105b"


def is_sarvam_configured() -> bool:
    k = get_sarvam_api_key()
    return bool(k and not k.startswith("your_"))
