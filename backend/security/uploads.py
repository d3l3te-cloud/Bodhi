from __future__ import annotations

import io
import multiprocessing as mp
import re
import wave
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Optional
from xml.etree import ElementTree

from backend.features.spaces.service import _detect_script_lang

MAX_BYTES = 10 * 1024 * 1024
MAX_PAGES = 100
MAX_CHARS = 500_000
MAX_UNZIPPED = 50 * 1024 * 1024
PARSE_TIMEOUT_SECONDS = 30
MAX_ZIP_ENTRIES = 10_000

_MIME_TYPES = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain; charset=utf-8",
}


@dataclass(frozen=True)
class CheckedUpload:
    filename: str
    extension: str
    mime_type: str
    text: Optional[str]
    page_count: int
    detected_language: str


def display_name(name: str) -> str:
    clean = re.sub(r"[^\w .-]", "_", name or "file").strip(" .")
    return clean[-100:] or "file"


def _send_error(connection, code: str) -> None:
    connection.send({"error": code})


def _inspect_pdf_worker(data: bytes, connection) -> None:
    try:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data), strict=True)
        if reader.is_encrypted:
            _send_error(connection, "encrypted")
            return
        page_count = len(reader.pages)
        if page_count < 1 or page_count > MAX_PAGES:
            _send_error(connection, "pages")
            return
        text_parts: list[str] = []
        total_chars = 0
        for page in reader.pages:
            page_text = page.extract_text() or ""
            total_chars += len(page_text)
            if total_chars > MAX_CHARS:
                _send_error(connection, "text_size")
                return
            text_parts.append(page_text)
        connection.send({"pages": page_count, "text": "\n\n".join(text_parts).strip()})
    except Exception:
        _send_error(connection, "invalid")
    finally:
        connection.close()


def _inspect_docx_worker(data: bytes, connection) -> None:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = archive.infolist()
            if (
                len(entries) > MAX_ZIP_ENTRIES
                or sum(entry.file_size for entry in entries) > MAX_UNZIPPED
                or any(entry.flag_bits & 0x1 for entry in entries)
                or "word/document.xml" not in archive.namelist()
            ):
                _send_error(connection, "invalid")
                return
            root = ElementTree.fromstring(archive.read("word/document.xml"))

        text_parts = [
            node.text or ""
            for node in root.iter()
            if node.tag.rsplit("}", 1)[-1] == "t"
        ]
        text = " ".join(part for part in text_parts if part).strip()
        if not text:
            _send_error(connection, "empty")
            return
        if len(text) > MAX_CHARS:
            _send_error(connection, "text_size")
            return
        page_count = 1 + sum(
            1 for node in root.iter() if node.tag.rsplit("}", 1)[-1] == "lastRenderedPageBreak"
        )
        if page_count > MAX_PAGES:
            _send_error(connection, "pages")
            return
        connection.send({"pages": page_count, "text": text})
    except Exception:
        _send_error(connection, "invalid")
    finally:
        connection.close()


def _run_parser(target, data: bytes) -> dict:
    context = mp.get_context("spawn")
    receiver, sender = context.Pipe(duplex=False)
    process = context.Process(target=target, args=(data, sender), daemon=True)
    process.start()
    sender.close()
    try:
        if not receiver.poll(PARSE_TIMEOUT_SECONDS):
            raise ValueError("Document parsing timed out. Try a simpler file.")
        result = receiver.recv()
    except EOFError as exc:
        raise ValueError("Could not read this document.") from exc
    finally:
        receiver.close()
        if process.is_alive():
            process.terminate()
        process.join(timeout=1)
    if "error" in result:
        message = {
            "encrypted": "Encrypted PDFs are not supported. Upload an unlocked copy.",
            "pages": "Documents must contain 1 to 100 pages.",
            "text_size": "Document text exceeds the 500,000 character limit.",
            "empty": "This document has no readable text.",
            "invalid": "Invalid or unreadable document.",
        }.get(result["error"], "Invalid or unreadable document.")
        raise ValueError(message)
    return result


def check_upload(data: bytes, filename: str) -> CheckedUpload:
    safe_name = display_name(filename)
    extension = Path(safe_name).suffix.lower()
    if not data or len(data) > MAX_BYTES:
        raise ValueError("File is empty or exceeds the 10 MB limit.")

    if extension == ".pdf":
        if not data.startswith(b"%PDF-"):
            raise ValueError("The file is not a valid PDF.")
        parsed = _run_parser(_inspect_pdf_worker, data)
        text = parsed["text"] or None
        detected_language = _detect_script_lang(text or "")
        return CheckedUpload(
            safe_name,
            extension,
            _MIME_TYPES[extension],
            text,
            parsed["pages"],
            detected_language,
        )

    if extension == ".docx":
        if not data.startswith(b"PK"):
            raise ValueError("The file is not a valid DOCX document.")
        parsed = _run_parser(_inspect_docx_worker, data)
        text = parsed["text"]
        return CheckedUpload(
            safe_name,
            extension,
            _MIME_TYPES[extension],
            text,
            parsed["pages"],
            _detect_script_lang(text),
        )

    if extension == ".txt":
        if b"\x00" in data:
            raise ValueError("Text files must be valid UTF-8 text.")
        try:
            text = data.decode("utf-8", errors="strict")
        except UnicodeDecodeError as exc:
            raise ValueError("Text files must be valid UTF-8.") from exc
        text = text.strip()
        if not text:
            raise ValueError("This document has no readable text.")
        if len(text) > MAX_CHARS:
            raise ValueError("Document text exceeds the 500,000 character limit.")
        return CheckedUpload(
            safe_name,
            extension,
            _MIME_TYPES[extension],
            text,
            max(1, (len(text) + 2999) // 3000),
            _detect_script_lang(text),
        )

    raise ValueError("Upload study material as PDF, DOCX, or TXT, under 10 MB.")


def check_audio_duration(data: bytes, maximum_seconds: int = 60) -> float:
    if not data or len(data) > MAX_BYTES or not data.startswith(b"RIFF"):
        raise ValueError("Upload a valid WAV audio clip under 10 MB.")
    try:
        with wave.open(io.BytesIO(data), "rb") as audio:
            duration = audio.getnframes() / audio.getframerate()
    except (wave.Error, EOFError, ZeroDivisionError) as exc:
        raise ValueError("Could not read the uploaded WAV audio.") from exc
    if duration <= 0 or duration > maximum_seconds:
        raise ValueError("Voice input must be 60 seconds or shorter.")
    return duration
