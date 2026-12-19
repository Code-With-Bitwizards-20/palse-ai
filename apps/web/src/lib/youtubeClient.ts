'use client';

import { buildProxyUrl, isAbortError } from './corsProxy';
import { extractYouTubeVideoId } from '@/features/ingestion/services/url-validator';

export { extractYouTubeVideoId };

export type YouTubeStreamSource = 'innertube' | 'ytdl-browser';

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
  /** True when the stream URL was resolved through a CORS proxy and may need the same proxy for media bytes. */
  proxied?: boolean;
}

export interface GetYouTubeStreamOptions {
  /** Optional user-supplied CORS proxy URL/prefix, e.g. https://my-proxy.example.com/?url= */
  corsProxy?: string;
  signal?: AbortSignal;
  /** Max video height considered for adaptive streams (default 1080). */
  maxHeight?: number;
}

export class YouTubeExtractionError extends Error {
  code: string;

  constructor(message: string, code: string = 'YOUTUBE_EXTRACTION_FAILED') {
    super(message);
    this.name = 'YouTubeExtractionError';
    this.code = code;
  }
}

interface InnerTubeFormat {
  itag?: number;
  url?: string;
  mimeType?: string;
  qualityLabel?: string;
  quality?: string;
  bitrate?: number;
  contentLength?: string;
  height?: number;
  width?: number;
  audioQuality?: string;
  audioSampleRate?: string;
  approxDurationMs?: string;
}

interface InnerTubePlayerResponse {
  playabilityStatus?: {
    status?: string;
    reason?: string;
    errorScreen?: { playerErrorMessageRenderer?: { reason?: { simpleText?: string } } };
  };
  videoDetails?: {
    videoId?: string;
    title?: string;
    author?: string;
    lengthSeconds?: string;
    thumbnail?: { thumbnails?: Array<{ url?: string; width?: number; height?: number }> };
  };
  streamingData?: {
    formats?: InnerTubeFormat[];
    adaptiveFormats?: InnerTubeFormat[];
  };
}

export interface YtdlFormat {
  url?: string;
  itag?: number;
  mimeType?: string;
  qualityLabel?: string;
  quality?: string;
  hasAudio?: boolean;
  hasVideo?: boolean;
  audioBitrate?: number;
  bitrate?: number;
  contentLength?: string;
  approxDurationMs?: string;
}

export interface YtdlInfo {
  formats?: YtdlFormat[];
  videoDetails?: {
    videoId?: string;
    title?: string;
    author?: string;
    lengthSeconds?: string;
    thumbnails?: Array<{ url?: string; width?: number; height?: number }>;
  };
}

interface YtdlBrowserFactory {
  (options: { proxyUrl: string }): {
    getInfo: (url: string) => Promise<YtdlInfo>;
  };
}

declare global {
  interface Window {
    require?: (id: string) => unknown;
  }
}

const YTDL_SCRIPT_PATH = '/vendor/ytdl.min.js';
let ytdlScriptPromise: Promise<YtdlBrowserFactory> | null = null;

function isAbort(error: unknown): boolean {
  return isAbortError(error);
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unknown error';
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('YouTube stream lookup cancelled.', 'AbortError');
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal as AbortSignal | undefined | null;
  const onAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onAbort);
  }
}

/** Loads public/vendor/ytdl.min.js (browserified ytdl-core) once on demand. */
export function loadYtdlBrowser(): Promise<YtdlBrowserFactory> {
  if (ytdlScriptPromise) return ytdlScriptPromise;

  ytdlScriptPromise = new Promise<YtdlBrowserFactory>((resolve, reject) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      reject(new YouTubeExtractionError('ytdl-browser can only load in a browser.', 'YOUTUBE_ENV_UNSUPPORTED'));
      return;
    }

    const resolveFactory = () => {
      const globalRequire = window.require;
      if (typeof globalRequire !== 'function') {
        reject(
          new YouTubeExtractionError(
            'ytdl-browser loaded but window.require is unavailable.',
            'YOUTUBE_YTDL_UNAVAILABLE'
          )
        );
        return;
      }
      try {
        const factory = globalRequire('ytdl-core-browser') as YtdlBrowserFactory;
        if (typeof factory !== 'function') {
          reject(
            new YouTubeExtractionError(
              'ytdl-core-browser did not export a factory function.',
              'YOUTUBE_YTDL_UNAVAILABLE'
            )
          );
          return;
        }
        resolve(factory);
      } catch (error) {
        reject(
          new YouTubeExtractionError(
            `Failed to initialize ytdl-browser: ${toErrorMessage(error)}`,
            'YOUTUBE_YTDL_UNAVAILABLE'
          )
        );
      }
    };

    if (typeof window.require === 'function') {
      try {
        window.require('ytdl-core-browser');
        resolveFactory();
        return;
      } catch {
        // Fall through to script injection.
      }
    }

    const existing = document.querySelector<HTMLScriptElement>('script[data-pulsecut-ytdl]');
    if (existing) {
      existing.addEventListener('load', resolveFactory, { once: true });
      existing.addEventListener(
        'error',
        () =>
          reject(
            new YouTubeExtractionError(
              'Failed to load /vendor/ytdl.min.js.',
              'YOUTUBE_YTDL_LOAD_FAILED'
            )
          ),
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = YTDL_SCRIPT_PATH;
    script.async = true;
    script.dataset.pulsecutYtdl = 'true';
    script.onload = () => resolveFactory();
    script.onerror = () => {
      script.remove();
      reject(
        new YouTubeExtractionError(
          'Failed to load /vendor/ytdl.min.js. Run `npm run build` or ensure the file exists in public/vendor.',
          'YOUTUBE_YTDL_LOAD_FAILED'
        )
      );
    };
    document.head.appendChild(script);
  }).catch((error) => {
    ytdlScriptPromise = null;
    throw error;
  });

  return ytdlScriptPromise;
}

function buildInnerTubePayload(videoId: string) {
  return {
    context: {
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.60.19',
        androidSdkVersion: 32,
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        osName: 'Android',
        osVersion: '12',
        hl: 'en',
        gl: 'US',
      },
    },
    videoId,
    contentCheckOk: true,
    racyCheckOk: true,
  };
}

function parseLengthSeconds(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function parseMimeType(mimeType: string | undefined): string | undefined {
  if (!mimeType) return undefined;
  return mimeType.split(';')[0]?.trim() || undefined;
}

function formatHasVideo(format: { mimeType?: string; hasVideo?: boolean }): boolean {
  if (typeof format.hasVideo === 'boolean') return format.hasVideo;
  return Boolean(format.mimeType && format.mimeType.startsWith('video/'));
}

function formatHasAudio(format: { mimeType?: string; hasAudio?: boolean; audioQuality?: string; audioBitrate?: number }): boolean {
  if (typeof format.hasAudio === 'boolean') return format.hasAudio;
  return Boolean(
    (format.mimeType && format.mimeType.startsWith('audio/')) ||
      format.audioQuality ||
      format.audioBitrate
  );
}

function heightFromFormat(format: { height?: number; qualityLabel?: string; quality?: string }): number {
  if (typeof format.height === 'number' && format.height > 0) return format.height;
  const label = format.qualityLabel || format.quality || '';
  const match = /(\d{3,4})p/.exec(label);
  return match ? Number(match[1]) : 0;
}

function parseInnerTubeResponse(data: InnerTubePlayerResponse, videoId: string): YouTubeStreamInfo {
  const status = data.playabilityStatus?.status;
  if (status && status !== 'OK') {
    const reason =
      data.playabilityStatus?.reason ||
      data.playabilityStatus?.errorScreen?.playerErrorMessageRenderer?.reason?.simpleText ||
      `YouTube playability status: ${status}`;
    throw new YouTubeExtractionError(reason, status === 'LOGIN_REQUIRED' ? 'YOUTUBE_LOGIN_REQUIRED' : 'YOUTUBE_UNPLAYABLE');
  }

  const progressive = (data.streamingData?.formats || []).filter(
    (f) => Boolean(f.url) && formatHasVideo(f) && formatHasAudio(f)
  );
  const adaptiveVideo = (data.streamingData?.adaptiveFormats || []).filter(
    (f) => Boolean(f.url) && formatHasVideo(f) && !formatHasAudio(f)
  );
  const adaptiveAudio = (data.streamingData?.adaptiveFormats || []).filter(
    (f) => Boolean(f.url) && formatHasAudio(f) && !formatHasVideo(f)
  );

  if (progressive.length === 0 && adaptiveVideo.length === 0) {
    throw new YouTubeExtractionError(
      'YouTube did not return any usable stream URLs for this video (it may be age-restricted, private, or region-locked).',
      'YOUTUBE_NO_STREAMS'
    );
  }

  const maxHeight = 1080;
  const mp4Video = adaptiveVideo
    .filter((f) => (f.mimeType || '').includes('video/mp4') && heightFromFormat(f) <= maxHeight)
    .sort((a, b) => heightFromFormat(b) - heightFromFormat(a) || (b.bitrate || 0) - (a.bitrate || 0));
  const anyVideo = [...adaptiveVideo].sort(
    (a, b) => heightFromFormat(b) - heightFromFormat(a) || (b.bitrate || 0) - (a.bitrate || 0)
  );
  const bestVideo = mp4Video[0] || anyVideo[0];

  const m4aAudio = adaptiveAudio
    .filter((f) => (f.mimeType || '').includes('audio/mp4'))
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
  const anyAudio = [...adaptiveAudio].sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
  const bestAudio = m4aAudio[0] || anyAudio[0];

  const bestProgressive = progressive
    .filter((f) => (f.mimeType || '').includes('video/mp4'))
    .sort((a, b) => heightFromFormat(b) - heightFromFormat(a) || (b.bitrate || 0) - (a.bitrate || 0))[0] ||
    progressive[0];

  const thumbnails = data.videoDetails?.thumbnail?.thumbnails || [];
  const bestThumb = [...thumbnails].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url;

  const base = {
    videoId,
    title: data.videoDetails?.title,
    author: data.videoDetails?.author,
    durationSeconds: parseLengthSeconds(data.videoDetails?.lengthSeconds),
    thumbnailUrl: bestThumb || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    source: 'innertube' as const,
  };

  // Prefer adaptive video + audio for quality; fall back to a progressive MP4 with audio.
  if (bestVideo?.url) {
    return {
      ...base,
      videoUrl: bestVideo.url,
      videoMimeType: parseMimeType(bestVideo.mimeType),
      audioUrl: bestAudio?.url,
      audioMimeType: parseMimeType(bestAudio?.mimeType),
      qualityLabel: bestVideo.qualityLabel || bestVideo.quality,
      hasAudio: Boolean(bestAudio?.url),
    };
  }

  if (bestProgressive?.url) {
    return {
      ...base,
      videoUrl: bestProgressive.url,
      videoMimeType: parseMimeType(bestProgressive.mimeType),
      qualityLabel: bestProgressive.qualityLabel || bestProgressive.quality,
      hasAudio: true,
    };
  }

  throw new YouTubeExtractionError('No playable YouTube formats were returned.', 'YOUTUBE_NO_STREAMS');
}

async function requestInnerTubeDirect(
  videoId: string,
  signal?: AbortSignal
): Promise<YouTubeStreamInfo> {
  assertNotAborted(signal);
  const response = await fetchWithTimeout(
    'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
    {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildInnerTubePayload(videoId)),
      signal,
    },
    12_000
  );
  if (!response.ok) {
    throw new Error(`InnerTube HTTP ${response.status}`);
  }
  const data = (await response.json()) as InnerTubePlayerResponse;
  return parseInnerTubeResponse(data, videoId);
}

async function requestInnerTubeViaProxy(
  videoId: string,
  corsProxy: string,
  signal?: AbortSignal
): Promise<YouTubeStreamInfo> {
  assertNotAborted(signal);
  const target = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
  const response = await fetchWithTimeout(
    buildProxyUrl(corsProxy, target),
    {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildInnerTubePayload(videoId)),
      signal,
    },
    20_000
  );
  if (!response.ok) {
    throw new Error(`InnerTube via proxy HTTP ${response.status}`);
  }
  const text = await response.text();
  let data: InnerTubePlayerResponse;
  try {
    data = JSON.parse(text) as InnerTubePlayerResponse;
  } catch {
    throw new Error('CORS proxy returned non-JSON for the InnerTube player request.');
  }
  const info = parseInnerTubeResponse(data, videoId);
  return { ...info, proxied: true };
}

function parseYtdlInfo(info: YtdlInfo, videoId: string): YouTubeStreamInfo {
  const formats = (info.formats || []).filter((f) => Boolean(f.url));
  if (formats.length === 0) {
    throw new YouTubeExtractionError(
      'ytdl-browser resolved video metadata but returned no direct stream URLs.',
      'YOUTUBE_NO_STREAMS'
    );
  }

  const progressives = formats
    .filter((f) => formatHasVideo(f) && formatHasAudio(f))
    .sort((a, b) => heightFromFormat(b) - heightFromFormat(a) || (b.bitrate || 0) - (a.bitrate || 0));
  const adaptiveVideo = formats
    .filter((f) => formatHasVideo(f) && !formatHasAudio(f))
    .sort((a, b) => heightFromFormat(b) - heightFromFormat(a) || (b.bitrate || 0) - (a.bitrate || 0));
  const adaptiveAudio = formats
    .filter((f) => formatHasAudio(f) && !formatHasVideo(f))
    .sort((a, b) => (b.audioBitrate || b.bitrate || 0) - (a.audioBitrate || a.bitrate || 0));

  const mp4Video =
    adaptiveVideo.find((f) => (f.mimeType || '').includes('video/mp4') && heightFromFormat(f) <= 1080) ||
    adaptiveVideo[0];
  const mp4Audio =
    adaptiveAudio.find((f) => (f.mimeType || '').includes('audio/mp4')) || adaptiveAudio[0];
  const mp4Progressive =
    progressives.find((f) => (f.mimeType || '').includes('video/mp4')) || progressives[0];

  const details = info.videoDetails;
  const thumbnails = details?.thumbnails || [];
  const bestThumb = [...thumbnails].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url;
  const base = {
    videoId,
    title: details?.title,
    author: details?.author,
    durationSeconds: parseLengthSeconds(details?.lengthSeconds),
    thumbnailUrl: bestThumb || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    source: 'ytdl-browser' as const,
  };

  if (mp4Video?.url) {
    return {
      ...base,
      videoUrl: mp4Video.url,
      videoMimeType: parseMimeType(mp4Video.mimeType),
      audioUrl: mp4Audio?.url,
      audioMimeType: parseMimeType(mp4Audio.mimeType),
      qualityLabel: mp4Video.qualityLabel || mp4Video.quality,
      hasAudio: Boolean(mp4Audio?.url),
    };
  }
  if (mp4Progressive?.url) {
    return {
      ...base,
      videoUrl: mp4Progressive.url,
      videoMimeType: parseMimeType(mp4Progressive.mimeType),
      qualityLabel: mp4Progressive.qualityLabel || mp4Progressive.quality,
      hasAudio: true,
    };
  }

  throw new YouTubeExtractionError('ytdl-browser did not return a playable format.', 'YOUTUBE_NO_STREAMS');
}

function isPrefixProxy(proxy: string): boolean {
  return Boolean(proxy) && !proxy.includes('{url}') && !proxy.includes('?');
}

async function requestViaYtdlBrowser(
  videoId: string,
  corsProxy: string,
  signal?: AbortSignal
): Promise<YouTubeStreamInfo> {
  assertNotAborted(signal);
  const factory = await loadYtdlBrowser();
  const ytdl = factory({ proxyUrl: corsProxy });
  const info = await Promise.race([
    ytdl.getInfo(`https://www.youtube.com/watch?v=${videoId}`),
    new Promise<never>((_, reject) => {
      const timer = setTimeout(
        () => reject(new Error('ytdl-browser timed out after 25 seconds.')),
        25_000
      );
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new DOMException('YouTube stream lookup cancelled.', 'AbortError'));
        },
        { once: true }
      );
    }),
  ]);
  const parsed = parseYtdlInfo(info, videoId);
  return { ...parsed, proxied: true };
}

/**
 * Best-effort browser-side YouTube stream resolver.
 *
 * Order of attempts:
 *   1. Direct InnerTube POST (works only if the browser is allowed by CORS).
 *   2. InnerTube POST through the user-supplied CORS proxy.
 *   3. ytdl-browser bundle through a prefix-style user CORS proxy.
 *
 * googlevideo.com does not emit Access-Control-Allow-Origin, so downloading the
 * returned media bytes in a browser generally requires a CORS proxy or a local
 * file upload fallback.
 */
export async function getYouTubeStreamInfo(
  input: string,
  options: GetYouTubeStreamOptions = {}
): Promise<YouTubeStreamInfo> {
  const videoId = extractYouTubeVideoId(input) || (/^[a-zA-Z0-9_-]{11}$/.test(input.trim()) ? input.trim() : null);
  if (!videoId) {
    throw new YouTubeExtractionError(
      'That does not look like a valid YouTube URL or 11-character video ID.',
      'YOUTUBE_INVALID_URL'
    );
  }

  const { corsProxy, signal } = options;
  const errors: string[] = [];

  try {
    return await requestInnerTubeDirect(videoId, signal);
  } catch (error) {
    if (isAbort(error)) throw error;
    errors.push(`direct InnerTube: ${toErrorMessage(error)}`);
  }

  const proxy = corsProxy?.trim();
  if (proxy) {
    try {
      return await requestInnerTubeViaProxy(videoId, proxy, signal);
    } catch (error) {
      if (isAbort(error)) throw error;
      errors.push(`proxied InnerTube: ${toErrorMessage(error)}`);
    }

    if (isPrefixProxy(proxy)) {
      try {
        return await requestViaYtdlBrowser(videoId, proxy, signal);
      } catch (error) {
        if (isAbort(error)) throw error;
        errors.push(`ytdl-browser: ${toErrorMessage(error)}`);
      }
    }
  }

  const proxyAdvice = proxy
    ? 'The CORS proxy you entered could not resolve this video. Try a different proxy URL (one that forwards POST requests or uses the prefix style https://proxy.example.com/) or upload the video file directly.'
    : 'Browsers are blocked by YouTube CORS rules from resolving streams without a proxy. Enter a CORS proxy URL (for example a self-hosted cors-anywhere / Cloudflare Worker proxy) or upload the video file directly below.';

  const attemptDetails = errors.length > 0 ? ` Attempt details: ${errors.join(' | ')}.` : '';
  throw new YouTubeExtractionError(
    `Could not resolve YouTube stream URLs in the browser. ${proxyAdvice}${attemptDetails}`,
    'YOUTUBE_CORS_BLOCKED'
  );
}
