"""Local static + bilingual (English & Malayalam) neural TTS server for DailyPulse."""

from __future__ import annotations

import argparse
import asyncio
import functools
import io
import json
import re
import threading
import wave
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from piper.config import SynthesisConfig
from piper.voice import PiperVoice

try:
    import edge_tts
except ImportError:  # pragma: no cover - optional fallback if not installed
    edge_tts = None

ROOT_DIR = Path(__file__).resolve().parent.parent
DOCS_DIR = ROOT_DIR / "docs"
DEFAULT_MODEL_PATH = ROOT_DIR / "models" / "piper" / "ml_IN-google-medium.onnx"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8765
EDGE_VOICES = {
    "ml": "ml-IN-SobhanaNeural",
    "en": "en-IN-NeerjaNeural",
}
MAX_TEXT_CHARS = 1500

_VOICE_LOCK = threading.Lock()

# Normalize legacy ZWJ-based Malayalam chillu characters into atomic Unicode chillus
CHILLU_MAP = {
    "\u0d23\u0d4d\u200d": "\u0d7a",  # ണ്‍ -> ൺ
    "\u0d28\u0d4d\u200d": "\u0d7b",  # ന് -> ൻ
    "\u0d30\u0d4d\u200d": "\u0d7c",  # ര്‍ -> ർ
    "\u0d32\u0d4d\u200d": "\u0d7d",  # ല് -> ൽ
    "\u0d33\u0d4d\u200d": "\u0d7e",  # ള് -> ൾ
    "\u0d15\u0d4d\u200d": "\u0d7f",  # ക് -> ൿ
}


def normalize_malayalam_text(text: str) -> str:
    """Clean whitespace and convert legacy ZWJ chillus so TTS reads words intact."""
    cleaned = " ".join((text or "").split())[:MAX_TEXT_CHARS]
    for seq, chillu in CHILLU_MAP.items():
        cleaned = cleaned.replace(seq, chillu)
    cleaned = re.sub(r"[\u200c\u200d]", "", cleaned)
    return cleaned.strip()


def detect_speech_lang(text: str, requested_lang: str | None = None) -> str:
    """Pick 'ml' when Malayalam script is present, otherwise 'en'."""
    if re.search(r"[\u0d00-\u0d7f]", text or ""):
        return "ml"
    if requested_lang in ("ml", "en"):
        return requested_lang
    return "en"


def synthesize_edge_mp3_bytes(
    text: str,
    voice_name: str = EDGE_VOICES["ml"],
    rate: str = "+0%",
) -> bytes:
    """Synthesize `text` into MP3 bytes using Microsoft Edge's neural voice."""
    if edge_tts is None:
        raise RuntimeError("edge-tts is not installed")
    cleaned = normalize_malayalam_text(text)
    if not cleaned:
        raise ValueError("Text must not be empty")

    async def _run() -> bytes:
        comm = edge_tts.Communicate(cleaned, voice_name, rate=rate)
        chunks: list[bytes] = []
        async for msg in comm.stream():
            if msg.get("type") == "audio":
                chunks.append(msg["data"])
        return b"".join(chunks)

    audio_bytes = asyncio.run(_run())
    if not audio_bytes:
        raise RuntimeError("edge-tts returned empty audio")
    return audio_bytes


def synthesize_wav_bytes(voice: Any, text: str) -> bytes:
    """Synthesize `text` into WAV audio bytes using a loaded PiperVoice."""
    cleaned = normalize_malayalam_text(text)
    if not cleaned:
        raise ValueError("Text must not be empty")
    buf = io.BytesIO()
    syn_cfg = SynthesisConfig(length_scale=1.15)
    with _VOICE_LOCK:
        with wave.open(buf, "wb") as wf:
            try:
                voice.synthesize_wav(cleaned, wf, syn_config=syn_cfg)
            except TypeError:
                voice.synthesize_wav(cleaned, wf)
    return buf.getvalue()


def synthesize_speech(
    text: str,
    lang: str | None = None,
    rate: str = "+0%",
    voice: Any = None,
    use_edge: bool = True,
) -> tuple[bytes, str]:
    """Return (audio_bytes, content_type), preferring neural edge-tts with Piper fallback."""
    cleaned = normalize_malayalam_text(text)
    if not cleaned:
        raise ValueError("Text must not be empty")

    target_lang = detect_speech_lang(cleaned, lang)
    safe_rate = rate if re.fullmatch(r"[+-]\d{1,2}%", str(rate or "")) else "+0%"

    if use_edge and edge_tts is not None:
        try:
            voice_name = EDGE_VOICES.get(target_lang, EDGE_VOICES["en"])
            return synthesize_edge_mp3_bytes(cleaned, voice_name=voice_name, rate=safe_rate), "audio/mpeg"
        except Exception as exc:
            print(f"[WARN] edge-tts unavailable, falling back: {exc}")

    if target_lang == "ml" and voice is not None:
        return synthesize_wav_bytes(voice, cleaned), "audio/wav"
    raise RuntimeError("No TTS backend available for this request")


class DailyPulseHandler(SimpleHTTPRequestHandler):
    """Serves static PWA files and bilingual neural/offline TTS endpoints."""

    def __init__(
        self,
        *args: Any,
        voice: Any = None,
        use_edge: bool = True,
        **kwargs: Any,
    ) -> None:
        self.voice = voice
        self.use_edge = use_edge
        super().__init__(*args, **kwargs)

    def end_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.end_headers()

    def do_GET(self) -> None:
        if self.path.split("?")[0] == "/api/health":
            edge_ok = self.use_edge and edge_tts is not None
            payload = json.dumps(
                {
                    "status": "ok",
                    "engine": "edge-tts+piper" if edge_ok else "piper",
                    "voices": EDGE_VOICES if edge_ok else {"ml": DEFAULT_MODEL_PATH.stem},
                    "supports_en": edge_ok,
                    "ready": edge_ok or (self.voice is not None),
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

        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            body = json.loads(raw.decode("utf-8"))
            audio_bytes, content_type = synthesize_speech(
                body.get("text", ""),
                lang=body.get("lang"),
                rate=body.get("rate", "+0%"),
                voice=self.voice,
                use_edge=self.use_edge,
            )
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
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(audio_bytes)))
        self.end_headers()
        self.wfile.write(audio_bytes)


def create_server(
    host: str = DEFAULT_HOST,
    port: int = DEFAULT_PORT,
    model_path: Path = DEFAULT_MODEL_PATH,
    voice: Any = None,
    use_edge: bool = True,
) -> ThreadingHTTPServer:
    """Create the local DailyPulse + bilingual TTS HTTP server."""
    loaded_voice = voice
    if loaded_voice is None and model_path.exists():
        loaded_voice = PiperVoice.load(str(model_path))
    handler = functools.partial(
        DailyPulseHandler,
        directory=str(DOCS_DIR),
        voice=loaded_voice,
        use_edge=use_edge,
    )
    return ThreadingHTTPServer((host, port), handler)


def main() -> None:
    parser = argparse.ArgumentParser(description="DailyPulse Local Voice Server")
    parser.add_argument("--host", default=DEFAULT_HOST)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL_PATH)
    parser.add_argument("--offline-only", action="store_true")
    args = parser.parse_args()

    if not args.model.exists() and (args.offline_only or edge_tts is None):
        raise FileNotFoundError(
            f"Piper model not found at {args.model} and edge-tts is unavailable."
        )

    server = create_server(
        args.host,
        args.port,
        args.model,
        use_edge=not args.offline_only,
    )
    mode = (
        "edge-tts (ml-IN-SobhanaNeural + en-IN-NeerjaNeural) + Piper fallback"
        if (not args.offline_only and edge_tts)
        else "Piper offline (ml)"
    )
    print(f"DailyPulse Voice Server [{mode}] running at http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
