"""Local static + offline Malayalam Piper TTS server for DailyPulse."""

from __future__ import annotations

import argparse
import functools
import io
import json
import threading
import wave
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from piper.voice import PiperVoice

ROOT_DIR = Path(__file__).resolve().parent.parent
DOCS_DIR = ROOT_DIR / "docs"
DEFAULT_MODEL_PATH = ROOT_DIR / "models" / "piper" / "ml_IN-google-medium.onnx"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
MAX_TEXT_CHARS = 1500

_VOICE_LOCK = threading.Lock()


def synthesize_wav_bytes(voice: Any, text: str) -> bytes:
    """Synthesize `text` into WAV audio bytes using a loaded PiperVoice."""
    cleaned = " ".join((text or "").split())[:MAX_TEXT_CHARS]
    if not cleaned:
        raise ValueError("Text must not be empty")
    buf = io.BytesIO()
    with _VOICE_LOCK:
        with wave.open(buf, "wb") as wf:
            voice.synthesize_wav(cleaned, wf)
    return buf.getvalue()


class DailyPulseHandler(SimpleHTTPRequestHandler):
    """Serves static PWA files and offline Malayalam Piper TTS endpoints."""

    def __init__(self, *args: Any, voice: Any = None, **kwargs: Any) -> None:
        self.voice = voice
        super().__init__(*args, **kwargs)

    def end_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        super().end_headers()

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.end_headers()

    def do_GET(self) -> None:
        if self.path.split("?")[0] == "/api/health":
            payload = json.dumps(
                {
                    "status": "ok",
                    "model": DEFAULT_MODEL_PATH.stem,
                    "ready": self.voice is not None,
                }
            ).encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        super().do_GET()

    def do_POST(self) -> None:
        if self.path.split("?")[0] != "/api/tts":
            self.send_error(HTTPStatus.NOT_FOUND, "Endpoint not found")
            return

        if self.voice is None:
            self.send_error(HTTPStatus.SERVICE_UNAVAILABLE, "Piper model not loaded")
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            body = json.loads(raw.decode("utf-8"))
            wav_bytes = synthesize_wav_bytes(self.voice, body.get("text", ""))
        except ValueError as exc:
            msg = json.dumps({"error": str(exc)}).encode("utf-8")
            self.send_response(HTTPStatus.BAD_REQUEST)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)
            return
        except Exception as exc:
            msg = json.dumps({"error": f"TTS synthesis failed: {exc}"}).encode("utf-8")
            self.send_response(HTTPStatus.INTERNAL_SERVER_ERROR)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)
            return

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(wav_bytes)))
        self.end_headers()
        self.wfile.write(wav_bytes)


def create_server(
    host: str = DEFAULT_HOST,
    port: int = DEFAULT_PORT,
    model_path: Path = DEFAULT_MODEL_PATH,
    voice: Any = None,
) -> ThreadingHTTPServer:
    """Create the local DailyPulse + Piper TTS HTTP server."""
    loaded_voice = voice if voice is not None else PiperVoice.load(str(model_path))
    handler = functools.partial(
        DailyPulseHandler,
        directory=str(DOCS_DIR),
        voice=loaded_voice,
    )
    return ThreadingHTTPServer((host, port), handler)


def main() -> None:
    parser = argparse.ArgumentParser(description="DailyPulse Local Voice Server")
    parser.add_argument("--host", default=DEFAULT_HOST)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL_PATH)
    args = parser.parse_args()

    if not args.model.exists():
        raise FileNotFoundError(
            f"Piper model not found at {args.model}. Download it first."
        )

    print(f"Loading Piper model {args.model.name}...")
    server = create_server(args.host, args.port, args.model)
    print(f"DailyPulse + Malayalam Piper TTS running at http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
