# PulseCut AI — Long Video to Shorts Studio

<div align="center">
  <img src="apps/web/public/favicon.svg" width="80" alt="PulseCut Logo" />
  <h3>Turn Long Videos Into Scroll-Stopping Shorts — 100% In Your Browser</h3>
  <p>
    <a href="https://palse-ai-by-code-with-bitwizards.vercel.app/" target="_blank"><strong>🌐 Live Demo</strong></a> •
    <a href="https://palse-ai-by-code-with-bitwizards.vercel.app/studio" target="_blank"><strong>🎬 Open Studio</strong></a> •
    <a href="DEPLOYMENT.md"><strong>🚀 Deployment Guide</strong></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Next.js-15-black?logo=next.js" />
    <img src="https://img.shields.io/badge/FFmpeg.wasm-In--Browser-orange" />
    <img src="https://img.shields.io/badge/Backend-Zero%20Required-blue" />
    <img src="https://img.shields.io/badge/License-MIT-yellow" />
  </p>
</div>

---

## 🚀 What Is PulseCut AI?

**PulseCut AI** is a 100% client-side studio for converting long horizontal, vertical, or square videos into multiple professionally edited social-media Shorts. Video processing runs inside your browser with **FFmpeg.wasm** (loaded from CDN and cached in Cache Storage), project metadata and YouTube EDL markers persist in **IndexedDB**, and the app deploys to Vercel's free tier with **zero backend, zero database, and zero API keys**.

> Choose a local video file (or paste a direct media URL) → configure clips, reframing, and burn-in captions → FFmpeg.wasm renders H.264 MP4s on your device → download the results. Nothing is uploaded to a server.

> [!NOTE]
> A legacy optional `services/media-worker` (Docker + FFmpeg) remains in the repository for local/self-hosted experimentation, but the Studio UI no longer calls it.

---

## ✨ Key Features

| Feature | Description |
|---|---|
| 🎬 **Smart Clip Splitter** | Mathematically exact split into multi-duration clips (15s–90s) or custom timestamp ranges (EDL) |
| 🖼️ **In-Browser Reframe** | Aspect ratios 9:16, 1:1, 4:5, and 16:9 with center-crop panning or Fit + Blur |
| 📝 **Burn-In Captions** | Draggable caption positioning, font/color/size/opacity controls, custom cue text |
| 🔊 **Full Audio Export** | FFmpeg.wasm H.264 + AAC MP4 pipeline — sound included in every clip |
| ✏️ **Custom Filenames** | Rename each Short before downloading |
| 📱 **Platform Presets** | YouTube Shorts, TikTok, Instagram Reels, X, Facebook Reels, Threads (safe-zone overlays included) |
| 🎯 **Local Hook & Metadata** | On-device hook and posting-copy generation for each clip |
| 🎞️ **YouTube Timestamp Studio** | Official embed preview, timestamp EDL markers, IndexedDB persistence, JSON export/import, and CSV export |
| 🔄 **Live Progress** | Real-time FFmpeg.wasm render progress, stage updates, and clean cancellation |
| 💾 **Zero-Backend Storage** | Projects/EDL in browser IndexedDB; rendered MP4s downloaded directly from blob URLs |

---

## 🏗️ Architecture

```
Browser (Next.js app on Vercel — static assets + client code)
   │
   ├─ Local File / Direct Media URL / YouTube Timestamp Studio
   │      └─ YouTube resolution: @project516/yt-dlp-wasm (ytdl-browser fallback)
   │
   ├─ Free Cloudflare Worker CORS proxy (workers/cors-proxy)
   │      └─ forwards YouTube/googlevideo requests with CORS + Origin/Referer restored
   │
   ├─ Web Worker (FFmpeg.wasm core cached via Cache Storage)
   │      └─ trim • reframe • drawtext captions • H.264/AAC MP4
   │
   ├─ IndexedDB (projects, YouTube EDL under pulsecut:<videoId>:edl)
   │
   └─ Blob URL preview + direct MP4 / SRT / VTT download
```

No server-side video processing is required. The first FFmpeg render downloads the ~30 MB WASM core from jsDelivr (with an unpkg fallback); subsequent runs use the browser cache. YouTube stream resolution runs in the browser through `@project516/yt-dlp-wasm` (real yt-dlp on Pyodide, with `ytdl-browser` fallback) and requires a user-supplied free Cloudflare Worker CORS proxy; the app never calls a server-side downloader or tries direct browser reads of YouTube. Local MP4 upload is always available and needs no proxy.

---

## 🛠️ Tech Stack

- **Framework**: Next.js 15 (App Router) + TypeScript
- **Styling**: Tailwind CSS v3 + custom design system
- **Video Processing**: `@ffmpeg/ffmpeg` + `@ffmpeg/core` 0.12.10 (FFmpeg.wasm Web Worker, libx264/AAC, drawtext captions)
- **Browser Persistence**: IndexedDB (projects + YouTube EDL markers), Cache Storage (FFmpeg core), localStorage (Cloudflare Worker CORS proxy URL)
- **YouTube Helpers**: `@project516/yt-dlp-wasm` (Pyodide/JSPI, required CORS proxy) with `ytdl-browser` fallback
- **CORS Proxy**: Free Cloudflare Worker in `workers/cors-proxy` (no server API routes or API keys)
- **Local Intelligence**: on-device hooks, filename, engagement, and platform metadata generators
- **Monorepo**: npm workspaces (`apps/web`, `packages/*`, optional legacy `services/media-worker`)

---

## 🗂️ Project Structure

```
pulsecut-ai/
├── apps/
│   └── web/                  # Next.js 15 frontend
│       ├── src/
│       │   ├── app/          # App Router pages (legacy API routes remain unused by Studio)
│       │   ├── components/   # Studio UI, YouTubeTimestampStudio, ClipEditorModal, PhoneFramePreview
│       │   ├── workers/      # ffmpeg.worker.ts (FFmpeg.wasm Web Worker)
│       │   ├── lib/          # ffmpegClient, ffmpegTypes, youtubeProxyClient, youtubeClient, corsProxy, indexedDBStore, localAI, subtitles
│       │   └── config/       # APP_CONFIG (brand, URLs, navigation)
│       └── public/           # Favicons, fonts/Anton-Regular.ttf, vendor/ytdl.min.js, vendor/yt-dlp-wasm/*.whl
├── workers/
│   └── cors-proxy/           # Free Cloudflare Worker CORS proxy (index.js + wrangler.toml)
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

No system FFmpeg, database, Redis, or API keys are required for the browser Studio.

```bash
# 1. Clone the repo
git clone https://github.com/Code-With-Bitwizards-20/palse-ai.git
cd palse-ai

# 2. Install dependencies
npm install

# 3. Start the Next.js app on http://localhost:3000
npm run dev
# Open http://localhost:3000/studio
```

The first render downloads the FFmpeg.wasm core from jsDelivr; your browser must allow WebAssembly and Web Workers. Caption rendering uses the bundled `apps/web/public/fonts/Anton-Regular.ttf`.

> [!NOTE]
> **Legacy optional media worker:** `npm run dev:all` still starts the Docker/Node worker setup documented in [DEPLOYMENT.md](DEPLOYMENT.md) for local experiments. The Studio no longer depends on it.

> [!IMPORTANT]
> **YouTube links and browser limits:**
> Pasting a `youtube.com/watch` or `youtu.be` URL opens the **Official YouTube Timestamp Studio** with the privacy-enhanced embed player, timestamp markers, IndexedDB persistence (`pulsecut:<videoId>:edl`), JSON export/import, and CSV export. YouTube blocks direct browser reads. A free Cloudflare Worker proxy is required—see [Deploy the free CORS proxy](#deploy-the-free-cors-proxy). Paste the deployed Worker URL in the Studio to resolve streams with `yt-dlp-wasm` (or `ytdl-browser` fallback); local video file upload is always available and needs no proxy. Direct remote media URLs work when the host sends CORS headers (or through your configured proxy).

### Deploy the free CORS proxy

The Worker accepts `GET`/`POST` `/?url=<encoded-target>`, forwards headers/body, adds CORS headers, restores `Origin: https://www.youtube.com` and `Referer: https://www.youtube.com/` for YouTube requests, and supports both `yt-dlp-wasm`'s wrapped response protocol and plain media fetches.

From the repository root, run:

```bash
cd workers/cors-proxy
npm install --global wrangler
wrangler login
wrangler deploy
```

`wrangler deploy` prints your free `https://<name>.<subdomain>.workers.dev` URL. Paste that base URL into the Studio's required CORS Proxy field. No secrets, database, or paid plan are needed. If you prefer not to install globally, use `npx wrangler login` and `npx wrangler deploy` from the same directory.

---

## 🌐 Deployment

The Studio is fully browser-side, so a standard Next.js deploy on Vercel's free tier is sufficient. No API keys, database, Redis, object storage, or media worker are needed for the studio workflow.

**Quick deploy to Vercel:**

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/Code-With-Bitwizards-20/palse-ai)

- Root directory / monorepo install is auto-detected by Vercel (`apps/web` Next.js app).
- No required environment variables. `MEDIA_WORKER_URL` and `WORKER_SECRET` are legacy-only and are not needed for the Studio or Vercel startup. Optionally set `NEXT_PUBLIC_APP_URL` to your deployment URL.
- Ensure your host serves `apps/web/public/fonts/Anton-Regular.ttf`, `apps/web/public/vendor/ytdl.min.js`, and `apps/web/public/vendor/yt-dlp-wasm/yt_dlp-2026.12.12-py3-none-any.whl` (all are included in the repo).
- Deploy the free Cloudflare Worker CORS proxy for YouTube links (see [Deploy the free CORS proxy](#deploy-the-free-cors-proxy)) and paste its URL in the Studio.
- The FFmpeg.wasm core is fetched from jsDelivr/unpkg at runtime and cached in the browser's Cache Storage.

The older two-service architecture (Vercel + Docker media worker + Postgres/Redis/R2) remains documented in **[DEPLOYMENT.md](DEPLOYMENT.md)** for legacy/self-hosted use only.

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
