'use client';

import { extractYouTubeVideoId } from '@/features/ingestion/services/url-validator';
import { isAbortError } from './corsProxy';

export { extractYouTubeVideoId };

export const YOUTUBE_PROXY_REQUIRED_MESSAGE =
  'YouTube blocks direct browser reads. A free Cloudflare Worker proxy is required—see README for the 10-line deployment.';

export type YouTubeStreamSource = 'yt-dlp-wasm' | 'ytdl-browser';

export interface ResolvedYouTubeStream {
  videoId: string;
  title: string;
  author?: string;
  duration: number;
  thumbnailUrl: string;
  videoUrl: string;
  audioUrl?: string;
  videoMimeType?: string;
  audioMimeType?: string;
  qualityLabel?: string;
  hasAudio: boolean;
  source: YouTubeStreamSource;
  proxied: true;
}

export interface ResolveYouTubeStreamOptions {
  signal?: AbortSignal;
  maxHeight?: number;
  onStage?: (stage: string) => void;
}

export class YouTubeExtractionError extends Error {
  code: string;

  constructor(message: string, code: string = 'YOUTUBE_EXTRACTION_FAILED') {
    super(message);
    this.name = 'YouTubeExtractionError';
    this.code = code;
  }
}

interface YtDlp {
  extractInfo: (url: string, options?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  terminate: () => void;
}

interface YtDlpModule {
  createYtDlp: (options: {
    corsProxy?: string;
    corsProxyKey?: string;
    pyodideIndexURL?: string;
    ffmpegCoreURL?: string;
    wheelURL?: string;
    env?: Record<string, string>;
  }) => Promise<YtDlp>;
}

interface YtDlpFormat {
  format_id?: string;
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  width?: number;
  height?: number;
  fps?: number;
  tbr?: number;
  vbr?: number;
  abr?: number;
  filesize?: number;
  filesize_approx?: number;
  protocol?: string;
  format_note?: string;
  resolution?: string;
  audio_channels?: number;
}

interface YtDlpInfo {
  title?: string;
  uploader?: string;
  channel?: string;
  duration?: number;
  length_seconds?: number;
  thumbnail?: string;
  thumbnails?: Array<{ url?: string; width?: number; height?: number }>;
  formats?: YtDlpFormat[];
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  height?: number;
  width?: number;
}

interface YtdlFormat {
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

interface YtdlInfo {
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
const YTDL_WASM_MODULE_PATH = '/vendor/yt-dlp-wasm/src/browser.mjs';
const YTDL_WHEEL_PATH = '/vendor/yt-dlp-wasm/yt_dlp-2026.12.12-py3-none-any.whl';
let ytdlScriptPromise: Promise<YtdlBrowserFactory> | null = null;
let ytdlModulePromise: Promise<YtDlpModule> | null = null;

let cachedExtractor: YtDlp | null = null;
let cachedExtractorProxy: string | null = null;
let pendingExtractor: Promise<YtDlp> | null = null;
let pendingExtractorProxy: string | null = null;
let extractorGeneration = 0;

export function normalizeYouTubeProxyUrl(input: string): string {
  const raw = input.trim();
  if (!raw) {
    throw new YouTubeExtractionError(YOUTUBE_PROXY_REQUIRED_MESSAGE, 'YOUTUBE_PROXY_REQUIRED');
  }

  let cleaned = raw.replace(/\{url\}/gi, '');
  cleaned = cleaned.replace(/[?&](?:url|u|quest)=?$/i, '');
  cleaned = cleaned.replace(/\?$/, '');

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new YouTubeExtractionError(
      'Enter a valid HTTPS Cloudflare Worker URL, for example https://your-proxy.workers.dev.',
      'YOUTUBE_PROXY_INVALID'
    );
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new YouTubeExtractionError('CORS proxy URL must use http:// or https://.', 'YOUTUBE_PROXY_INVALID');
  }
  if (parsed.search) {
    throw new YouTubeExtractionError(
      'Enter only the Cloudflare Worker base URL (no query string). The app adds ?url= automatically.',
      'YOUTUBE_PROXY_INVALID'
    );
  }
  if (parsed.username || parsed.password) {
    throw new YouTubeExtractionError('CORS proxy URL must not include credentials.', 'YOUTUBE_PROXY_INVALID');
  }

  const pathname = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${pathname}`;
}

function getWheelUrl(): string {
  if (typeof window === 'undefined') return YTDL_WHEEL_PATH;
  return new URL(YTDL_WHEEL_PATH, window.location.origin).href;
}

function loadYtDlpModule(): Promise<YtDlpModule> {
  if (ytdlModulePromise) return ytdlModulePromise;
  ytdlModulePromise = import(/* webpackIgnore: true */ YTDL_WASM_MODULE_PATH).then((module) => {
    const candidate = module as unknown as YtDlpModule;
    if (typeof candidate.createYtDlp !== 'function') {
      throw new YouTubeExtractionError(
        'The browser yt-dlp-wasm module did not expose createYtDlp.',
        'YOUTUBE_YTDLP_UNAVAILABLE'
      );
    }
    return candidate;
  }).catch((error) => {
    ytdlModulePromise = null;
    throw new YouTubeExtractionError(
      `Failed to load the browser yt-dlp-wasm module from ${YTDL_WASM_MODULE_PATH}: ${toErrorMessage(error)}`,
      'YOUTUBE_YTDLP_LOAD_FAILED'
    );
  });
  return ytdlModulePromise;
}

function supportsJspi(): boolean {
  const wasm = WebAssembly as typeof WebAssembly & { Suspending?: unknown; promising?: unknown };
  return typeof wasm.Suspending === 'function' && typeof wasm.promising === 'function';
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unknown error';
}

function abortError(): DOMException {
  return new DOMException('YouTube stream lookup cancelled.', 'AbortError');
}

function withDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
  signal?: AbortSignal,
  onAbort?: () => void
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abortHandler);
    };
    const abortHandler = () => {
      if (settled) return;
      settled = true;
      cleanup();
      onAbort?.();
      reject(abortError());
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      onAbort?.();
      reject(new Error(timeoutMessage));
    }, timeoutMs);

    if (signal?.aborted) {
      abortHandler();
      return;
    }
    signal?.addEventListener('abort', abortHandler, { once: true });

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      }
    );
  });
}

export function resetYouTubeExtractor(): void {
  extractorGeneration += 1;
  const existing = cachedExtractor;
  cachedExtractor = null;
  cachedExtractorProxy = null;
  pendingExtractor = null;
  pendingExtractorProxy = null;
  if (existing) {
    try {
      existing.terminate();
    } catch {
      // Ignore terminate errors.
    }
  }
}

async function acquireExtractor(
  proxy: string,
  signal?: AbortSignal,
  onStage?: (stage: string) => void
): Promise<YtDlp> {
  if (cachedExtractor && cachedExtractorProxy === proxy) return cachedExtractor;
  if (pendingExtractor && pendingExtractorProxy === proxy) {
    return await pendingExtractor;
  }

  if (!supportsJspi()) {
    throw new YouTubeExtractionError(
      'yt-dlp-wasm needs JavaScript Promise Integration (JSPI). Use Chrome 137+, Firefox 153+, Safari 27+, or let the app fall back to ytdl-browser.',
      'YOUTUBE_JSPI_UNSUPPORTED'
    );
  }

  resetYouTubeExtractor();
  const generation = extractorGeneration;
  onStage?.('Loading yt-dlp-wasm engine in the browser (first run downloads Pyodide + yt-dlp)...');

  const initPromise = (async () => {
    const { createYtDlp } = await loadYtDlpModule();
    const instance = await createYtDlp({
      corsProxy: proxy,
      wheelURL: getWheelUrl(),
    });
    if (generation !== extractorGeneration) {
      try {
        instance.terminate();
      } catch {
        // Ignore terminate errors.
      }
      throw abortError();
    }
    cachedExtractor = instance;
    cachedExtractorProxy = proxy;
    return instance;
  })();

  pendingExtractor = initPromise;
  pendingExtractorProxy = proxy;

  try {
    return await withDeadline(
      initPromise,
      150_000,
      'Loading yt-dlp-wasm timed out. Check access to jsDelivr and PyPI, or upload a local video file instead.',
      signal,
      () => {
        if (pendingExtractor === initPromise) resetYouTubeExtractor();
      }
    );
  } finally {
    if (pendingExtractor === initPromise) {
      pendingExtractor = null;
      pendingExtractorProxy = null;
    }
  }
}

function parseMimeFromExt(ext: string | undefined, hasVideo: boolean): string | undefined {
  const value = (ext || '').toLowerCase();
  if (!value) return undefined;
  if (value === 'mp4' || value === 'm4v') return hasVideo ? 'video/mp4' : 'audio/mp4';
  if (value === 'm4a') return 'audio/mp4';
  if (value === 'webm') return hasVideo ? 'video/webm' : 'audio/webm';
  if (value === '3gp') return 'video/3gpp';
  if (value === 'mp3') return 'audio/mpeg';
  if (value === 'ogg' || value === 'opus') return 'audio/ogg';
  return undefined;
}

function formatHasVideo(format: YtDlpFormat): boolean {
  if (format.vcodec) return format.vcodec !== 'none';
  return Boolean(format.height || format.width || (format.resolution && format.resolution !== 'audio only'));
}

function formatHasAudio(format: YtDlpFormat): boolean {
  if (format.acodec) return format.acodec !== 'none';
  return Boolean(format.audio_channels || format.abr || format.ext === 'm4a' || format.ext === 'mp3');
}

function formatHeight(format: YtDlpFormat): number {
  if (typeof format.height === 'number' && format.height > 0) return format.height;
  const match = /(\d{3,4})p/.exec(format.resolution || '');
  return match ? Number(match[1]) : 0;
}

function formatBitrate(format: YtDlpFormat): number {
  return Number(format.tbr || format.abr || format.vbr || 0);
}

function isMp4Format(format: YtDlpFormat): boolean {
  return (format.ext || '').toLowerCase() === 'mp4';
}

function isMp4Audio(format: YtDlpFormat): boolean {
  return (format.ext || '').toLowerCase() === 'm4a' || (format.acodec || '').startsWith('mp4a');
}

function bestThumbnail(info: YtDlpInfo, videoId: string): string {
  const candidates = [...(info.thumbnails || [])].sort((a, b) => (b.width || 0) - (a.width || 0));
  return candidates[0]?.url || info.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function normalizeYtDlpFormats(info: YtDlpInfo): YtDlpFormat[] {
  const formats = (info.formats || []).filter(
    (f) =>
      typeof f.url === 'string' &&
      /^https?:\/\//i.test(f.url) &&
      f.ext !== 'mhtml' &&
      f.format_note !== 'storyboard' &&
      f.protocol !== 'mhtml'
  );
  if (formats.length > 0) return formats;
  if (typeof info.url === 'string' && /^https?:\/\//i.test(info.url)) {
    return [
      {
        url: info.url,
        ext: info.ext,
        vcodec: info.vcodec,
        acodec: info.acodec,
        height: info.height,
        width: info.width,
      },
    ];
  }
  return [];
}

function parseYtDlpInfo(raw: YtDlpInfo, videoId: string, maxHeight: number): ResolvedYouTubeStream {
  const formats = normalizeYtDlpFormats(raw);
  if (formats.length === 0) {
    throw new YouTubeExtractionError(
      'yt-dlp resolved video metadata but returned no usable stream URLs. The video may be private, age-restricted, or region-locked.',
      'YOUTUBE_NO_STREAMS'
    );
  }

  const videos = formats.filter((f) => formatHasVideo(f));
  const adaptiveVideos = videos.filter((f) => !formatHasAudio(f));
  const adaptiveAudios = formats.filter((f) => !formatHasVideo(f) && formatHasAudio(f));
  const progressive = videos.filter((f) => formatHasAudio(f));

  const withinMax = (items: YtDlpFormat[]): YtDlpFormat[] => {
    const limited = items.filter((f) => {
      const height = formatHeight(f);
      return height === 0 || height <= maxHeight;
    });
    return limited.length > 0 ? limited : items;
  };

  const bestAdaptiveVideo = [...withinMax(adaptiveVideos)].sort((a, b) => {
    return (
      formatHeight(b) - formatHeight(a) ||
      Number(isMp4Format(b)) - Number(isMp4Format(a)) ||
      Number(b.fps || 0) - Number(a.fps || 0) ||
      formatBitrate(b) - formatBitrate(a)
    );
  })[0];

  const bestAdaptiveAudio = [...adaptiveAudios].sort((a, b) => {
    return Number(isMp4Audio(b)) - Number(isMp4Audio(a)) || formatBitrate(b) - formatBitrate(a);
  })[0];

  const bestProgressive = [...withinMax(progressive)].sort((a, b) => {
    return (
      Number(isMp4Format(b)) - Number(isMp4Format(a)) ||
      formatHeight(b) - formatHeight(a) ||
      formatBitrate(b) - formatBitrate(a)
    );
  })[0];

  const title = raw.title?.trim() || `YouTube video ${videoId}`;
  const durationValue = Number(raw.duration ?? raw.length_seconds ?? 0);
  const base = {
    videoId,
    title,
    author: raw.uploader || raw.channel || undefined,
    duration: Number.isFinite(durationValue) && durationValue > 0 ? durationValue : 0,
    thumbnailUrl: bestThumbnail(raw, videoId),
    source: 'yt-dlp-wasm' as const,
    proxied: true as const,
  };

  if (bestAdaptiveVideo?.url && bestAdaptiveAudio?.url) {
    const height = formatHeight(bestAdaptiveVideo);
    return {
      ...base,
      videoUrl: bestAdaptiveVideo.url,
      audioUrl: bestAdaptiveAudio.url,
      videoMimeType: parseMimeFromExt(bestAdaptiveVideo.ext, true),
      audioMimeType: parseMimeFromExt(bestAdaptiveAudio.ext, false),
      qualityLabel: height > 0 ? `${height}p` : bestAdaptiveVideo.resolution || bestAdaptiveVideo.format_id,
      hasAudio: true,
    };
  }

  if (bestProgressive?.url) {
    const height = formatHeight(bestProgressive);
    return {
      ...base,
      videoUrl: bestProgressive.url,
      videoMimeType: parseMimeFromExt(bestProgressive.ext, true),
      qualityLabel: height > 0 ? `${height}p` : bestProgressive.resolution || bestProgressive.format_id,
      hasAudio: true,
    };
  }

  const videoOnly = bestAdaptiveVideo || videos[0];
  if (videoOnly?.url) {
    const height = formatHeight(videoOnly);
    return {
      ...base,
      videoUrl: videoOnly.url,
      videoMimeType: parseMimeFromExt(videoOnly.ext, true),
      qualityLabel: height > 0 ? `${height}p` : videoOnly.resolution || videoOnly.format_id,
      hasAudio: false,
    };
  }

  throw new YouTubeExtractionError('No playable YouTube formats were returned.', 'YOUTUBE_NO_STREAMS');
}

async function resolveWithYtDlpWasm(
  videoId: string,
  proxy: string,
  options: ResolveYouTubeStreamOptions,
  maxHeight: number
): Promise<ResolvedYouTubeStream> {
  if (typeof window === 'undefined') {
    throw new YouTubeExtractionError('yt-dlp-wasm can only run in a browser.', 'YOUTUBE_ENV_UNSUPPORTED');
  }

  const ytdlp = await acquireExtractor(proxy, options.signal, options.onStage);
  options.onStage?.('Resolving YouTube stream URLs via yt-dlp-wasm and your CORS proxy...');

  const extraction = ytdlp.extractInfo(`https://www.youtube.com/watch?v=${videoId}`, {
    noplaylist: true,
    no_warnings: true,
  });

  const raw = await withDeadline(
    extraction,
    90_000,
    'yt-dlp-wasm stream extraction timed out. Try again or use the local video file fallback.',
    options.signal,
    () => {
      if (cachedExtractorProxy === proxy) resetYouTubeExtractor();
    }
  );

  const info = parseYtDlpInfo(raw as YtDlpInfo, videoId, maxHeight);
  resetYouTubeExtractor();
  return info;
}

function parseLengthSeconds(value: string | undefined): number {
  if (!value) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function parseMimeType(mimeType: string | undefined): string | undefined {
  if (!mimeType) return undefined;
  return mimeType.split(';')[0]?.trim() || undefined;
}

function ytdlFormatHasVideo(format: YtdlFormat): boolean {
  if (typeof format.hasVideo === 'boolean') return format.hasVideo;
  return Boolean(format.mimeType && format.mimeType.startsWith('video/'));
}

function ytdlFormatHasAudio(format: YtdlFormat): boolean {
  if (typeof format.hasAudio === 'boolean') return format.hasAudio;
  return Boolean(
    (format.mimeType && format.mimeType.startsWith('audio/')) || format.audioBitrate
  );
}

function ytdlFormatHeight(format: YtdlFormat): number {
  const label = format.qualityLabel || format.quality || '';
  const match = /(\d{3,4})p/.exec(label);
  return match ? Number(match[1]) : 0;
}

function parseYtdlInfo(info: YtdlInfo, videoId: string, maxHeight: number): ResolvedYouTubeStream {
  const formats = (info.formats || []).filter((f) => Boolean(f.url));
  if (formats.length === 0) {
    throw new YouTubeExtractionError(
      'ytdl-browser resolved video metadata but returned no direct stream URLs.',
      'YOUTUBE_NO_STREAMS'
    );
  }

  const progressive = formats
    .filter((f) => ytdlFormatHasVideo(f) && ytdlFormatHasAudio(f))
    .sort(
      (a, b) =>
        Number((b.mimeType || '').includes('video/mp4')) - Number((a.mimeType || '').includes('video/mp4')) ||
        ytdlFormatHeight(b) - ytdlFormatHeight(a) ||
        (b.bitrate || 0) - (a.bitrate || 0)
    );
  const adaptiveVideo = formats
    .filter((f) => ytdlFormatHasVideo(f) && !ytdlFormatHasAudio(f))
    .sort(
      (a, b) =>
        ytdlFormatHeight(b) - ytdlFormatHeight(a) ||
        Number((b.mimeType || '').includes('video/mp4')) - Number((a.mimeType || '').includes('video/mp4')) ||
        (b.bitrate || 0) - (a.bitrate || 0)
    );
  const adaptiveAudio = formats
    .filter((f) => ytdlFormatHasAudio(f) && !ytdlFormatHasVideo(f))
    .sort(
      (a, b) =>
        Number((b.mimeType || '').includes('audio/mp4')) - Number((a.mimeType || '').includes('audio/mp4')) ||
        (b.audioBitrate || b.bitrate || 0) - (a.audioBitrate || a.bitrate || 0)
    );

  const withinMax = <T extends YtdlFormat>(items: T[]): T[] => {
    const limited = items.filter((f) => {
      const height = ytdlFormatHeight(f);
      return height === 0 || height <= maxHeight;
    });
    return limited.length > 0 ? limited : items;
  };

  const bestAdaptiveVideo = withinMax(adaptiveVideo)[0];
  const bestAudio = adaptiveAudio[0];
  const bestProgressive = withinMax(progressive)[0];

  const details = info.videoDetails;
  const thumbnails = [...(details?.thumbnails || [])].sort((a, b) => (b.width || 0) - (a.width || 0));
  const base = {
    videoId,
    title: details?.title?.trim() || `YouTube video ${videoId}`,
    author: details?.author || undefined,
    duration: parseLengthSeconds(details?.lengthSeconds),
    thumbnailUrl: thumbnails[0]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    source: 'ytdl-browser' as const,
    proxied: true as const,
  };

  if (bestAdaptiveVideo?.url && bestAudio?.url) {
    return {
      ...base,
      videoUrl: bestAdaptiveVideo.url,
      audioUrl: bestAudio.url,
      videoMimeType: parseMimeType(bestAdaptiveVideo.mimeType),
      audioMimeType: parseMimeType(bestAudio.mimeType),
      qualityLabel: bestAdaptiveVideo.qualityLabel || bestAdaptiveVideo.quality,
      hasAudio: true,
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

  const videoOnly = bestAdaptiveVideo || adaptiveVideo[0];
  if (videoOnly?.url) {
    return {
      ...base,
      videoUrl: videoOnly.url,
      videoMimeType: parseMimeType(videoOnly.mimeType),
      qualityLabel: videoOnly.qualityLabel || videoOnly.quality,
      hasAudio: false,
    };
  }

  throw new YouTubeExtractionError('ytdl-browser did not return a playable format.', 'YOUTUBE_NO_STREAMS');
}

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
            new YouTubeExtractionError('Failed to load /vendor/ytdl.min.js.', 'YOUTUBE_YTDL_LOAD_FAILED')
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
          'Failed to load /vendor/ytdl.min.js. Ensure the file exists in public/vendor.',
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

async function resolveWithYtdlBrowser(
  videoId: string,
  proxy: string,
  options: ResolveYouTubeStreamOptions,
  maxHeight: number
): Promise<ResolvedYouTubeStream> {
  options.onStage?.('Falling back to ytdl-browser via the CORS proxy...');
  const factory = await loadYtdlBrowser();
  const ytdl = factory({ proxyUrl: `${proxy}/` });
  const request = Promise.resolve().then(() => ytdl.getInfo(`https://www.youtube.com/watch?v=${videoId}`));
  const info = await withDeadline(
    request,
    25_000,
    'ytdl-browser timed out after 25 seconds.',
    options.signal
  );
  return parseYtdlInfo(info, videoId, maxHeight);
}

export async function resolveYouTubeStream(
  input: string,
  corsProxy: string,
  options: ResolveYouTubeStreamOptions = {}
): Promise<ResolvedYouTubeStream> {
  const videoId =
    extractYouTubeVideoId(input) || (/^[a-zA-Z0-9_-]{11}$/.test(input.trim()) ? input.trim() : null);
  if (!videoId) {
    throw new YouTubeExtractionError(
      'That does not look like a valid YouTube URL or 11-character video ID.',
      'YOUTUBE_INVALID_URL'
    );
  }

  if (options.signal?.aborted) throw abortError();

  const proxy = normalizeYouTubeProxyUrl(corsProxy);
  const maxHeight = options.maxHeight && options.maxHeight > 0 ? options.maxHeight : 1080;
  const errors: string[] = [];

  try {
    return await resolveWithYtDlpWasm(videoId, proxy, options, maxHeight);
  } catch (error) {
    if (isAbortError(error)) throw error;
    errors.push(`yt-dlp-wasm: ${toErrorMessage(error)}`);
  }

  try {
    return await resolveWithYtdlBrowser(videoId, proxy, options, maxHeight);
  } catch (error) {
    if (isAbortError(error)) throw error;
    errors.push(`ytdl-browser: ${toErrorMessage(error)}`);
  }

  throw new YouTubeExtractionError(
    `Could not resolve YouTube stream URLs through your CORS proxy. Verify the Cloudflare Worker URL is deployed and reachable, or use the local video file fallback. Details: ${errors.join(' | ')}`,
    'YOUTUBE_EXTRACTION_FAILED'
  );
}
