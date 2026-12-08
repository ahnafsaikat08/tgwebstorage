import base64
import hashlib
import hmac
import json
import logging
import os
import re
import tempfile
import time
from contextlib import asynccontextmanager
from typing import Any, AsyncGenerator, Optional
from urllib.parse import quote, unquote, urlparse

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel
from pyrogram import Client
from pyrogram.errors import (
    AuthKeyUnregistered,
    ChannelInvalid,
    ChannelPrivate,
    ChatWriteForbidden,
    FloodWait,
    MessageDeleteForbidden,
    MessageIdInvalid,
    PeerIdInvalid,
    RPCError,
    SessionExpired,
    SessionRevoked,
    UserDeactivatedBan,
)
from pyrogram.types import Message

load_dotenv(".env.local")
load_dotenv(".env")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("pyrogram-worker")

MAX_PYROGRAM_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024  # 2 GB
CHUNK_READ_SIZE = 1024 * 1024  # 1 MB


def _require_env(name: str) -> str:
    val = os.getenv(name, "").strip()
    if not val:
        raise RuntimeError(f"Missing required environment variable: {name}")
    return val


def _parse_int_env(name: str) -> int:
    raw = _require_env(name)
    try:
        return int(raw)
    except ValueError as exc:
        raise RuntimeError(
            f"Environment variable {name} must be an integer, got: {raw}"
        ) from exc


API_ID = _parse_int_env("API_ID")
API_HASH = _require_env("API_HASH")
STRING_SESSION = _require_env("STRING_SESSION")
CHANNEL_ID = _parse_int_env("CHANNEL_ID")
INTERNAL_API_KEY = _require_env("INTERNAL_API_KEY")

raw_origins = os.getenv("ALLOWED_ORIGINS", "*").strip()
ALLOWED_ORIGINS = (
    ["*"]
    if raw_origins == "*" or not raw_origins
    else [o.strip() for o in raw_origins.split(",") if o.strip()]
)

tg_client: Optional[Client] = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global tg_client
    client = Client(
        name="tgwebstorage_worker",
        api_id=API_ID,
        api_hash=API_HASH,
        session_string=STRING_SESSION,
        in_memory=True,
        no_updates=True,
    )
    await client.start()
    tg_client = client
    logger.info("Pyrogram client started for channel %s", CHANNEL_ID)
    try:
        yield
    finally:
        await client.stop()
        tg_client = None


app = FastAPI(title="TGWebStorage Pyrogram Worker", version="1.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "Content-Length", "Content-Type"],
)


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def verify_signed_token(token: str, expected_action: str) -> dict[str, Any]:
    parts = token.split(".")
    if len(parts) != 2:
        raise HTTPException(status_code=401, detail="Malformed signed token.")
    payload_b64, sig_b64 = parts

    expected_sig = _b64url_encode(
        hmac.new(
            INTERNAL_API_KEY.encode("utf-8"),
            payload_b64.encode("utf-8"),
            hashlib.sha256,
        ).digest()
    )
    if not hmac.compare_digest(sig_b64, expected_sig):
        raise HTTPException(status_code=401, detail="Invalid token signature.")

    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Invalid token payload.") from exc

    if payload.get("action") != expected_action:
        raise HTTPException(status_code=403, detail="Token action mismatch.")

    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or exp < time.time():
        raise HTTPException(status_code=401, detail="Signed token has expired.")

    return payload


def verify_api_key(x_api_key: Optional[str] = Header(default=None)) -> None:
    if not x_api_key or not hmac.compare_digest(x_api_key, INTERNAL_API_KEY):
        raise HTTPException(status_code=401, detail="Invalid or missing x-api-key.")


def verify_upload_auth(
    x_api_key: Optional[str] = Header(default=None),
    x_upload_token: Optional[str] = Header(default=None),
    token: Optional[str] = Query(default=None),
) -> None:
    if x_api_key and hmac.compare_digest(x_api_key, INTERNAL_API_KEY):
        return
    signed = x_upload_token or token
    if signed:
        verify_signed_token(signed, "upload")
        return
    raise HTTPException(status_code=401, detail="Missing upload authorization.")


def verify_download_auth(
    chat_id: str,
    message_id: int,
    x_api_key: Optional[str] = Header(default=None),
    token: Optional[str] = Query(default=None),
) -> Optional[dict[str, Any]]:
    if x_api_key and hmac.compare_digest(x_api_key, INTERNAL_API_KEY):
        return None
    if token:
        payload = verify_signed_token(token, "download")
        if str(payload.get("chat_id")) != str(chat_id) or int(
            payload.get("message_id", -1)
        ) != int(message_id):
            raise HTTPException(status_code=403, detail="Token target mismatch.")
        return payload
    raise HTTPException(status_code=401, detail="Missing download authorization.")


def get_client() -> Client:
    if tg_client is None or not tg_client.is_connected:
        raise HTTPException(status_code=503, detail="Pyrogram client is not connected.")
    return tg_client


def map_pyrogram_error(exc: Exception) -> JSONResponse:
    if isinstance(exc, FloodWait):
        wait_seconds = int(getattr(exc, "value", 5) or 5)
        return JSONResponse(
            status_code=429,
            content={
                "error": f"Telegram rate limit hit (FloodWait). Retry after {wait_seconds}s.",
                "code": "TELEGRAM_FLOOD_WAIT",
                "retryAfter": wait_seconds,
            },
        )
    if isinstance(
        exc, (AuthKeyUnregistered, SessionRevoked, SessionExpired, UserDeactivatedBan)
    ):
        return JSONResponse(
            status_code=401,
            content={
                "error": "Pyrogram STRING_SESSION is invalid, expired, or revoked. Regenerate it.",
                "code": "PYROGRAM_INVALID_SESSION",
            },
        )
    if isinstance(
        exc, (ChatWriteForbidden, ChannelPrivate, ChannelInvalid, PeerIdInvalid)
    ):
        return JSONResponse(
            status_code=403,
            content={
                "error": "Pyrogram account lacks access or admin permissions in CHANNEL_ID.",
                "code": "TELEGRAM_CHANNEL_PERMISSION",
            },
        )
    if isinstance(exc, RPCError):
        return JSONResponse(
            status_code=502,
            content={
                "error": f"Telegram MTProto error: {exc}",
                "code": "PYROGRAM_RPC_ERROR",
            },
        )
    return JSONResponse(
        status_code=500,
        content={
            "error": str(exc) or "Internal Pyrogram worker error.",
            "code": "PYROGRAM_INTERNAL_ERROR",
        },
    )


def extract_media_meta(
    message: Message,
) -> tuple[Optional[str], Optional[str], Optional[int], Optional[str]]:
    for attr in (
        "document",
        "video",
        "audio",
        "animation",
        "voice",
        "video_note",
        "sticker",
    ):
        media = getattr(message, attr, None)
        if media is not None:
            return (
                getattr(media, "file_id", None),
                getattr(media, "mime_type", None),
                getattr(media, "file_size", None),
                getattr(media, "file_name", None),
            )
    if message.photo:
        return (
            message.photo.file_id,
            "image/jpeg",
            getattr(message.photo, "file_size", None),
            "photo.jpg",
        )
    return None, None, None, None


def build_content_disposition(file_name: str, is_download: bool) -> str:
    disposition = "attachment" if is_download else "inline"
    ascii_name = "".join(
        "_" if ord(ch) < 32 or ord(ch) > 126 or ch in '"\\' else ch
        for ch in file_name
    )
    utf8_name = quote(file_name, safe="")
    return f'{disposition}; filename="{ascii_name}"; filename*=UTF-8\'\'{utf8_name}'


class UploadUrlRequest(BaseModel):
    url: str
    file_name: Optional[str] = None


def _extract_filename_from_response(
    url: str, headers: httpx.Headers, override_name: Optional[str]
) -> str:
    if override_name and override_name.strip():
        return os.path.basename(override_name.strip()) or "remote_file"

    cd = headers.get("content-disposition", "")
    if cd:
        match_utf8 = re.search(r"filename\*\s*=\s*UTF-8''([^;]+)", cd, re.IGNORECASE)
        if match_utf8:
            decoded = unquote(match_utf8.group(1)).strip().strip('"')
            if decoded:
                return os.path.basename(decoded)
        match_plain = re.search(r'filename\s*=\s*"?([^";]+)"?', cd, re.IGNORECASE)
        if match_plain:
            cleaned = match_plain.group(1).strip()
            if cleaned:
                return os.path.basename(cleaned)

    parsed_path = unquote(urlparse(url).path or "")
    base = os.path.basename(parsed_path.rstrip("/"))
    return base or "remote_file"


@app.get("/")
async def root():
    connected = tg_client is not None and bool(tg_client.is_connected)
    return {
        "status": "ok",
        "service": "tgwebstorage-pyrogram-worker",
        "pyrogram_connected": connected,
    }


@app.get("/health")
async def health():
    connected = tg_client is not None and bool(tg_client.is_connected)
    return {"ok": connected, "channel_id": CHANNEL_ID}


@app.post("/upload", dependencies=[Depends(verify_upload_auth)])
async def upload_file(file: UploadFile = File(...)):
    client = get_client()
    file_name = file.filename or "unnamed"
    mime_type = file.content_type or "application/octet-stream"
    temp_path: Optional[str] = None
    total_size = 0

    try:
        suffix = os.path.splitext(file_name)[1]
        fd, temp_path = tempfile.mkstemp(prefix="tg_up_", suffix=suffix)
        with os.fdopen(fd, "wb") as tmp:
            while True:
                chunk = await file.read(CHUNK_READ_SIZE)
                if not chunk:
                    break
                total_size += len(chunk)
                if total_size > MAX_PYROGRAM_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail=f'File "{file_name}" exceeds the 2 GB Pyrogram MTProto upload limit.',
                    )
                tmp.write(chunk)

        if total_size == 0:
            raise HTTPException(
                status_code=400, detail="Cannot upload an empty (0 byte) file."
            )

        sent: Message = await client.send_document(
            chat_id=CHANNEL_ID,
            document=temp_path,
            file_name=file_name,
            force_document=True,
        )

        file_id, detected_mime, detected_size, _ = extract_media_meta(sent)
        logger.info(
            "Uploaded %s (%s bytes) -> msg #%s",
            file_name,
            detected_size or total_size,
            sent.id,
        )

        return {
            "chat_id": str(CHANNEL_ID),
            "message_id": sent.id,
            "file_id": file_id,
            "file_name": file_name,
            "mime_type": mime_type
            if mime_type != "application/octet-stream"
            else (detected_mime or mime_type),
            "file_size": detected_size or total_size,
        }
    except HTTPException as exc:
        logger.warning("Upload HTTPException (%s): %s", exc.status_code, exc.detail)
        raise
    except Exception as exc:
        logger.exception("Upload failed for %s", file_name)
        return map_pyrogram_error(exc)
    finally:
        await file.close()
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                pass


@app.post("/upload-url", dependencies=[Depends(verify_api_key)])
async def upload_from_url(body: UploadUrlRequest):
    client = get_client()
    raw_url = body.url.strip()
    parsed = urlparse(raw_url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HTTPException(status_code=400, detail="Invalid HTTP/HTTPS URL.")

    temp_path: Optional[str] = None
    total_size = 0
    file_name = "remote_file"

    try:
        timeout = httpx.Timeout(connect=20.0, read=120.0, write=120.0, pool=20.0)
        async with httpx.AsyncClient(follow_redirects=True, timeout=timeout) as http:
            async with http.stream("GET", raw_url) as resp:
                if resp.status_code >= 400:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Remote URL returned HTTP {resp.status_code}.",
                    )

                content_length_raw = resp.headers.get("content-length")
                if content_length_raw and content_length_raw.isdigit():
                    if int(content_length_raw) > MAX_PYROGRAM_UPLOAD_BYTES:
                        raise HTTPException(
                            status_code=413,
                            detail="Remote file exceeds the 2 GB Pyrogram MTProto upload limit.",
                        )

                file_name = _extract_filename_from_response(
                    str(resp.url), resp.headers, body.file_name
                )
                mime_type = (
                    resp.headers.get("content-type", "application/octet-stream")
                    .split(";")[0]
                    .strip()
                    or "application/octet-stream"
                )

                suffix = os.path.splitext(file_name)[1]
                fd, temp_path = tempfile.mkstemp(prefix="tg_url_", suffix=suffix)
                with os.fdopen(fd, "wb") as tmp:
                    async for chunk in resp.aiter_bytes(CHUNK_READ_SIZE):
                        if not chunk:
                            continue
                        total_size += len(chunk)
                        if total_size > MAX_PYROGRAM_UPLOAD_BYTES:
                            raise HTTPException(
                                status_code=413,
                                detail=f'File "{file_name}" exceeds the 2 GB Pyrogram MTProto upload limit.',
                            )
                        tmp.write(chunk)

        if total_size == 0:
            raise HTTPException(
                status_code=400, detail="Remote URL returned an empty (0 byte) file."
            )

        sent: Message = await client.send_document(
            chat_id=CHANNEL_ID,
            document=temp_path,
            file_name=file_name,
            force_document=True,
        )

        file_id, detected_mime, detected_size, _ = extract_media_meta(sent)
        logger.info(
            "Uploaded from URL %s (%s bytes) -> msg #%s",
            file_name,
            detected_size or total_size,
            sent.id,
        )

        return {
            "chat_id": str(CHANNEL_ID),
            "message_id": sent.id,
            "file_id": file_id,
            "file_name": file_name,
            "mime_type": mime_type
            if mime_type != "application/octet-stream"
            else (detected_mime or mime_type),
            "file_size": detected_size or total_size,
        }
    except HTTPException as exc:
        logger.warning("URL upload HTTPException (%s): %s", exc.status_code, exc.detail)
        raise
    except httpx.HTTPError as exc:
        logger.warning("Remote URL fetch failed for %s: %s", raw_url, exc)
        raise HTTPException(
            status_code=502,
            detail=f"Failed to fetch remote URL: {exc}",
        ) from exc
    except Exception as exc:
        logger.exception("URL upload failed for %s", raw_url)
        return map_pyrogram_error(exc)
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                pass


@app.get("/download/{chat_id}/{message_id}")
async def download_file(
    chat_id: str,
    message_id: int,
    token_payload: Optional[dict[str, Any]] = Depends(verify_download_auth),
):
    client = get_client()
    try:
        parsed_chat_id = int(chat_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid chat_id.") from exc

    try:
        message = await client.get_messages(
            chat_id=parsed_chat_id, message_ids=message_id
        )
        if not message or getattr(message, "empty", False) or not message.media:
            raise HTTPException(
                status_code=404, detail="Media message not found in Telegram channel."
            )

        _, mime_type, file_size, media_name = extract_media_meta(message)

        async def media_stream() -> AsyncGenerator[bytes, None]:
            async for chunk in client.stream_media(message):
                yield bytes(chunk)

        headers: dict[str, str] = {"Cache-Control": "no-store"}
        if file_size is not None and file_size > 0:
            headers["Content-Length"] = str(file_size)

        if token_payload:
            file_name = str(token_payload.get("file_name") or media_name or "download")
            is_download = bool(token_payload.get("download", False))
            headers["Content-Disposition"] = build_content_disposition(
                file_name, is_download
            )

        resolved_mime = (
            (token_payload.get("mime_type") if token_payload else None)
            or mime_type
            or "application/octet-stream"
        )

        return StreamingResponse(
            media_stream(),
            media_type=str(resolved_mime),
            headers=headers,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Download failed for %s/%s", chat_id, message_id)
        return map_pyrogram_error(exc)


@app.delete("/messages/{chat_id}/{message_id}", dependencies=[Depends(verify_api_key)])
async def delete_message(chat_id: str, message_id: int):
    client = get_client()
    try:
        parsed_chat_id = int(chat_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid chat_id.") from exc

    try:
        deleted_count = await client.delete_messages(
            chat_id=parsed_chat_id,
            message_ids=[message_id],
        )
        return {
            "deletedInTelegram": bool(deleted_count),
            "alreadyMissing": not bool(deleted_count),
        }
    except (MessageIdInvalid, MessageDeleteForbidden):
        return {
            "deletedInTelegram": False,
            "alreadyMissing": True,
        }
    except Exception as exc:
        logger.exception("Delete failed for %s/%s", chat_id, message_id)
        return map_pyrogram_error(exc)


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("HOST", "0.0.0.0")
    port = int(os.getenv("PORT", "8001"))
    uvicorn.run("main:app", host=host, port=port, reload=False)
