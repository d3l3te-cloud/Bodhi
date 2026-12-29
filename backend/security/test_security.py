from __future__ import annotations

import io
import unittest
import wave
import zipfile
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from starlette.datastructures import Headers, UploadFile
from starlette.requests import Request

from pypdf import PdfWriter

from backend.features.interactive.router import _ensure_tutor_owner
from backend.features.spaces import router as spaces_router
from backend.features.spaces.router import _require_source_context
from backend.security.input_rules import check_input, precheck
from backend.security.limits import rate_limit
from backend.security.uploads import check_upload


class InputRulesTests(unittest.IsolatedAsyncioTestCase):
    def test_multilingual_text_is_preserved(self) -> None:
        self.assertIsNone(precheck("doubt", "कृपया यह समझाइए"))

    def test_emergency_is_checked_without_scanning_source_context(self) -> None:
        emergency = precheck("griha", "repair a gas leak")
        self.assertEqual(emergency["action"], "emergency")
        self.assertIsNone(
            precheck(
                "pariksha_content",
                "Summarize the chapter",
                "The chapter describes a gas leak response.",
            )
        )

    async def test_invalid_classifier_output_fails_closed(self) -> None:
        async def invalid_classifier(_system: str, _payload: str) -> str:
            return "not json"

        decision = await check_input(
            "tutor",
            "Explain gravity",
            invalid_classifier,
        )
        self.assertEqual(decision["action"], "block")


class UploadValidationTests(unittest.TestCase):
    def test_executable_renamed_as_pdf_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            check_upload(b"MZ\x00\x00not-a-pdf", "study.pdf")

    def test_utf8_text_document_is_accepted(self) -> None:
        upload = check_upload("गुरुत्वाकर्षण".encode("utf-8"), "notes.txt")
        self.assertEqual(upload.extension, ".txt")
        self.assertEqual(upload.text, "गुरुत्वाकर्षण")
        self.assertEqual(upload.detected_language, "hi-IN")

    def test_docx_inspection_works_in_a_spawned_worker(self) -> None:
        document = io.BytesIO()
        with zipfile.ZipFile(document, "w") as archive:
            archive.writestr(
                "word/document.xml",
                '<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>'
                "गुरुत्वाकर्षण"
                "</w:t></w:r></w:p></w:body></w:document>",
            )

        upload = check_upload(document.getvalue(), "notes.docx")
        self.assertEqual(upload.text, "गुरुत्वाकर्षण")
        self.assertEqual(upload.detected_language, "hi-IN")

    def test_scanned_pdf_is_accepted_after_bounded_inspection(self) -> None:
        document = io.BytesIO()
        writer = PdfWriter()
        writer.add_blank_page(width=72, height=72)
        writer.write(document)

        upload = check_upload(document.getvalue(), "scan.pdf")
        self.assertEqual(upload.page_count, 1)
        self.assertIsNone(upload.text)

    def test_generation_limit_blocks_the_21st_hourly_request(self) -> None:
        key = "test-generation-limit"
        for _ in range(20):
            rate_limit(key, limit=20, window=3600)
        with self.assertRaises(HTTPException) as caught:
            rate_limit(key, limit=20, window=3600)
        self.assertEqual(caught.exception.status_code, 429)


class SourceRequirementTests(unittest.TestCase):
    @patch("backend.features.spaces.router.get_space_source_text", return_value="")
    def test_generation_requires_selected_readable_source(self, _read_source) -> None:
        with self.assertRaises(HTTPException) as caught:
            _require_source_context("space-1", {"sources": []})
        self.assertEqual(caught.exception.status_code, 400)

    @patch(
        "backend.features.spaces.router.get_space_source_text",
        return_value="Study content",
    )
    def test_unknown_selected_source_is_rejected(self, _read_source) -> None:
        with self.assertRaises(HTTPException) as caught:
            _require_source_context(
                "space-1",
                {"sources": [{"id": "src-valid", "enabled": True}]},
                ["src-missing"],
            )
        self.assertEqual(caught.exception.status_code, 400)


class OwnershipTests(unittest.TestCase):
    @patch("backend.features.interactive.router.service.session_exists", return_value=True)
    @patch(
        "backend.features.interactive.router.service.load_session",
        return_value={"owner_id": "user-a"},
    )
    def test_tutor_session_is_hidden_from_another_user(
        self, _load_session, _session_exists
    ) -> None:
        with self.assertRaises(HTTPException) as caught:
            _ensure_tutor_owner("tutor-session", "user-b")
        self.assertEqual(caught.exception.status_code, 404)


class VoiceUploadTests(unittest.IsolatedAsyncioTestCase):
    async def test_parikshan_voice_upload_uses_default_duration_limit(self) -> None:
        audio = io.BytesIO()
        with wave.open(audio, "wb") as stream:
            stream.setnchannels(1)
            stream.setsampwidth(2)
            stream.setframerate(16000)
            stream.writeframes(b"\x00\x00" * 16000)

        request = Request(
            {
                "type": "http",
                "method": "POST",
                "path": "/api/spaces/space-1/voice-turn",
                "headers": [],
                "client": ("127.0.0.1", 1234),
                "server": ("testserver", 80),
                "scheme": "http",
                "query_string": b"",
                "http_version": "1.1",
            }
        )
        upload = UploadFile(
            file=io.BytesIO(audio.getvalue()),
            filename="speech.wav",
            headers=Headers({"content-type": "audio/wav"}),
        )
        with (
            patch.object(
                spaces_router,
                "_require_owned_space",
                new=AsyncMock(return_value=("user-a", {"id": "space-1"})),
            ),
            patch.object(
                spaces_router,
                "_require_source_context",
                return_value="Selected source content",
            ),
            patch.object(spaces_router, "limit_paid_request"),
            patch.object(spaces_router, "guard_input", new=AsyncMock(return_value="")),
            patch.object(spaces_router, "_mirror_space", new=AsyncMock()),
            patch.object(
                spaces_router.service,
                "voice_turn_in_space",
                new=AsyncMock(return_value={"ok": True}),
            ),
        ):
            result = await spaces_router.api_voice_turn(
                request,
                "space-1",
                upload,
                language="auto",
                speaker="auto",
                source_ids="",
                authorization="Bearer test-token",
            )

        self.assertEqual(result, {"ok": True})


if __name__ == "__main__":
    unittest.main()
