# ☁️ TG Cloud Storage (Pyrogram MTProto + MongoDB)

📦 Monorepo with two services:
- 🌐 **`web/`** — Next.js App Router frontend + MongoDB metadata API + HMAC token signer.
- 🐍 **`pyrogram-worker/`** — Python FastAPI + Pyrogram MTProto backend (up to **2 GB** upload & streaming download).

⚡ Next.js never buffers file bytes — the browser uploads directly to `pyrogram-worker` using short-lived HMAC-SHA256 tokens, and downloads redirect (`307`) to signed worker stream URLs.

## ✨ Features

- 📤 **Direct Multi-File Upload (up to 2 GB):** Drag-and-drop or file picker with per-file progress bars, single/all upload cancellation with confirmation.
- 🔗 **Upload from Direct URL:** Paste any `http://` or `https://` file link (with optional custom filename) — `pyrogram-worker` streams the remote file directly into Telegram (with SSRF protection & 2 GB cap).
- 🔍 **Search & Category Filters:** Filter files by filename or category (`image`, `video`, `document`, `archive`, `other`).
- 👁️ **Preview, Download & Copy Link:** Inline preview modal, clean `/api/files/[id]/download` URLs, and one-click link copying.
- 🗑️ **Synchronized Deletion:** Confirmation dialog removes messages from both Telegram and MongoDB.
- 🔐 **Single-User Auth:** Environment-configured login (`AUTH_USERNAME` / `AUTH_PASSWORD`) with HMAC-signed `HttpOnly` session cookies and logout confirmation.

## 📁 Folder Structure

```text
D:\tgwebstorage\
├── .gitignore
├── README.md
├── web/                  # 🌐 Next.js App Router + TypeScript + Mongoose
└── pyrogram-worker/      # 🐍 Python FastAPI + Pyrogram MTProto worker
```

## 🛠️ Setup

### 1. 🐍 Pyrogram Worker (`pyrogram-worker/`)
1. 🔑 Get `API_ID` and `API_HASH` from [https://my.telegram.org](https://my.telegram.org).
2. 🔒 Create a **Private Channel** in Telegram and ensure your user account is an admin with post & delete permissions.
3. 🪪 Generate `STRING_SESSION`:
   ```bash
   cd pyrogram-worker
   python -m venv .venv
   # Windows PowerShell: .venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   python generate_session.py
   ```
4. ⚙️ Copy `pyrogram-worker/.env.example` to `pyrogram-worker/.env` and set `API_ID`, `API_HASH`, `STRING_SESSION`, `CHANNEL_ID` (`-100...`), `INTERNAL_API_KEY`, and `ALLOWED_ORIGINS`.
5. ▶️ Run locally:
   ```bash
   uvicorn main:app --host 0.0.0.0 --port 8001
   ```

### 2. 🌐 Next.js Web App (`web/`)
```bash
cd web
cp .env.example .env.local
npm install
npm run dev
```

⚙️ Set in `web/.env.local`:
```env
MONGODB_URI=mongodb://127.0.0.1:27017/tgwebstorage
PYROGRAM_WORKER_URL=http://127.0.0.1:8001
PYROGRAM_INTERNAL_API_KEY=change_me_to_a_strong_random_secret
AUTH_USERNAME=admin
AUTH_PASSWORD=change_me_strong_password
AUTH_SECRET=change_me_to_another_random_secret
```

## 🚀 Deploying on Render

### 🐍 Service 1: `pyrogram-worker` (Python Web Service)
- 📂 **Root Directory:** `pyrogram-worker`
- 🔨 **Build Command:** `pip install -r requirements.txt`
- ▶️ **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT`

### 🌐 Service 2: `web` (Next.js Web Service, 512 MB Free Tier)
- 📂 **Root Directory:** `web`
- 🔨 **Build Command:** `npm install && npm run build`
- ▶️ **Start Command:** `npm run start`
- 🔐 **Environment Variables:**
  - `NODE_OPTIONS=--max-old-space-size=384` *(🧠 keeps Next.js under Render's 512 MB RAM limit)*
  - `MONGODB_URI`
  - `PYROGRAM_WORKER_URL` *(e.g. `https://your-worker.onrender.com`)*
  - `PYROGRAM_INTERNAL_API_KEY` *(must match `INTERNAL_API_KEY` on `pyrogram-worker`)*
  - `AUTH_USERNAME`
  - `AUTH_PASSWORD`
  - `AUTH_SECRET` *(optional; falls back to `PYROGRAM_INTERNAL_API_KEY`)*
