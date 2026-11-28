import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from supabase import create_client

from connections.routes import router as connections_router
from media.router import router
from wordhunt.routes import router as wordhunt_router
from wordle.routes import router as wordle_router


@asynccontextmanager
async def lifespan(application: FastAPI):
    url = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_SERVICE_KEY")
    application.state.media_supabase = create_client(url, key) if url and key else None
    yield


app = FastAPI(title="Dummi", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        origin.strip()
        for origin in os.getenv(
            "MEDIA_WEB_ORIGINS", "http://127.0.0.1:8080,http://localhost:8080"
        ).split(",")
        if origin.strip()
    ],
    allow_methods=["GET", "POST", "DELETE", "PATCH", "PUT", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
app.include_router(router, prefix="/api/media")
app.include_router(connections_router, prefix="/connections")
app.include_router(wordhunt_router, prefix="/wordhunt")
app.include_router(wordle_router, prefix="/wordle")


@app.get("/health")
def health():
    return {"status": "ok"}
