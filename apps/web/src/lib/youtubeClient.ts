'use client';

import { isAbortError } from './corsProxy';
import { extractYouTubeVideoId } from '@/features/ingestion/services/url-validator';
import type { YtDlp } from '@project516/yt-dlp-wasm';

export { extractYouTubeVideoId };

export type YouTubeStreamSource = 'yt-dlp-wasm';

export interface YouTubeStreamInfo {
  videoId: string;
  title?: string;
  author?: string;
  durationSeconds?: number;
  thumbnailUrl?: string;
  videoUrl: string;
  audioUrl?: string;
  videoMimeType?: string;
  audioMimeType?: string;
  qualityLabel?: string;
  hasAudio: boolean;
  source: YouTubeStreamSource;
}

export interface GetYouTubeStreamOptions {
  /** CORS proxy URL. Defaults to NEXT_PUBLIC_YOUTUBE_PROXY_URL. */
  proxyBase?: string;
  signal?: AbortSignal;
}

export class YouTubeExtractionError extends Error {
  code: string;

  constructor(message: string, code: string = 'YOUTUBE_EXTRACTION_FAILED') {
    super(message);
    this.name = 'YouTubeExtractionError';
    this.code = code;
  }
}

export const YOUTUBE_PROXY_REQUIRED_MESSAGE =
  'YouTube link mode requires a CORS proxy URL. Use local file upload or deploy the free Worker described in the README.';

export const YOUTUBE_JSPI_MESSAGE =
  'Browser-side YouTube extraction needs a browser with JavaScript Promise Integration (JSPI): Chrome 137+, Edge 137+, Firefox 153+, or Safari 27+. Use local file upload on older browsers.';

/** Pinned to the installed @project516/yt-dlp-wasm version. */
const YTDLP_WHEEL_URL =
  'https://cdn.jsdelivr.net/npm/@project516/yt-dlp-wasm@0.9.1/dist/yt_dlp-2026.12.12-py3-none-any.whl';

export function getDefaultYouTubeProxyUrl(): string {
  return (process.env.NEXT_PUBLIC_YOUTUBE_PROXY_URL || '').trim();
}

interface YtDlpFormat {
  format_id?: string;
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  height?: number;
  fps?: number;
  tbr?: number;
  abr?: number;
  filesize?: number;
  filesize_approx?: number;
  protocol?: string;
  mime_type?: string;
}

interface YtDlpInfo {
  title?: string;
  duration?: number;
  uploader?: string;
  channel?: string;
  thumbnail?: string;
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  width?: number;
  height?: number;
  formats?: YtDlpFormat[];
}

function isHttpUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function hasVideo(format: YtDlpFormat): boolean {
  return Boolean(format.vcodec) && format.vcodec !== 'none' && isHttpUrl(format.url);
}

function hasAudio(format: YtDlpFormat): boolean {
  return Boolean(format.acodec) && format.acodec !== 'none';
}

function isProgressive(format: YtDlpFormat): boolean {
  return hasVideo(format) && hasAudio(format);
}

function scoreVideo(format: YtDlpFormat): number {
  const height = format.height || 0;
  const mp4 = format.ext === 'mp4' ? 1_000_000 : 0;
  return mp4 + height * 1000 + Math.min(format.fps || 0, 120) * 10 + (format.tbr || 0);
}

function scoreAudio(format: YtDlpFormat): number {
  const mp4Audio = format.ext === 'm4a' || format.ext === 'mp4' ? 1_000_000 : 0;
  return mp4Audio + (format.abr || 0) * 10 + (format.tbr || 0);
}

function pickStreams(info: YtDlpInfo): {
  videoUrl: string;
  audioUrl?: string;
  hasAudio: boolean;
  qualityLabel?: string;
  videoMimeType?: string;
  audioMimeType?: string;
} | null {
  const formats = Array.isArray(info.formats) ? info.formats : [];
  const mp4 = (f: YtDlpFormat) => f.ext === 'mp4' || !f.ext;

  const progressive = formats
    .filter(isProgressive)
    .filter((f) => (f.height || 0) <= 1080)
    .sort((a, b) => scoreVideo(b) - scoreVideo(a));

  const bestProgressive =
    progressive.find(mp4) || progressive[0];

  if (bestProgressive?.url) {
    // A progressive stream already has audio; do not attach a separate track.
    const infoHeight = bestProgressive.height || (info.height ?? undefined);
    return {
      videoUrl: bestProgressive.url,
      hasAudio: true,
      qualityLabel: infoHeight ? `${infoHeight}p` : undefined,
      videoMimeType: 'video/mp4',
    };
  }

  const videoOnly = formats
    .filter((f) => hasVideo(f) && !hasAudio(f))
    .filter((f) => (f.height || 0) <= 1080)
    .sort((a, b) => scoreVideo(b) - scoreVideo(a));
  const bestVideo = videoOnly.find(mp4) || videoOnly[0];

  if (bestVideo?.url) {
    const audioCandidates = formats
      .filter((f) => hasAudio(f) && !hasVideo(f) && isHttpUrl(f.url))
      .sort((a, b) => scoreAudio(b) - scoreAudio(a));
    const bestAudio = audioCandidates[0];
    const bestVideoHeight = bestVideo.height || info.height;
    return {
      videoUrl: bestVideo.url,
      audioUrl: bestAudio?.url,
      hasAudio: Boolean(bestAudio?.url),
      qualityLabel: bestVideoHeight ? `${bestVideoHeight}p` : undefined,
      videoMimeType: 'video/mp4',
      audioMimeType: bestAudio
        ? bestAudio.ext === 'mp4' || bestAudio.mime_type?.includes('mp4')
          ? 'audio/mp4'
          : 'audio/webm'
        : undefined,
    };
  }

  if (isHttpUrl(info.url)) {
    return {
      videoUrl: info.url,
      hasAudio: Boolean(info.acodec) && info.acodec !== 'none',
      qualityLabel: info.height ? `${info.height}p` : undefined,
      videoMimeType: info.ext === 'webm' ? 'video/webm' : 'video/mp4',
    };
  }

  return null;
}

let activeYtDlp: YtDlp | null = null;
let activeProxy = '';

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('YouTube stream lookup cancelled.', 'AbortError');
  }
}

/**
 * Resolves YouTube stream URLs in the browser with yt-dlp running on Pyodide
 * via @project516/yt-dlp-wasm. All network requests go through the configured
 * CORS proxy Worker; the browser never calls youtube.com directly.
 */
export async function getYouTubeStreamInfo(
  input: string,
  options: GetYouTubeStreamOptions = {}
): Promise<YouTubeStreamInfo> {
  const videoId =
    extractYouTubeVideoId(input) ||
    (/^[a-zA-Z0-9_-]{11}$/.test(input.trim()) ? input.trim() : null);
  if (!videoId) {
    throw new YouTubeExtractionError(
      'That does not look like a valid YouTube URL or 11-character video ID.',
      'YOUTUBE_INVALID_URL'
    );
  }

  const proxyUrl = (options.proxyBase?.trim() || getDefaultYouTubeProxyUrl()).replace(/\/+$/, '');
  if (!proxyUrl) {
    throw new YouTubeExtractionError(YOUTUBE_PROXY_REQUIRED_MESSAGE, 'YOUTUBE_PROXY_REQUIRED');
  }
  if (!isHttpUrl(proxyUrl)) {
    throw new YouTubeExtractionError(
      'The CORS proxy URL must start with http:// or https://.',
      'YOUTUBE_PROXY_INVALID'
    );
  }

  throwIfAborted(options.signal);
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;

  let ytdlp: YtDlp;
  try {
    const { createYtDlp } = await import('@project516/yt-dlp-wasm');
    if (activeYtDlp && activeProxy !== proxyUrl) {
      await activeYtDlp.close().catch(() => undefined);
      activeYtDlp = null;
    }
    if (!activeYtDlp) {
      activeYtDlp = await createYtDlp({
        corsProxy: `${proxyUrl}/`,
        wheelURL: YTDLP_WHEEL_URL,
      });
      activeProxy = proxyUrl;
    }
    ytdlp = activeYtDlp;
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    if (/Promise Integration|JSPI/i.test(raw)) {
      throw new YouTubeExtractionError(YOUTUBE_JSPI_MESSAGE, 'YOUTUBE_JSPI_UNSUPPORTED');
    }
    throw new YouTubeExtractionError(
      `Could not start browser-side yt-dlp. Check the CORS proxy URL and your connection. ${raw}`,
      'YOUTUBE_EXTRACTOR_INIT_FAILED'
    );
  }

  let rawInfo: Record<string, unknown>;
  try {
    const extraction = ytdlp.extractInfo(watchUrl, {
      skip_download: true,
      no_warnings: true,
      noplaylist: true,
    });
    const abortPromise = new Promise<never>((_, reject) => {
      const onAbort = () => reject(new DOMException('YouTube stream lookup cancelled.', 'AbortError'));
      if (options.signal?.aborted) return onAbort();
      options.signal?.addEventListener('abort', onAbort, { once: true });
    });
    rawInfo = await Promise.race([extraction, abortPromise]);
  } catch (error) {
    if (isAbortError(error)) throw error;
    const raw = error instanceof Error ? error.message : String(error);
    if (/sign in to confirm|not a bot|403/i.test(raw)) {
      throw new YouTubeExtractionError(
        'YouTube rejected the request from the CORS proxy (bot check). Try again, use a different proxy, or use local file upload.',
        'YOUTUBE_BOT_CHECK'
      );
    }
    throw new YouTubeExtractionError(
      `YouTube extraction failed in the browser. ${raw} Use local file upload if this keeps failing.`,
      'YOUTUBE_EXTRACTION_FAILED'
    );
  }

  const info = rawInfo as unknown as YtDlpInfo;
  const picked = pickStreams(info);
  if (!picked) {
    throw new YouTubeExtractionError(
      'yt-dlp did not return a playable video stream for this URL. Try local file upload.',
      'YOUTUBE_NO_STREAM'
    );
  }

  return {
    videoId,
    title: info.title,
    author: info.uploader || info.channel,
    durationSeconds: typeof info.duration === 'number' ? info.duration : undefined,
    thumbnailUrl: info.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    videoUrl: picked.videoUrl,
    audioUrl: picked.audioUrl,
    videoMimeType: picked.videoMimeType,
    audioMimeType: picked.audioMimeType,
    qualityLabel: picked.qualityLabel,
    hasAudio: picked.hasAudio,
    source: 'yt-dlp-wasm',
  };
}

/** Releases the Pyodide worker used for YouTube extraction. */
export async function closeYouTubeExtractor(): Promise<void> {
  const instance = activeYtDlp;
  activeYtDlp = null;
  activeProxy = '';
  if (instance) {
    await instance.close().catch(() => undefined);
  }
}
