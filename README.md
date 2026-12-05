# TG Cloud Storage

A full-stack test web application using a **Telegram Private Channel** as the file storage backend and **MongoDB** (via Mongoose) to index file metadata (`storage_engine`, `chat_id`, `file_id`, `message_id`, `file_name`, `mime_type`, `file_size`, `uploaded_at`).

Supports two storage engines:
- **Bot API (`bot_api`)**: Fast standard HTTP Bot API for files up to `50 MB` upload / `20 MB` download.
- **Pyrogram MTProto (`pyrogram`)**: Optional Python FastAPI + Pyrogram microservice for large files up to **`2 GB`** upload and streaming download.

All Telegram credentials (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHANNEL_ID`, `API_ID`, `API_HASH`, `STRING_SESSION`, `INTERNAL_API_KEY`) stay strictly on the server.

## Features

- **Dual-Engine Upload Routing (`POST /api/files`):**
  - Files `<= PYROGRAM_THRESHOLD_BYTES` (default 20 MB) upload via Bot API `sendDocument`.
  - Files `> PYROGRAM_THRESHOLD_BYTES` (up to 2 GB) stream directly from Next.js to `pyrogram-worker` without buffering 2 GB in Node.js memory.
  - Automatic rollback deletes orphan Telegram messages if MongoDB persistence fails.
- **File Dashboard:** Search by filename (regex-escaped), filter by category (`image`, `video`, `document`, `archive`, `other`), and inspect `Bot API` / `Pyrogram` engine badges + `message_id` / `file_id` refs.
- **Fresh Streaming Endpoint (`GET /api/files/[id]/download`):**
  - `bot_api`: resolves a fresh `file_path` via `getFile` and streams from Telegram.
  - `pyrogram`: streams chunks via `client.stream_media(message)` from `pyrogram-worker` with `Content-Type`, `Content-Disposition`, and `Content-Length`.
- **Synchronized Deletion (`DELETE /api/files/[id]`):** Dispatches deletion to `pyrogram-worker` or Bot API based on `storage_engine` and removes the MongoDB record (handles already-deleted Telegram messages gracefully).

## Storage Limits

- **Bot API only:** `50 MB` upload / `20 MB` download (`getFile`).
- **Bot API + Pyrogram Worker:** `2 GB` upload & streaming download (standard Telegram MTProto limit; up to 4 GB with Telegram Premium accounts).

---

## Setup Guide

### 1. Telegram Bot & Private Channel (Bot API)
1. Message **`@BotFather`** on Telegram, send `/newbot`, and copy `TELEGRAM_BOT_TOKEN`.
2. Create a **Private Channel** and add your bot as **Administrator** with **Post Messages** and **Delete Messages** permissions.
3. Post a test message in the channel and visit `https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getUpdates` (or forward a post to `@getidsbot`) to find your `-100...` `TELEGRAM_CHANNEL_ID`.

### 2. Next.js App Configuration
```bash
cp .env.example .env.local
npm install
```

Edit `.env.local`:
```env
MONGODB_URI=mongodb://127.0.0.1:27017/tgwebstorage
TELEGRAM_BOT_TOKEN=123456789:ABCDEF_your_bot_token_here
TELEGRAM_CHANNEL_ID=-1001234567890

# Optional Pyrogram Worker (enable for 2 GB support)
PYROGRAM_WORKER_URL=http://127.0.0.1:8001
PYROGRAM_INTERNAL_API_KEY=change_me_to_a_strong_random_secret
PYROGRAM_THRESHOLD_BYTES=20971520
```

### 3. Pyrogram Worker Setup (Optional, for >20 MB up to 2 GB)
1. Get `API_ID` and `API_HASH` from [https://my.telegram.org](https://my.telegram.org).
2. Ensure that Telegram user account is a member/admin of the same private channel with post and delete permissions.
3. Install Python dependencies and generate a `STRING_SESSION`:
   ```bash
   cd pyrogram-worker
   python -m venv .venv
   # Windows PowerShell: .venv\Scripts\Activate.ps1
   # Linux/macOS: source .venv/bin/activate
   pip install -r requirements.txt
   python generate_session.py
   ```
4. Copy `pyrogram-worker/.env.example` to `pyrogram-worker/.env` and fill in `API_ID`, `API_HASH`, `STRING_SESSION`, `CHANNEL_ID`, and the same `INTERNAL_API_KEY` used in `.env.local`.

### 4. Run Locally

Terminal 1 (Pyrogram Worker):
```bash
cd pyrogram-worker
uvicorn main:app --host 127.0.0.1 --port 8001
```

Terminal 2 (Next.js App):
```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).
