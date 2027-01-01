"""Unit tests for DailyPulse local Malayalam Piper TTS server."""

import json
import sys
import threading
import unittest
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import local_tts_server  # noqa: E402


class FakeVoice:
    """Minimal mock of PiperVoice for fast HTTP endpoint testing."""

    def synthesize_wav(self, text: str, wf) -> None:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(22050)
        wf.writeframes(b"\x00\x00" * 100)


class TestLocalTTSServer(unittest.TestCase):
    def test_synthesize_wav_bytes_rejects_empty(self):
        with self.assertRaises(ValueError):
            local_tts_server.synthesize_wav_bytes(FakeVoice(), "   ")

    def test_health_and_tts_endpoints(self):
        server = local_tts_server.create_server(
            host="127.0.0.1", port=0, voice=FakeVoice()
        )
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health") as resp:
                self.assertEqual(resp.status, 200)
                data = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(data["status"], "ok")
                self.assertTrue(data["ready"])

            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/tts",
                data=json.dumps({"text": "നമസ്കാരം"}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.headers.get("Content-Type"), "audio/wav")
                wav_data = resp.read()
                self.assertTrue(wav_data.startswith(b"RIFF"))
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
