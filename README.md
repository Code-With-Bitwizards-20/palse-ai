# PulseCut AI — Long Video to Shorts Studio

<div align="center">
  <img src="apps/web/public/favicon.svg" width="80" alt="PulseCut Logo" />
  <h3>Turn Long Videos Into Scroll-Stopping Shorts — Powered by Cloud AI</h3>
  <p>
    <a href="https://palse-ai-by-code-with-bitwizards.vercel.app/" target="_blank"><strong>🌐 Live Demo</strong></a> •
    <a href="https://palse-ai-by-code-with-bitwizards.vercel.app/studio" target="_blank"><strong>🎬 Open Studio</strong></a> •
    <a href="DEPLOYMENT.md"><strong>🚀 Deployment Guide</strong></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Next.js-15-black?logo=next.js" />
    <img src="https://img.shields.io/badge/FFmpeg-Cloud%20Worker-orange" />
    <img src="https://img.shields.io/badge/Docker-Ready-blue?logo=docker" />
    <img src="https://img.shields.io/badge/License-MIT-yellow" />
  </p>
</div>

---

## 🚀 What Is PulseCut AI?

**PulseCut AI** is a production-quality studio for converting long horizontal, vertical, or square videos into multiple professionally edited social-media Shorts. Video processing runs in a **cloud media worker** (Docker + FFmpeg), while the Next.js frontend is deployed serverlessly on Vercel — giving you professional codec quality without in-browser limitations.

> Upload your video → the frontend sends it to a dedicated media worker → FFmpeg encodes professional H.264 clips → you download the results.

---

## ✨ Key Features

| Feature | Description |
|---|---|
| 🎬 **Smart Clip Splitter** | Mathematically exact split into 9:16 Shorts (15s–180s per clip) |
| 🖼️ **AI Smart Reframe** | 8 strategies: Center, Face Focus, Fit+Blur, Speaker Focus, Gameplay, Manual |
| 📝 **Kinetic Subtitle Engine** | 12 animated subtitle themes (Karaoke, TikTok Bold, Neon, etc.) |
| 🔊 **Full Audio Export** | FFmpeg AAC pipeline — sound included in every MP4 |
| ✏️ **Custom Filenames** | Rename each Short before downloading |
| 📱 **Platform Presets** | YouTube Shorts, TikTok, Instagram Reels, X, Threads (safe zones included) |
| 🎯 **Hook Generator** | AI-generated viral opener text for each clip |
| ⚡ **Hardware Acceleration** | Auto-detects NVENC / QSV / AMF — falls back to libx264 on CPU |
| 🔄 **Real-Time Progress** | SSE stream pushes live FFmpeg progress to the browser |
| ☁️ **Cloud Storage** | Outputs stored on Cloudflare R2 (free egress) or any S3-compatible store |

---

## 🏗️ Architecture

```
Browser (Next.js on Vercel)
   │
   ├─ POST /api/upload  ──────────────────▶ Media Worker (Docker)
   │                                              │
   ├─ GET  /api/jobs/:id/events (SSE) ◀──────── FFmpeg processing
   │                                              │
   └─ GET  /api/downloads/:file ◀─────────────── Output clips
                                                  │
                                         PostgreSQL + Redis + R2
```

The **media worker** is a Node.js HTTP server that wraps FFmpeg. It auto-detects GPU encoders (NVENC, QSV, AMF) and falls back to `libx264` on CPU — which is reliable for all supported resolutions.

---

## 🛠️ Tech Stack

- **Framework**: Next.js 15 (App Router) + TypeScript
- **Styling**: Tailwind CSS v3 + custom design system
- **Video Processing**: FFmpeg (cloud worker, Docker) — full codec support incl. libass subtitles
- **Job Queue**: BullMQ + Redis (Upstash free tier supported)
- **Database**: PostgreSQL (Supabase free tier supported)
- **Storage**: Cloudflare R2 / AWS S3 / local disk
- **AI Hooks**: Gemini API (optional) + fallback NLP keyword extraction
- **Monorepo**: npm workspaces (`apps/web`, `packages/*`, `services/*`)

---

## 🗂️ Project Structure

```
pulsecut-ai/
├── apps/
│   └── web/                  # Next.js 15 frontend
│       ├── src/
│       │   ├── app/          # App Router pages + API routes
│       │   │   └── api/      # Proxy routes → media worker
│       │   ├── components/   # Navbar, Footer, ProcessingScreen
│       │   ├── lib/          # ssrfGuard, workerClient, subtitles
│       │   └── config/       # APP_CONFIG (brand, URLs, navigation)
│       └── public/           # Favicons, manifest.webmanifest
├── packages/
│   ├── shared/               # calculateClips, formatDuration utilities
│   ├── platform-presets/     # Platform safe zones + aspect ratios
│   └── video-config/         # Bitrate & codec configuration
├── services/
│   └── media-worker/         # Docker FFmpeg worker (Node.js HTTP)
│       └── src/
│           ├── server.ts     # HTTP server entry point
│           ├── pipeline.ts   # FFmpeg encoding pipeline
│           ├── ffmpeg.ts     # Hardware detection & live health check
│           ├── audioAnalyzer.ts # FFmpeg silencedetect & PCM RMS analysis
│           └── subtitles.ts  # ASS / SRT / VTT subtitle generation
├── Dockerfile.worker         # Production FFmpeg + Python worker image
├── Dockerfile.web            # Production Next.js web image
├── docker-compose.yml        # Local full-stack Docker Compose setup
├── .env.example              # All environment variables documented
├── DEPLOYMENT.md             # Full cloud deployment guide
└── scripts/                  # generate_favicons.js
```

---

## ⚡ Local Development

### Prerequisite: Install FFmpeg
The remote/local media worker requires `ffmpeg` and `ffprobe` on `PATH`:
- **Windows:** `winget install Gyan.FFmpeg`
- **macOS:** `brew install ffmpeg`
- **Ubuntu/Debian:** `sudo apt-get update && sudo apt-get install -y ffmpeg fonts-liberation fonts-dejavu-core`

```bash
# 1. Clone the repo
git clone https://github.com/Code-With-Bitwizards-20/palse-ai.git
cd palse-ai

# 2. Install dependencies
npm install

# 3. Copy and configure environment (Next.js reads apps/web/.env.local in monorepos!)
cp .env.example .env
cp .env.example apps/web/.env.local
# Edit both — set MEDIA_WORKER_URL=http://localhost:8080 and the SAME strong 32-char WORKER_SECRET

# 4. Build packages + worker and start both Next.js (:3000) & Media Worker (:8080)
npm run dev:all

# Verify worker health:
# http://localhost:3000/api/worker/health -> 200 { status: "healthy", workerReachable: true }
```

> [!NOTE]
> **Running the worker in Docker locally:**
> ```bash
> docker build -f Dockerfile.worker -t palse-worker .
> docker run -p 8080:8080 -e WORKER_SECRET="your-32-char-secret" -e ALLOWED_ORIGIN="http://localhost:3000" palse-worker
> ```

> [!IMPORTANT]
> **YouTube URL Policy (No `yt-dlp` / No Scraping):**
> Pasting a `youtube.com/watch` or `youtu.be` URL intentionally returns HTTP `422` (`YOUTUBE_DIRECT_STREAM_RESTRICTED`) and launches the **Official YouTube Timestamp Studio** (`youtube-nocookie.com/embed`). PulseCut AI never downloads or scrapes arbitrary YouTube streams. To render downloadable MP4 clips, mark your timestamps in the preview player, click **Upload Original to Render MP4**, and upload your own authorized MP4 file (or pass a public direct HTTPS MP4/WebM URL).

---

## 🌐 Deployment

PulseCut AI uses a two-service architecture. See **[DEPLOYMENT.md](DEPLOYMENT.md)** for the full step-by-step guide, including:

- Free-tier infrastructure recommendations (Vercel + Railway + Upstash + Supabase + Cloudflare R2)
- Docker deployment to Railway, Render, Fly.io, or self-hosted VPS
- Environment variable configuration
- Production readiness checklist
- Troubleshooting guide

**Quick deploy to Vercel (frontend only):**

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/Code-With-Bitwizards-20/palse-ai)

> [!IMPORTANT]
> The Vercel deploy alone is not enough — you must also deploy the **media worker** Docker container (`Dockerfile.worker`) on a public HTTPS endpoint. Never use `localhost` for `MEDIA_WORKER_URL` in production. See [DEPLOYMENT.md](DEPLOYMENT.md) → Step 7.

**Key environment variables for Vercel (server-side only — never expose `WORKER_SECRET` to browser code):**
```
MEDIA_WORKER_URL=https://your-worker.example.com
WORKER_SECRET=your-32-char-random-secret
NEXT_PUBLIC_APP_URL=https://palse-ai-by-code-with-bitwizards.vercel.app
```

**Key environment variables for the Media Worker:**
```
PORT=8080
WORKER_SECRET=your-32-char-random-secret
ALLOWED_ORIGIN=https://palse-ai-by-code-with-bitwizards.vercel.app
```

---

## 🤝 Built By

Designed & Developed with ❤️ by **[Code With Bitwizards](https://code-with-bitwizards.vercel.app/)**

[![Portfolio](https://img.shields.io/badge/Portfolio-Visit-indigo)](https://code-with-bitwizards.vercel.app/)
[![GitHub](https://img.shields.io/badge/GitHub-Code--With--Bitwizards--20-black?logo=github)](https://github.com/Code-With-Bitwizards-20)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-Connect-blue?logo=linkedin)](https://www.linkedin.com/in/codewithbitwizards1000)
[![Fiverr](https://img.shields.io/badge/Fiverr-Hire%20Me-green)](https://www.fiverr.com/s/BRjgpyb)
[![Upwork](https://img.shields.io/badge/Upwork-Hire%20Me-brightgreen)](https://www.upwork.com/freelancers/~01b261308dace9725e?mp_source=share)

---

## 📄 License

MIT License © 2026 Code With Bitwizards
