"""Pluggable text-embedding and caption-translation providers.

Both providers default to OpenAI-compatible HTTP endpoints and are configured
through environment variables. The router prefers providers injected onto
``app.state`` (mirroring ``media_blob_store``); otherwise it builds them from
the environment via ``from_env``. Embeddings degrade gracefully to keyword
search when no API key is configured, while translation raises a clear error
so the API can respond with 503.
"""

import json
import os
from typing import Any

import httpx

DEFAULT_EMBEDDING_BASE_URL = "https://api.openai.com/v1"
DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small"
DEFAULT_TRANSLATION_BASE_URL = "https://api.openai.com/v1"
DEFAULT_TRANSLATION_MODEL = "gpt-4o-mini"


class ProviderNotConfiguredError(RuntimeError):
    """A provider was asked to do work without the required API key."""


class EmbeddingProvider:
    """OpenAI-compatible text embeddings."""

    def __init__(
        self,
        *,
        api_key: str | None,
        base_url: str = DEFAULT_EMBEDDING_BASE_URL,
        model: str = DEFAULT_EMBEDDING_MODEL,
        client: httpx.Client | None = None,
    ):
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.model = model
        self._client = client

    @property
    def client(self) -> httpx.Client:
        if self._client is None:
            self._client = httpx.Client()
        return self._client

    @property
    def configured(self) -> bool:
        return bool(self.api_key)

    def embed(self, text: str) -> list[float] | None:
        if not self.configured:
            return None
        response = self.client.post(
            f"{self.base_url}/embeddings",
            headers={"Authorization": f"Bearer {self.api_key}"},
            json={"input": text, "model": self.model},
        )
        response.raise_for_status()
        data = response.json()
        return data["data"][0]["embedding"]

    @classmethod
    def from_env(cls, client: httpx.Client | None = None) -> "EmbeddingProvider":
        return cls(
            api_key=os.getenv("MEDIA_EMBEDDING_API_KEY"),
            base_url=os.getenv("MEDIA_EMBEDDING_BASE_URL", DEFAULT_EMBEDDING_BASE_URL),
            model=os.getenv("MEDIA_EMBEDDING_MODEL", DEFAULT_EMBEDDING_MODEL),
            client=client,
        )


class TranslationProvider:
    """OpenAI-compatible caption translation via a single JSON chat call."""

    def __init__(
        self,
        *,
        api_key: str | None,
        base_url: str = DEFAULT_TRANSLATION_BASE_URL,
        model: str = DEFAULT_TRANSLATION_MODEL,
        client: httpx.Client | None = None,
    ):
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.model = model
        self._client = client

    @property
    def client(self) -> httpx.Client:
        if self._client is None:
            self._client = httpx.Client()
        return self._client

    @property
    def configured(self) -> bool:
        return bool(self.api_key)

    def translate_cues(self, cues: list[dict], target_language: str) -> list[dict]:
        """Translate a full cue list in one call, preserving index and timing.

        Each cue keeps its ``start_ms``/``end_ms``/``speaker``; only ``text``
        is replaced with the translation for ``target_language``.
        """
        if not self.configured:
            raise ProviderNotConfiguredError(
                "Translation is not configured; set MEDIA_TRANSLATE_API_KEY "
                "(or MEDIA_EMBEDDING_API_KEY)"
            )
        indexed = [
            {
                "index": index,
                "start_ms": cue["start_ms"],
                "end_ms": cue["end_ms"],
                "speaker": cue.get("speaker"),
                "text": cue["text"],
            }
            for index, cue in enumerate(cues)
        ]
        response = self.client.post(
            f"{self.base_url}/chat/completions",
            headers={"Authorization": f"Bearer {self.api_key}"},
            json={
                "model": self.model,
                "response_format": {"type": "json_object"},
                "messages": [
                    {
                        "role": "system",
                        "content": (
                            "You translate subtitle cues. Return only a JSON "
                            "object with a \"translations\" array of "
                            "{\"index\": <int>, \"text\": \"<translation>\"} "
                            "preserving the exact order and indices of the "
                            "input cues."
                        ),
                    },
                    {
                        "role": "user",
                        "content": json.dumps(
                            {
                                "target_language": target_language,
                                "cues": indexed,
                            },
                            ensure_ascii=False,
                        ),
                    },
                ],
            },
        )
        response.raise_for_status()
        data = response.json()
        content = data["choices"][0]["message"]["content"]
        try:
            decoded: dict[str, Any] = json.loads(content)
            translations = decoded["translations"]
        except (KeyError, ValueError, TypeError) as exc:
            raise RuntimeError("Translation provider returned malformed JSON") from exc

        by_index = {item["index"]: item for item in translations}
        translated: list[dict] = []
        for index, cue in enumerate(cues):
            item = by_index.get(index)
            if item is None:
                raise RuntimeError(
                    "Translation provider dropped a cue "
                    f"(missing index {index})"
                )
            copy = dict(cue)
            copy["text"] = item["text"]
            translated.append(copy)
        return translated

    @classmethod
    def from_env(cls, client: httpx.Client | None = None) -> "TranslationProvider":
        api_key = os.getenv("MEDIA_TRANSLATE_API_KEY") or os.getenv(
            "MEDIA_EMBEDDING_API_KEY"
        )
        return cls(
            api_key=api_key,
            base_url=os.getenv(
                "MEDIA_TRANSLATE_BASE_URL", DEFAULT_TRANSLATION_BASE_URL
            ),
            model=os.getenv("MEDIA_TRANSLATE_MODEL", DEFAULT_TRANSLATION_MODEL),
            client=client,
        )