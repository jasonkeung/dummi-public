import os
from pathlib import Path

import httpx

from backend.media.storage import BlobStore, derivative_key

from ..queue import Job, MediaQueue
from .source import MediaError

DEFAULT_STT_BASE_URL = "https://api.deepgram.com/v1"
DEFAULT_STT_MODEL = "nova-3"
DEFAULT_EMBEDDING_BASE_URL = "https://api.openai.com/v1"
DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small"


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


def transcribe(
    queue: MediaQueue,
    store: BlobStore,
    job: Job,
    asset: dict,
    scratch: Path,
    *,
    transcriber: DeepgramTranscriber | None = None,
    embedder: OpenAIEmbedder | None = None,
) -> None:
    audio_key = derivative_key(job.asset_id, "audio")
    if store.head(audio_key) is None:
        # Silent video: no audio derivative was produced, nothing to transcribe.
        return
    if transcriber is None:
        api_key = os.getenv("MEDIA_STT_API_KEY")
        if not api_key:
            raise MediaError("STT provider not configured")
        transcriber = DeepgramTranscriber(
            api_key,
            base_url=os.getenv("MEDIA_STT_BASE_URL", DEFAULT_STT_BASE_URL),
            model=os.getenv("MEDIA_STT_MODEL", DEFAULT_STT_MODEL),
        )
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
