from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import jwt
import pytest

import supabase_auth
from supabase_auth import AuthVerificationError, verify_supabase_token


def test_verify_hs256_token_locally_with_secret(monkeypatch):
    user_id = uuid4()
    secret = "super-secret-jwt-key-at-least-32-bytes"
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_JWT_SECRET", secret)

    token = jwt.encode(
        {
            "sub": str(user_id),
            "aud": "authenticated",
            "iss": "https://example.supabase.co/auth/v1",
            "exp": datetime.now(UTC) + timedelta(minutes=5),
        },
        secret,
        algorithm="HS256",
    )

    assert verify_supabase_token(token) == user_id


def test_verify_hs256_token_rejects_wrong_secret(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "correct-secret-key-at-least-32-bytes")

    token = jwt.encode(
        {
            "sub": str(uuid4()),
            "aud": "authenticated",
            "iss": "https://example.supabase.co/auth/v1",
            "exp": datetime.now(UTC) + timedelta(minutes=5),
        },
        "wrong-secret-key-at-least-32-bytes",
        algorithm="HS256",
    )

    with pytest.raises(AuthVerificationError):
        verify_supabase_token(token)


def test_verify_hs256_falls_back_to_auth_api_when_secret_unset(monkeypatch):
    user_id = uuid4()
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.delenv("SUPABASE_JWT_SECRET", raising=False)
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-key")

    token = jwt.encode(
        {"sub": str(user_id), "aud": "authenticated"},
        "ignored-by-fallback",
        algorithm="HS256",
    )

    def fake_get(url, *, headers, timeout):
        assert url == "https://example.supabase.co/auth/v1/user"
        assert headers["apikey"] == "anon-key"
        assert headers["Authorization"] == f"Bearer {token}"
        return httpx.Response(200, json={"id": str(user_id)})

    monkeypatch.setattr(supabase_auth.httpx, "get", fake_get)
    assert verify_supabase_token(token) == user_id


def test_verify_rejects_non_ascii_and_malformed_tokens(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    for bad in ("", "not-a-jwt", "Bearer \xff"):
        with pytest.raises(AuthVerificationError):
            verify_supabase_token(bad)
