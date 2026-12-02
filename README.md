# TG Cloud Storage

A full-stack test web application using a **Telegram Private Channel** as the file storage backend and **MongoDB** (via Mongoose) to index file metadata (`file_id`, `message_id`, `file_name`, `mime_type`, `file_size`, `uploaded_at`).

All Telegram Bot API calls (`sendDocument`, `getFile`, `deleteMessage`) run strictly on the Next.js server. `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHANNEL_ID` are never exposed to the browser.

## Features

- **Drag-and-Drop Multi-File Upload:** Real-time per-file XHR upload progress, automatic rollback of orphan Telegram messages if MongoDB persistence fails.
- **File Dashboard:** Search by filename (regex-escaped), filter by category (`image`, `video`, `document`, `archive`, `other`), and view Telegram `message_id` / `file_id` badges.
- **Fresh Streaming Endpoint (`/api/files/[id]/download`):** Resolves a fresh `file_path` via `getFile` on each request and streams bytes from Telegram with `Content-Type`, `Content-Disposition` (`inline` or `attachment`), and `Content-Length`.
- **Inline Preview & Copy Link:** Preview images, video, audio, PDFs, and text/JSON files directly in a modal, or copy direct download links.
- **Synchronized Deletion (`/api/files/[id]`):** Deletes the message in the Telegram channel and removes the metadata record in MongoDB (gracefully handles messages already deleted manually in Telegram).

## Telegram Bot API Limits

- **Upload limit:** `50 MB` per file (`sendDocument` standard Bot API limit).
- **Download / Stream limit:** `20 MB` per file (`getFile` standard Bot API limit). Files between 20 MB and 50 MB can be uploaded and indexed, but direct Bot API download/preview is blocked by Telegram unless you run a self-hosted Local Bot API server.

## Setup Guide

### 1. Create a Telegram Bot
1. Open Telegram and message **`@BotFather`**.
2. Send `/newbot`, choose a name and username.
3. Copy the **Bot Token** (looks like `123456789:ABCDEF...`) for `TELEGRAM_BOT_TOKEN`.

### 2. Create a Private Channel & Add Bot as Admin
1. In Telegram, create a new **Private Channel**.
2. Open **Channel Info → Administrators → Add Administrator**.
3. Search for your bot by username and add it with at least:
   - **Post Messages**
   - **Delete Messages** (of others / channel posts)

### 3. Get the `-100...` Channel ID
1. Post any temporary test message inside your private channel.
2. Open this URL in your browser (replace `<YOUR_BOT_TOKEN>`):
   ```text
   https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getUpdates
   ```
   *(Alternatively, forward any message from the private channel to `@userinfobot` or `@getidsbot`.)*
3. Look for `"chat": { "id": -1001234567890, "type": "channel" }`.
4. Copy that negative `-100...` number for `TELEGRAM_CHANNEL_ID`.

### 4. Configure Environment Variables
Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

Fill in `.env.local`:
```env
MONGODB_URI=mongodb://127.0.0.1:27017/tgwebstorage
TELEGRAM_BOT_TOKEN=123456789:ABCDEF_your_bot_token_here
TELEGRAM_CHANNEL_ID=-1001234567890
```

### 5. Install & Run Locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).
