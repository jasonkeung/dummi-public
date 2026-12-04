import os
from pathlib import Path

import httpx

from backend.media.storage import BlobStore, derivative_key

from ..queue import Job, MediaQueue
from .source import RANGE_BYTES, MediaError

DEFAULT_STT_BASE_URL = "https://api.deepgram.com/v1"
DEFAULT_STT_MODEL = "nova-3"
DEFAULT_OPENAI_STT_BASE_URL = "https://api.openai.com/v1"
DEFAULT_OPENAI_STT_MODEL = "whisper-1"
DEFAULT_EMBEDDING_BASE_URL = "https://api.openai.com/v1"
DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small"
MAX_AUDIO_BYTES = 25 * 1024 * 1024


class DeepgramTranscriber:
    """Hosted STT client that posts a presigned audio URL to Deepgram."""

    def __init__(
        self,
        api_key: str,
        base_url: str = DEFAULT_STT_BASE_URL,
        model: str = DEFAULT_STT_MODEL,
    ):
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.model = model

    def transcribe(self, audio_url: str) -> list[dict]:
        response = httpx.post(
            f"{self.base_url}/listen",
            params={
                "model": self.model,
                "diarize": "true",
                "utterances": "true",
                "smart_format": "true",
                "detect_language": "true",
            },
            headers={"Authorization": f"Token {self.api_key}"},
            json={"url": audio_url},
            timeout=300,
        )
        response.raise_for_status()
        return self._parse(response.json())

    @staticmethod
    def _parse(payload: dict) -> list[dict]:
        results = payload.get("results", {})
        language = None
        for channel in results.get("channels", []):
            language = channel.get("detected_language") or language
        utterances = []
        for item in results.get("utterances", []):
            words = [
                {
                    "w": word.get("word", ""),
                    "start_ms": int(round(word.get("start", 0) * 1000)),
                    "end_ms": int(round(word.get("end", 0) * 1000)),
                }
                for word in item.get("words", [])
            ]
            utterances.append(
                {
                    "start_ms": int(round(item.get("start", 0) * 1000)),
                    "end_ms": int(round(item.get("end", 0) * 1000)),
                    "diarization_label": f"SPEAKER_{item.get('speaker', 0):02d}",
                    "confidence": item.get("confidence", 0.0),
                    "is_background": False,
                    "language": language,
                    "text": item.get("transcript", ""),
                    "words": words,
                }
            )
        return utterances


class OpenAITranscriber:
    """OpenAI-compatible STT client that uploads the audio derivative bytes."""

    def __init__(
        self,
        api_key: str,
        *,
        model: str = DEFAULT_OPENAI_STT_MODEL,
        base_url: str = DEFAULT_OPENAI_STT_BASE_URL,
        client: httpx.Client | None = None,
    ):
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.client = client or httpx.Client(timeout=300)

    def transcribe(self, store: BlobStore, audio_key: str) -> list[dict]:
        blob = store.head(audio_key)
        if blob is None:
            raise MediaError("audio derivative missing")
        if blob.size_bytes > MAX_AUDIO_BYTES:
            raise MediaError("audio exceeds STT limit")
        data = bytearray()
        for start in range(0, blob.size_bytes, RANGE_BYTES):
            size = min(RANGE_BYTES, blob.size_bytes - start)
            chunk = store.get_range(audio_key, start, start + size - 1)
            if len(chunk) != size:
                raise MediaError("audio range size mismatch")
            data.extend(chunk)
        response = self.client.post(
            f"{self.base_url}/audio/transcriptions",
            headers={"Authorization": f"Bearer {self.api_key}"},
            data={
                "model": self.model,
                "response_format": "verbose_json",
                "timestamp_granularities[]": ["segment", "word"],
            },
            files={"file": ("audio.m4a", bytes(data), "audio/mp4")},
        )
        response.raise_for_status()
        return self._parse(response.json())

    @staticmethod
    def _parse(payload: dict) -> list[dict]:
        language = payload.get("language")
        words = payload.get("words", [])
        utterances = []
        for segment in payload.get("segments", []):
            start = segment.get("start", 0)
            end = segment.get("end", 0)
            segment_words = [
                {
                    "w": word.get("word", ""),
                    "start_ms": int(round(word.get("start", 0) * 1000)),
                    "end_ms": int(round(word.get("end", 0) * 1000)),
                }
                for word in words
                if word.get("start", 0) >= start - 1e-6
                and word.get("end", 0) <= end + 1e-6
            ]
            utterances.append(
                {
                    "start_ms": int(round(start * 1000)),
                    "end_ms": int(round(end * 1000)),
                    "diarization_label": None,
                    "confidence": None,
                    "is_background": False,
                    "language": language,
                    "text": segment.get("text", ""),
                    "words": segment_words,
                }
            )
        return utterances


class OpenAIEmbedder:
    """Pluggable 1536-dim embedding client."""

    def __init__(
        self,
        api_key: str,
        base_url: str = DEFAULT_EMBEDDING_BASE_URL,
        model: str = DEFAULT_EMBEDDING_MODEL,
    ):
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.model = model

    def embed(self, text: str) -> list[float]:
        response = httpx.post(
            f"{self.base_url}/embeddings",
            headers={"Authorization": f"Bearer {self.api_key}"},
            json={"model": self.model, "input": text},
            timeout=60,
        )
        response.raise_for_status()
        return response.json()["data"][0]["embedding"]


def configured_embedder() -> OpenAIEmbedder | None:
    api_key = os.getenv("MEDIA_EMBEDDING_API_KEY")
    if not api_key:
        return None
    return OpenAIEmbedder(
        api_key,
        base_url=os.getenv("MEDIA_EMBEDDING_BASE_URL", DEFAULT_EMBEDDING_BASE_URL),
        model=os.getenv("MEDIA_EMBEDDING_MODEL", DEFAULT_EMBEDDING_MODEL),
    )


def _moment(utterances: list[dict]) -> dict:
    speakers = sorted({u["diarization_label"] for u in utterances})
    description = " ".join(u["text"] for u in utterances if u["text"]).strip()
    return {
        "start_ms": utterances[0]["start_ms"],
        "end_ms": utterances[-1]["end_ms"],
        "description": description,
        "metadata": {
            "speakers": speakers,
            "utterance_count": len(utterances),
        },
    }


def chunk_utterances_for_moments(
    utterances: list[dict],
    target_window_ms: int = 25_000,
    max_gap_ms: int = 5_000,
) -> list[dict]:
    moments: list[dict] = []
    chunk: list[dict] = []
    for utterance in utterances:
        if chunk:
            gap = utterance["start_ms"] - chunk[-1]["end_ms"]
            span = utterance["end_ms"] - chunk[0]["start_ms"]
            if gap > max_gap_ms or span > target_window_ms:
                moments.append(_moment(chunk))
                chunk = []
        chunk.append(utterance)
    if chunk:
        moments.append(_moment(chunk))
    return moments


def _select_transcriber() -> DeepgramTranscriber | OpenAITranscriber:
    provider = os.getenv("MEDIA_STT_PROVIDER", "").strip().lower()
    if provider == "openai":
        api_key = os.getenv("MEDIA_STT_API_KEY") or os.getenv("OPENAI_API_KEY")
        if not api_key:
            raise MediaError("STT provider not configured")
        return OpenAITranscriber(
            api_key,
            base_url=os.getenv("MEDIA_STT_BASE_URL", DEFAULT_OPENAI_STT_BASE_URL),
            model=os.getenv("MEDIA_STT_MODEL", DEFAULT_OPENAI_STT_MODEL),
        )
    if provider == "deepgram":
        api_key = os.getenv("MEDIA_STT_API_KEY") or os.getenv("DEEPGRAM_API_KEY")
        if not api_key:
            raise MediaError("STT provider not configured")
        return DeepgramTranscriber(
            api_key,
            base_url=os.getenv("MEDIA_STT_BASE_URL", DEFAULT_STT_BASE_URL),
            model=os.getenv("MEDIA_STT_MODEL", DEFAULT_STT_MODEL),
        )
    # Auto: prefer Deepgram when a Deepgram key is present, else OpenAI.
    if os.getenv("MEDIA_STT_API_KEY") or os.getenv("DEEPGRAM_API_KEY"):
        api_key = os.getenv("MEDIA_STT_API_KEY") or os.getenv("DEEPGRAM_API_KEY")
        return DeepgramTranscriber(
            api_key,
            base_url=os.getenv("MEDIA_STT_BASE_URL", DEFAULT_STT_BASE_URL),
            model=os.getenv("MEDIA_STT_MODEL", DEFAULT_STT_MODEL),
        )
    if os.getenv("OPENAI_API_KEY"):
        return OpenAITranscriber(
            os.getenv("OPENAI_API_KEY"),
            base_url=os.getenv("MEDIA_STT_BASE_URL", DEFAULT_OPENAI_STT_BASE_URL),
            model=os.getenv("MEDIA_STT_MODEL", DEFAULT_OPENAI_STT_MODEL),
        )
    raise MediaError("STT provider not configured")


def transcribe(
    queue: MediaQueue,
    store: BlobStore,
    job: Job,
    asset: dict,
    scratch: Path,
    *,
    transcriber: DeepgramTranscriber | OpenAITranscriber | None = None,
    embedder: OpenAIEmbedder | None = None,
) -> None:
    audio_key = derivative_key(job.asset_id, "audio")
    if store.head(audio_key) is None:
        # Silent video: no audio derivative was produced, nothing to transcribe.
        return
    if transcriber is None:
        transcriber = _select_transcriber()
    if isinstance(transcriber, OpenAITranscriber):
        utterances = transcriber.transcribe(store, audio_key)
    else:
        audio_url = store.presign_get(audio_key, expires_in=900)
        utterances = transcriber.transcribe(audio_url)
    queue.replace_utterances(job, utterances)
    moments = chunk_utterances_for_moments(utterances)
    if embedder is None:
        embedder = configured_embedder()
    for moment in moments:
        moment["embedding"] = (
            embedder.embed(moment["description"]) if embedder else None
        )
    queue.replace_moments(job, "transcript", moments)
