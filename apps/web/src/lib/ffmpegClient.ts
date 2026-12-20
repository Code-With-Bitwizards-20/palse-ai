'use client';

import type {
  AspectRatio,
  BrowserBackgroundLayout,
  BrowserReframeMode,
  BrowserResolution,
  CaptionCue,
  CaptionStyleInput,
  WorkerFileInput,
  WorkerRequest,
  WorkerResponse,
} from './ffmpegTypes';
import { buildProxyUrl, isAbortError } from './corsProxy';
import { tryWebCodecsRender } from './fastRender';

export type {
  AspectRatio,
  BrowserBackgroundLayout,
  BrowserReframeMode,
  BrowserResolution,
  CaptionCue,
  CaptionStyleInput,
} from './ffmpegTypes';

export interface RenderClipOptions {
  /** Local file/blob OR a remote media URL (best-effort; CORS applies). */
  source: Blob | File | string;
  /** Optional separate audio stream (used for adaptive YouTube streams). */
  audioSource?: Blob | File | string;
  /** Optional image used as the background when reframe is 'fit-image'. */
  backgroundImage?: Blob | File;
  /** 'cover' fills the whole frame; 'bars' puts the full logo in the top and bottom bars. */
  backgroundLayout?: BrowserBackgroundLayout;
  /** Source video size, used to place the logo inside the top and bottom bars. */
  sourceWidth?: number;
  sourceHeight?: number;
  start: number;
  end: number;
  aspectRatio: AspectRatio;
  /** Captions use absolute source-video timestamps (seconds). */
  captions?: CaptionCue[];
  captionStyle?: CaptionStyleInput;
  resolution?: BrowserResolution;
  reframe?: BrowserReframeMode;
  cropCenterX?: number;
  fps?: number;
  /** Optional CORS proxy URL/template used only when fetching remote URLs. */
  corsProxy?: string;
  onProgress?: (progress: number, stage?: string) => void;
  signal?: AbortSignal;
}

interface PendingJob {
  resolve: (data: ArrayBuffer) => void;
  reject: (error: Error) => void;
  onProgress?: (progress: number, stage?: string) => void;
  slot?: WorkerSlot;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
}

interface SlotWaiter {
  resolve: (slot: WorkerSlot) => void;
  reject: (error: Error) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

const pendingJobs = new Map<string, PendingJob>();
let slots: WorkerSlot[] = [];
const slotWaiters: SlotWaiter[] = [];

function isCrossOriginIsolated(): boolean {
  return (
    typeof SharedArrayBuffer !== 'undefined' &&
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated)
  );
}

/**
 * When the multi-thread core is active (cross-origin isolated), one worker already
 * uses all CPU cores. Otherwise, run several clips in parallel across CPU cores.
 */
function getPoolSize(): number {
  if (typeof navigator === 'undefined') return 1;
  const cores = navigator.hardwareConcurrency || 2;
  if (isCrossOriginIsolated()) {
    // Each worker now prefers the hardware WebCodecs encoder, so 2 clips can
    // render side by side. Keep 1 worker on small machines.
    return cores >= 4 ? 2 : 1;
  }
  if (cores <= 2) return 1;
  return Math.max(1, Math.min(4, cores - 1));
}

function createJobId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `job-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function toError(error: unknown, fallbackMessage: string): Error {
  if (error instanceof Error) return error;
  if (typeof error === 'string' && error) return new Error(error);
  return new Error(fallbackMessage);
}

function failAllPending(error: Error): void {
  for (const [jobId, job] of pendingJobs.entries()) {
    pendingJobs.delete(jobId);
    job.reject(error);
  }
}

function releaseSlot(slot: WorkerSlot | undefined): void {
  if (!slot) return;
  slot.busy = false;
  while (slotWaiters.length > 0) {
    const waiter = slotWaiters.shift()!;
    if (waiter.signal?.aborted) {
      if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort);
      waiter.reject(new DOMException('Browser render cancelled.', 'AbortError'));
      continue;
    }
    if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort);
    slot.busy = true;
    waiter.resolve(slot);
    return;
  }
}

function createWorkerSlot(): WorkerSlot {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    throw new Error('Web Workers are not available in this environment.');
  }

  const instance = new Worker(new URL('../workers/ffmpeg.worker.ts', import.meta.url), {
    type: 'module',
  });

  const slot: WorkerSlot = { worker: instance, busy: false };

  instance.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const message = event.data;
    if (!message || typeof message.jobId !== 'string') return;
    const job = pendingJobs.get(message.jobId);
    if (!job) return;

    if (message.type === 'progress') {
      job.onProgress?.(message.progress, message.stage);
      return;
    }

    if (message.type === 'result') {
      pendingJobs.delete(message.jobId);
      releaseSlot(job.slot);
      job.resolve(message.data);
      return;
    }

    if (message.type === 'loaded') {
      pendingJobs.delete(message.jobId);
      releaseSlot(job.slot);
      job.resolve(new ArrayBuffer(0));
      return;
    }

    if (message.type === 'error') {
      pendingJobs.delete(message.jobId);
      releaseSlot(job.slot);
      job.reject(new Error(message.message || 'FFmpeg.wasm failed to render the clip.'));
    }
  };

  instance.onerror = (event: ErrorEvent) => {
    const message =
      event.message ||
      'FFmpeg browser worker crashed while loading. Check your network connection to the CDN and try again.';
    event.preventDefault?.();
    failAllPending(new Error(message));
    slots = slots.filter((s) => s !== slot);
    try {
      instance.terminate();
    } catch {
      // Ignore termination errors after a crash.
    }
  };

  return slot;
}

function acquireSlot(signal?: AbortSignal): Promise<WorkerSlot> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Browser render cancelled.', 'AbortError'));
  }
  const idle = slots.find((slot) => !slot.busy);
  if (idle) {
    idle.busy = true;
    return Promise.resolve(idle);
  }
  if (slots.length < getPoolSize()) {
    const slot = createWorkerSlot();
    slot.busy = true;
    slots.push(slot);
    return Promise.resolve(slot);
  }
  return new Promise<WorkerSlot>((resolve, reject) => {
    const waiter: SlotWaiter = { resolve, reject, signal };
    if (signal) {
      waiter.onAbort = () => {
        const index = slotWaiters.indexOf(waiter);
        if (index >= 0) slotWaiters.splice(index, 1);
        reject(new DOMException('Browser render cancelled.', 'AbortError'));
      };
      signal.addEventListener('abort', waiter.onAbort, { once: true });
    }
    slotWaiters.push(waiter);
  });
}

/**
 * Stops all FFmpeg.wasm workers and rejects any queued jobs. The next call to
 * renderClip() or preloadFfmpeg() transparently spins up a fresh worker.
 */
export function terminateFfmpegWorker(): void {
  for (const slot of slots) {
    try {
      slot.worker.terminate();
    } catch {
      // Ignore termination errors.
    }
  }
  slots = [];
  while (slotWaiters.length > 0) {
    const waiter = slotWaiters.shift()!;
    if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort);
    waiter.reject(new DOMException('Browser render cancelled.', 'AbortError'));
  }
  failAllPending(new DOMException('Browser render cancelled.', 'AbortError'));
}

/** Optional warm-up: downloads and caches the FFmpeg.wasm core before rendering. */
export function preloadFfmpeg(): Promise<void> {
  return acquireSlot().then(
    (slot) =>
      new Promise<void>((resolve, reject) => {
        const jobId = createJobId();
        pendingJobs.set(jobId, {
          resolve: () => resolve(),
          reject,
          slot,
        });
        const request: WorkerRequest = { type: 'preload', jobId };
        slot.worker.postMessage(request);
      })
  );
}

async function fetchWithProgress(
  url: string,
  init: RequestInit,
  label: string,
  onProgress?: (progress: number) => void
): Promise<Blob> {
  const response = await fetch(url, {
    ...init,
    mode: 'cors',
    credentials: 'omit',
  });
  if (!response.ok) {
    throw new Error(`${label} failed with HTTP ${response.status} ${response.statusText}`);
  }

  const totalBytes = Number(response.headers.get('content-length')) || 0;
  if (!response.body) {
    return await response.blob();
  }

  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let receivedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value as unknown as BlobPart);
      receivedBytes += value.byteLength;
      if (totalBytes > 0 && onProgress) {
        onProgress(Math.min(1, receivedBytes / totalBytes));
      }
    }
  }

  return new Blob(chunks, {
    type: response.headers.get('content-type') || 'application/octet-stream',
  });
}

const remoteMediaCache = new Map<string, Blob>();
const MAX_REMOTE_CACHE_BYTES = 512 * 1024 * 1024;
const MAX_SINGLE_CACHE_BYTES = 256 * 1024 * 1024;
let remoteCacheBytes = 0;

export function clearRemoteMediaCache(): void {
  remoteMediaCache.clear();
  remoteCacheBytes = 0;
}

function guessFileName(sourceUrl: string, fallbackName: string): string {
  try {
    const parsed = new URL(sourceUrl);
    const match = /\.([a-zA-Z0-9]{2,5})$/.exec(parsed.pathname);
    if (match) return `${fallbackName.replace(/\.[^.]+$/, '')}.${match[1].toLowerCase()}`;
  } catch {
    // Use the fallback name below.
  }
  return fallbackName;
}

async function obtainSourceFile(
  source: Blob | File | string,
  options: {
    corsProxy?: string;
    signal?: AbortSignal;
    label: string;
    fallbackName: string;
    onProgress?: (progress: number, stage?: string) => void;
  }
): Promise<WorkerFileInput> {
  if (typeof source !== 'string') {
    options.onProgress?.(0, `Preparing ${options.label}...`);
    const name = source instanceof File && source.name ? source.name : options.fallbackName;
    return { name, blob: source };
  }

  const proxy = options.corsProxy?.trim();
  const cacheKey = `${proxy || 'direct'}|${source}`;
  const cached = remoteMediaCache.get(cacheKey);
  if (cached) {
    if (options.signal?.aborted) {
      throw new DOMException('Browser render cancelled.', 'AbortError');
    }
    options.onProgress?.(1, `Using cached ${options.label}.`);
    return {
      name: guessFileName(source, options.fallbackName),
      blob: cached,
    };
  }

  const candidates: Array<{ url: string; viaProxy: boolean }> = [];
  if (proxy) {
    candidates.push({ url: buildProxyUrl(proxy, source), viaProxy: true });
  } else {
    candidates.push({ url: source, viaProxy: false });
  }

  let lastError: unknown = null;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    options.onProgress?.(
      0,
      candidate.viaProxy
        ? `Fetching ${options.label} through CORS proxy...`
        : `Fetching ${options.label}...`
    );
    try {
      const blob = await fetchWithProgress(
        candidate.url,
        { signal: options.signal },
        options.label,
        (p) => options.onProgress?.(p, `Downloading ${options.label} (${Math.round(p * 100)}%)`)
      );
      if (blob.size === 0) {
        throw new Error(`${options.label} was empty.`);
      }
      if (blob.size <= MAX_SINGLE_CACHE_BYTES && remoteCacheBytes + blob.size <= MAX_REMOTE_CACHE_BYTES) {
        remoteMediaCache.set(cacheKey, blob);
        remoteCacheBytes += blob.size;
      }
      return { name: guessFileName(source, options.fallbackName), blob };
    } catch (error) {
      if (isAbortError(error)) throw error;
      lastError = error;
    }
  }

  const proxyHint = proxy
    ? 'Verify your Cloudflare Worker URL is deployed, reachable, and forwarding the target media URL, or choose a local video file instead.'
    : 'Paste your required Cloudflare Worker CORS proxy URL above or upload the video file directly instead.';
  const detail = lastError instanceof Error ? ` (${lastError.message})` : '';
  throw new Error(
    `Could not read ${options.label} in the browser. Remote media hosts often block cross-origin reads (CORS). ${proxyHint}${detail}`
  );
}

async function executeRender(options: RenderClipOptions): Promise<Blob> {
  const start = Number(options.start);
  const end = Number(options.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    throw new Error('Invalid clip range: start must be >= 0 and end must be greater than start.');
  }

  if (options.signal?.aborted) {
    throw new DOMException('Browser render cancelled.', 'AbortError');
  }

  options.onProgress?.(0, 'Preparing source media for browser rendering...');
  const videoInput = await obtainSourceFile(options.source, {
    corsProxy: options.corsProxy,
    signal: options.signal,
    label: 'video',
    fallbackName: 'input.mp4',
    onProgress: options.onProgress,
  });

  let audioInput: WorkerFileInput | undefined;
  if (options.audioSource) {
    audioInput = await obtainSourceFile(options.audioSource, {
      corsProxy: options.corsProxy,
      signal: options.signal,
      label: 'audio track',
      fallbackName: 'input_audio.m4a',
      onProgress: options.onProgress,
    });
  }

  let backgroundImage: WorkerFileInput | undefined;
  if (options.reframe === 'fit-image' && options.backgroundImage) {
    backgroundImage = await obtainSourceFile(options.backgroundImage, {
      signal: options.signal,
      label: 'background image',
      fallbackName: 'background.png',
      onProgress: options.onProgress,
    });
  }

  if (options.signal?.aborted) {
    throw new DOMException('Browser render cancelled.', 'AbortError');
  }

  const jobId = createJobId();
  const request: WorkerRequest = {
    type: 'render',
    jobId,
    input: videoInput,
    audioInput,
    backgroundImage,
    start,
    end,
    aspectRatio: options.aspectRatio,
    resolution: options.resolution || '720p',
    reframe: options.reframe || 'crop',
    backgroundLayout: options.backgroundLayout,
    sourceWidth: options.sourceWidth,
    sourceHeight: options.sourceHeight,
    cropCenterX: options.cropCenterX,
    fps: options.fps,
    captions: options.captions,
    captionStyle: options.captionStyle,
  };

  // Fast path on the main thread: native WebCodecs hardware decode/encode.
  // Returns null when unsupported, then the FFmpeg.wasm worker handles the clip.
  if (!audioInput) {
    try {
      const fastOutput = await tryWebCodecsRender(
        {
          type: 'render',
          jobId,
          input: videoInput,
          backgroundImage,
          start,
          end,
          aspectRatio: options.aspectRatio,
          resolution: options.resolution || '720p',
          reframe: options.reframe || 'crop',
          backgroundLayout: options.backgroundLayout,
          sourceWidth: options.sourceWidth,
          sourceHeight: options.sourceHeight,
          cropCenterX: options.cropCenterX,
          fps: options.fps,
          captions: options.captions,
          captionStyle: options.captionStyle,
        },
        (progress, stage) => options.onProgress?.(progress, stage),
        options.signal
      );
      if (fastOutput) {
        options.onProgress?.(1, 'MP4 ready for local download.');
        return new Blob([fastOutput], { type: 'video/mp4' });
      }
    } catch (error) {
      if (isAbortError(error)) throw error;
      console.warn('[ffmpegClient] Fast render failed, using FFmpeg.wasm:', error);
    }
  }

  const slot = await acquireSlot(options.signal);

  return new Promise<Blob>((resolve, reject) => {
    const cleanupAbort = () => {
      options.signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      pendingJobs.delete(jobId);
      cleanupAbort();
      terminateFfmpegWorker();
      reject(new DOMException('Browser render cancelled.', 'AbortError'));
    };

    pendingJobs.set(jobId, {
      onProgress: options.onProgress,
      slot,
      resolve: (data) => {
        cleanupAbort();
        resolve(new Blob([data], { type: 'video/mp4' }));
      },
      reject: (error) => {
        cleanupAbort();
        reject(error);
      },
    });

    options.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      // Blob/File handles are structured-cloned by reference, so no file bytes are copied here.
      slot.worker.postMessage(request);
    } catch (error) {
      pendingJobs.delete(jobId);
      cleanupAbort();
      releaseSlot(slot);
      reject(toError(error, 'Failed to send render job to the FFmpeg worker.'));
    }
  });
}

/**
 * Render one clip entirely in the browser with FFmpeg.wasm.
 *
 *   const blob = await renderClip({
 *     source: fileOrStreamUrl,
 *     start: 0,
 *     end: 30,
 *     aspectRatio: '9:16',
 *     captions: [{ start: 0, end: 3, text: 'Hello world' }],
 *   });
 */
export function renderClip(options: RenderClipOptions): Promise<Blob> {
  if (!options || !options.source) {
    return Promise.reject(new Error('renderClip requires a source file, blob, or URL.'));
  }

  return executeRender(options);
}

/** Triggers a local browser download for a rendered Blob. */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
