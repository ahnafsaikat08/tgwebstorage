# TG Cloud Storage (Pyrogram MTProto + MongoDB)

A full-stack cloud file storage web application using a **Telegram Private Channel** via **Python Pyrogram (MTProto)** for up to **2 GB** file storage and **MongoDB** (via Mongoose) for metadata indexing.

Next.js never buffers file bytes on upload or download — the browser uploads directly to `pyrogram-worker` using short-lived HMAC-SHA256 signed tokens, and downloads redirect (`307`) to signed worker stream URLs.

## Architecture

- **Next.js App Router (`src/`):** UI dashboard, MongoDB metadata CRUD (`/api/files`, `/api/files/presign`, `/api/files/complete`, `/api/files/[id]`, `/api/files/[id]/download`), and HMAC token signing.
- **Python Pyrogram Worker (`pyrogram-worker/`):** FastAPI + Pyrogram MTProto service handling uploads (up to 2 GB), streaming downloads (`client.stream_media`), and message deletions.

## Setup

### 1. Pyrogram Worker (`pyrogram-worker/`)
1. Get `API_ID` and `API_HASH` from [https://my.telegram.org](https://my.telegram.org).
2. Create a **Private Channel** in Telegram and ensure your user account is an admin with post & delete permissions.
3. Generate `STRING_SESSION`:
   ```bash
   cd pyrogram-worker
   python -m venv .venv
   # Windows PowerShell: .venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   python generate_session.py
   ```
4. Copy `pyrogram-worker/.env.example` to `pyrogram-worker/.env` and set `API_ID`, `API_HASH`, `STRING_SESSION`, `CHANNEL_ID` (`-100...`), `INTERNAL_API_KEY`, and `ALLOWED_ORIGINS`.
5. Run locally:
   ```bash
   uvicorn main:app --host 0.0.0.0 --port 8001
   ```

### 2. Next.js App
```bash
cp .env.example .env.local
npm install
npm run dev
```

Set in `.env.local`:
```env
MONGODB_URI=mongodb://127.0.0.1:27017/tgwebstorage
PYROGRAM_WORKER_URL=http://127.0.0.1:8001
PYROGRAM_INTERNAL_API_KEY=change_me_to_a_strong_random_secret
```

## Deploying Next.js on Render (512 MB Free Tier)
- **Build Command:** `npm install && npm run build`
- **Start Command:** `npm run start`
- **Environment Variables:**
  - `NODE_OPTIONS=--max-old-space-size=384` *(prevents Node/Next.js from exceeding Render's 512 MB RAM limit during build & runtime)*
  - `MONGODB_URI`
  - `PYROGRAM_WORKER_URL` *(your Render Python worker URL, e.g. `https://your-worker.onrender.com`)*
  - `PYROGRAM_INTERNAL_API_KEY` *(must match `INTERNAL_API_KEY` on the worker)*
