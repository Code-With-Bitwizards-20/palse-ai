import { FFmpeg } from '@ffmpeg/ffmpeg';
import type { FFFSType } from '@ffmpeg/ffmpeg';

// String value of FFFSType.WORKERFS. Avoids a runtime enum import that the bundler cannot resolve.
const WORKERFS = 'WORKERFS' as FFFSType;
import { toBlobURL } from '@ffmpeg/util';
import { tryWebCodecsRender } from '../lib/fastRender';
import type {
  AspectRatio,
  BrowserResolution,
  CaptionCue,
  CaptionStyleInput,
  WorkerFileInput,
  WorkerRenderRequest,
  WorkerRequest,
  WorkerResponse,
} from '../lib/ffmpegTypes';

const workerScope = self as unknown as {
  postMessage: (message: WorkerResponse, transfer?: Transferable[]) => void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
};

const CORE_VERSION = '0.12.10';
const CORE_CDNS = [
  'https://cdn.jsdelivr.net/npm/@ffmpeg',
  'https://unpkg.com/@ffmpeg',
];
let activeThreads = 1;
let cachedFontBytes: Uint8Array | null = null;
const CORE_CACHE_NAME = 'pulsecut-ffmpeg-core-v1';
const FONT_URLS = [
  '/fonts/Anton-Regular.ttf',
  'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/anton/Anton-Regular.ttf',
];

let ffmpegInstance: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;
let activeJobId: string | null = null;
let logLines: string[] = [];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatNumber(value: number): string {
  return Number.isFinite(value) ? value.toFixed(3) : '0.000';
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return 'Unknown FFmpeg.wasm worker error';
  }
}

function postProgress(jobId: string, progress: number, stage?: string): void {
  workerScope.postMessage({
    type: 'progress',
    jobId,
    progress: clamp(progress, 0, 1),
    stage,
  });
}

async function cachedBlobUrl(url: string, mimeType: string): Promise<string> {
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(CORE_CACHE_NAME);
      let response = await cache.match(url);
      if (!response) {
        const fetched = await fetch(url, { mode: 'cors' });
        if (!fetched.ok) {
          throw new Error(`Failed to fetch ${url} (HTTP ${fetched.status})`);
        }
        try {
          await cache.put(url, fetched.clone());
        } catch {
          // Quota or private-mode failures are non-fatal; the fetched response is still usable.
        }
        response = fetched;
      }
      const buffer = await response.arrayBuffer();
      return URL.createObjectURL(new Blob([buffer], { type: mimeType }));
    } catch (error) {
      console.warn('[ffmpeg.worker] Cache API load failed, retrying without persistent cache:', error);
    }
  }
  return toBlobURL(url, mimeType);
}

async function ensureFfmpeg(): Promise<FFmpeg> {
  if (ffmpegInstance?.loaded) return ffmpegInstance;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    let lastError: unknown = null;

    // The multi-thread core uses SharedArrayBuffer, which needs cross-origin isolation
    // (COOP/COEP headers). It encodes 2-4x faster. Fall back to the single-thread core.
    const isolated =
      typeof SharedArrayBuffer !== 'undefined' &&
      Boolean((self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated);
    const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
    const mtThreads = clamp(cores - 1, 2, 4);
    const packages = isolated
      ? [
          { id: 'core-mt', mt: true, threads: mtThreads },
          { id: 'core', mt: false, threads: 1 },
        ]
      : [{ id: 'core', mt: false, threads: 1 }];
    const candidates: Array<{ baseUrl: string; mt: boolean; threads: number }> = [];
    for (const pkg of packages) {
      for (const cdn of CORE_CDNS) {
        candidates.push({ baseUrl: `${cdn}/${pkg.id}@${CORE_VERSION}/dist/umd`, mt: pkg.mt, threads: pkg.threads });
      }
    }

    for (const candidate of candidates) {
      const { baseUrl, mt, threads } = candidate;
      let instance: FFmpeg | null = null;
      try {
        instance = new FFmpeg();
        instance.on('log', ({ message }) => {
          logLines.push(message);
          if (logLines.length > 120) logLines.shift();
        });
        instance.on('progress', ({ progress }) => {
          if (!activeJobId) return;
          if (!Number.isFinite(progress)) return;
          postProgress(activeJobId, 0.05 + clamp(progress, 0, 1) * 0.9, 'Encoding clip with FFmpeg.wasm...');
        });

        const coreURL = await cachedBlobUrl(`${baseUrl}/ffmpeg-core.js`, 'text/javascript');
        const wasmURL = await cachedBlobUrl(`${baseUrl}/ffmpeg-core.wasm`, 'application/wasm');
        if (mt) {
          const workerURL = await cachedBlobUrl(`${baseUrl}/ffmpeg-core.worker.js`, 'text/javascript');
          await instance.load({ coreURL, wasmURL, workerURL });
        } else {
          await instance.load({ coreURL, wasmURL });
        }
        activeThreads = threads;
        ffmpegInstance = instance;
        return instance;
      } catch (error) {
        lastError = error;
        try {
          instance?.terminate();
        } catch {
          // Ignore cleanup failures on a partially initialized instance.
        }
      }
    }

    throw new Error(`Failed to load FFmpeg.wasm core: ${errorMessage(lastError)}`);
  })();

  try {
    return await loadPromise;
  } catch (error) {
    loadPromise = null;
    throw error;
  }
}

async function fetchFontBytes(): Promise<Uint8Array> {
  if (cachedFontBytes) return cachedFontBytes;
  let lastError: unknown = null;
  for (const fontUrl of FONT_URLS) {
    try {
      const response = await fetch(fontUrl, { mode: 'cors' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      cachedFontBytes = new Uint8Array(await response.arrayBuffer());
      return cachedFontBytes;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`Unable to load caption font (${errorMessage(lastError)}).`);
}

function getDimensions(
  aspectRatio: AspectRatio,
  resolution: BrowserResolution = '720p'
): { width: number; height: number } {
  const base =
    aspectRatio === '9:16'
      ? { width: 1080, height: 1920 }
      : aspectRatio === '1:1'
        ? { width: 1080, height: 1080 }
        : aspectRatio === '4:5'
          ? { width: 1080, height: 1350 }
          : { width: 1920, height: 1080 };

  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  if (resolution === '2k') {
    return { width: even((base.width * 4) / 3), height: even((base.height * 4) / 3) };
  }
  if (resolution === '1080p') return base;

  return {
    width: even(base.width * (2 / 3)),
    height: even(base.height * (2 / 3)),
  };
}

function hexToFfmpegColor(input: string | undefined, alpha?: number): string {
  const fallback = '0xFFFFFF';
  if (!input) return alpha === undefined ? fallback : `${fallback}@${clamp(alpha, 0, 1).toFixed(2)}`;
  const clean = input.trim().replace(/^#/, '');
  const expanded =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) return fallback;
  const color = `0x${expanded.toUpperCase()}`;
  return alpha === undefined ? color : `${color}@${clamp(alpha, 0, 1).toFixed(2)}`;
}

function wrapCaptionText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const words = clean.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length > maxChars && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, 3).join('\n');
}

interface PreparedCaption {
  fileName: string;
  text: string;
  start: number;
  end: number;
}

function prepareCaptions(
  captions: CaptionCue[] | undefined,
  style: CaptionStyleInput | undefined,
  clipStart: number,
  clipDuration: number,
  outWidth: number,
  outHeight: number,
  fontSize: number
): PreparedCaption[] {
  if (!captions || captions.length === 0) return [];
  const maxChars = Math.max(12, Math.floor((outWidth * 0.86) / (fontSize * 0.58)));
  const prepared: PreparedCaption[] = [];

  captions.forEach((cue, index) => {
    if (!cue || typeof cue.text !== 'string') return;
    const rawStart = Number(cue.start);
    const rawEnd = Number(cue.end);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) return;

    const relStart = clamp(rawStart - clipStart, 0, clipDuration);
    const relEnd = clamp(rawEnd - clipStart, 0, clipDuration);
    if (relEnd <= relStart + 0.05) return;

    const rawText = style?.uppercase ? cue.text.toUpperCase() : cue.text;
    const wrapped = wrapCaptionText(rawText, maxChars);
    if (!wrapped) return;

    prepared.push({
      fileName: `cap_${index}.txt`,
      text: wrapped,
      start: relStart,
      end: relEnd,
    });
  });

  return prepared;
}

function buildDrawtextChain(
  prepared: PreparedCaption[],
  style: CaptionStyleInput | undefined,
  fontSize: number
): string {
  if (prepared.length === 0) return '';

  const fontColor = hexToFfmpegColor(style?.textColor ?? '#FFFFFF');
  const bgColor = hexToFfmpegColor(style?.backgroundColor ?? '#000000', style?.backgroundOpacity ?? 0.75);
  const xPercent = clamp(style?.xPercent ?? 50, 0, 100);
  const yPercent = clamp(style?.yPercent ?? 78, 0, 100);
  const borderWidth = Math.max(4, Math.round(fontSize * 0.28));
  const lineSpacing = Math.max(2, Math.round(fontSize * 0.14));

  return prepared
    .map(
      (cue) =>
        `drawtext=fontfile=caption-font.ttf:textfile=${cue.fileName}:expansion=none:` +
        `fontsize=${fontSize}:fontcolor=${fontColor}:box=1:boxcolor=${bgColor}:boxborderw=${borderWidth}:` +
        `line_spacing=${lineSpacing}:x=w*${(xPercent / 100).toFixed(4)}-text_w/2:y=h*${(yPercent / 100).toFixed(4)}-text_h/2:` +
        `enable='between(t,${formatNumber(cue.start)},${formatNumber(cue.end)})'`
    )
    .join(',');
}

function safeExtension(name: string, fallback: string): string {
  const match = /\.([a-zA-Z0-9]{1,5})$/.exec(name || '');
  return match ? match[1].toLowerCase() : fallback;
}

function buildFileCleanupList(extraNames: string[]): string[] {
  return Array.from(
    new Set([
      'input_video',
      'background_image.png',
      'background_image.jpg',
      'background_image.jpeg',
      'background_image.webp',
      'input_audio',
      'input_video.mp4',
      'input_video.webm',
      'input_video.mkv',
      'input_video.mov',
      'input_audio.mp4',
      'input_audio.m4a',
      'input_audio.webm',
      'input_audio.opus',
      'caption-font.ttf',
      'output.mp4',
      ...extraNames,
    ])
  );
}

async function handleRender(request: WorkerRenderRequest): Promise<void> {
  const { jobId } = request;
  activeJobId = jobId;
  logLines = [];

  let ffmpeg: FFmpeg | null = null;
  let videoFileName: string | null = null;
  let audioFileName: string | null = null;
  let backgroundFileName: string | null = null;
  const captionFiles: string[] = [];
  const mountedDirs: string[] = [];

  try {
    const start = Math.max(0, Number(request.start) || 0);
    const end = Number(request.end) || 0;
    const duration = end - start;
    if (!Number.isFinite(duration) || duration <= 0.05) {
      throw new Error('Invalid clip range: end time must be greater than start time.');
    }

    // Fast path: native WebCodecs hardware decode/encode (no FFmpeg.wasm).
    // Returns null when unsupported, then FFmpeg.wasm below handles the clip.
    const fastOutput = await tryWebCodecsRender(request, (progress, stage) => {
      postProgress(jobId, progress, stage);
    });
    if (fastOutput) {
      postProgress(jobId, 1, 'MP4 ready for local download.');
      workerScope.postMessage({ type: 'result', jobId, data: fastOutput }, [fastOutput]);
      return;
    }

    postProgress(jobId, 0.01, 'Loading FFmpeg.wasm core in your browser (first run downloads ~30 MB from CDN)...');
    ffmpeg = await ensureFfmpeg();

    const outWidth = getDimensions(request.aspectRatio, request.resolution).width;
    const outHeight = getDimensions(request.aspectRatio, request.resolution).height;

    const mountInput = async (input: WorkerFileInput, fileName: string): Promise<string> => {
      const dir = `/mount_${mountedDirs.length}`;
      await ffmpeg!.createDir(dir).catch(() => undefined);
      await ffmpeg!.mount(WORKERFS, { blobs: [{ name: fileName, data: input.blob }] }, dir);
      mountedDirs.push(dir);
      return `${dir}/${fileName}`;
    };

    const videoExt = safeExtension(request.input.name, 'mp4');
    videoFileName = `input_video.${videoExt}`;
    postProgress(jobId, 0.03, 'Mounting source video (reads directly from your PC, no memory copy)...');
    videoFileName = await mountInput(request.input, videoFileName);

    if (request.audioInput) {
      const audioExt = safeExtension(request.audioInput.name, 'm4a');
      audioFileName = await mountInput(request.audioInput, `input_audio.${audioExt}`);
    }

    if (request.reframe === 'fit-image' && request.backgroundImage) {
      const bgExt = safeExtension(request.backgroundImage.name, 'png');
      backgroundFileName = await mountInput(request.backgroundImage, `background_image.${bgExt}`);
    }

    const captionStyle = request.captionStyle || {};
    const scale = Math.min(outWidth, outHeight) / 1080;
    const fontSize = Math.max(16, Math.round((captionStyle.fontSize ?? 54) * scale));
    const preparedCaptions = prepareCaptions(
      request.captions,
      captionStyle,
      start,
      duration,
      outWidth,
      outHeight,
      fontSize
    );

    if (preparedCaptions.length > 0) {
      const fontBytes = await fetchFontBytes();
      await ffmpeg.writeFile('caption-font.ttf', fontBytes);
      const encoder = new TextEncoder();
      for (const cue of preparedCaptions) {
        await ffmpeg.writeFile(cue.fileName, encoder.encode(cue.text));
        captionFiles.push(cue.fileName);
      }
    }

    const drawtextChain = buildDrawtextChain(preparedCaptions, captionStyle, fontSize);
    const cropCenterX = clamp(request.cropCenterX ?? 50, 0, 100) / 100;
    const fpsValue = request.fps && request.fps > 0 ? Math.round(request.fps) : 0;
    // Drop extra frames BEFORE scaling so the scaler does less work on 60 fps sources.
    const fpsPrefix = fpsValue > 0 ? `fps=${fpsValue},` : '';
    const scaleCrop = `scale=${outWidth}:${outHeight}:force_original_aspect_ratio=increase,crop=${outWidth}:${outHeight}:(iw-ow)*${cropCenterX.toFixed(3)}:(ih-oh)*0.5`;
    const roundEven = (value: number) => Math.max(2, Math.floor(value / 2) * 2);
    // Keep the whole source frame (no crop) and force even sizes for yuv420p.
    const scaleFit =
      `scale=${outWidth}:${outHeight}:force_original_aspect_ratio=decrease,setsar=1,` +
      `pad=ceil(iw/2)*2:ceil(ih/2)*2:(ow-iw)/2:(oh-ih)/2:color=black`;
    const drawtextSuffix = () => (drawtextChain ? `,${drawtextChain}` : '');

    let simpleFilter = `${fpsPrefix}${scaleCrop}`;
    let complexFilter: string | null = null;

    if (request.reframe === 'fit-image' && backgroundFileName) {
      const bgInputIndex = audioFileName ? 2 : 1;
      const srcW = Number(request.sourceWidth) || 0;
      const srcH = Number(request.sourceHeight) || 0;
      let barHeight = 0;
      if (request.backgroundLayout === 'bars' && srcW > 0 && srcH > 0) {
        const fit = Math.min(outWidth / srcW, outHeight / srcH);
        const fgHeight = Math.min(outHeight, roundEven(srcH * fit));
        barHeight = roundEven((outHeight - fgHeight) / 2);
      }
      if (barHeight >= 4) {
        // Full landscape video stays in the middle. The whole logo image is fitted
        // (never cropped) into the top bar and the bottom bar on a black frame.
        complexFilter =
          `[0:v]${fpsPrefix}${scaleFit}[fgs];` +
          `[${bgInputIndex}:v]format=rgba,split=2[logoA][logoB];` +
          `color=c=black:s=${outWidth}x${outHeight}:r=${fpsValue || 30}[bgb];` +
          `[logoA]scale=${outWidth}:${barHeight}:force_original_aspect_ratio=decrease,setsar=1[lt];` +
          `[bgb][lt]overlay=(W-w)/2:(${barHeight}-h)/2[bg1];` +
          `[logoB]scale=${outWidth}:${barHeight}:force_original_aspect_ratio=decrease,setsar=1[lb];` +
          `[bg1][lb]overlay=(W-w)/2:H-${barHeight}+(${barHeight}-h)/2[bg2];` +
          `[bg2][fgs]overlay=(W-w)/2:(H-h)/2:shortest=1${drawtextSuffix()}[vout]`;
      } else {
        complexFilter =
          `[0:v]${fpsPrefix}${scaleFit}[fgs];` +
          `[${bgInputIndex}:v]scale=${outWidth}:${outHeight}:force_original_aspect_ratio=increase,crop=${outWidth}:${outHeight},setsar=1[bgs];` +
          `[bgs][fgs]overlay=(W-w)/2:(H-h)/2:shortest=1${drawtextSuffix()}[vout]`;
      }
    } else if (request.reframe === 'fit-blur') {
      complexFilter =
        `[0:v]${fpsPrefix}split=2[bg][fg];` +
        `[bg]scale=${outWidth}:${outHeight}:force_original_aspect_ratio=increase,crop=${outWidth}:${outHeight},boxblur=20:2[bgb];` +
        `[fg]${scaleFit}[fgs];` +
        `[bgb][fgs]overlay=(W-w)/2:(H-h)/2${drawtextSuffix()}[vout]`;
    } else if (drawtextChain) {
      simpleFilter = `${simpleFilter},${drawtextChain}`;
    }

    const inputArgs: string[] = ['-ss', formatNumber(start), '-i', videoFileName];
    if (audioFileName) {
      inputArgs.push('-ss', formatNumber(start), '-i', audioFileName);
    }
    if (backgroundFileName) {
      inputArgs.push('-loop', '1', '-framerate', String(fpsValue || 30), '-i', backgroundFileName);
    }
    inputArgs.push('-t', formatNumber(duration));

    const audioMap = audioFileName ? '1:a:0?' : '0:a:0?';
    const args: string[] = [...inputArgs];
    if (activeThreads > 1) {
      // Let scaling, blur, overlay and drawtext use all worker threads too.
      args.push('-filter_threads', String(activeThreads));
      if (complexFilter) args.push('-filter_complex_threads', String(activeThreads));
    }
    if (complexFilter) {
      args.push('-filter_complex', complexFilter, '-map', '[vout]');
      args.push('-map', audioMap);
    } else {
      args.push('-map', '0:v:0', '-map', audioMap);
      args.push('-vf', simpleFilter);
    }

    if (activeThreads > 1) {
      args.push('-threads', String(activeThreads));
    }
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '26',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-ar',
      '44100',
      '-ac',
      '2',
      '-y',
      'output.mp4'
    );

    postProgress(jobId, 0.05, 'Cutting, reframing and burning captions with FFmpeg.wasm...');
    const exitCode = await ffmpeg.exec(args);
    if (exitCode !== 0) {
      const tail = logLines.slice(-12).join('\n');
      throw new Error(`FFmpeg.wasm exited with code ${exitCode}.${tail ? `\n${tail}` : ''}`);
    }

    postProgress(jobId, 0.97, 'Finalizing MP4 container...');
    const output = await ffmpeg.readFile('output.mp4');
    if (!(output instanceof Uint8Array)) {
      throw new Error('FFmpeg.wasm produced an unexpected non-binary output.');
    }
    const outputBuffer = output.slice().buffer;
    postProgress(jobId, 1, 'MP4 ready for local download.');
    workerScope.postMessage({ type: 'result', jobId, data: outputBuffer }, [outputBuffer]);
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      jobId,
      message: errorMessage(error),
    });
  } finally {
    if (ffmpeg) {
      const cleanupNames = buildFileCleanupList([...captionFiles]);
      for (const name of cleanupNames) {
        try {
          await ffmpeg.deleteFile(name);
        } catch {
          // File was never created for this job — safe to ignore.
        }
      }
      for (const dir of mountedDirs) {
        try {
          await ffmpeg.unmount(dir);
        } catch {
          // Mount may already be gone — safe to ignore.
        }
        try {
          await ffmpeg.deleteDir(dir);
        } catch {
          // Directory may already be gone — safe to ignore.
        }
      }
    }
    activeJobId = null;
    logLines = [];
  }
}

workerScope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (!request || typeof request !== 'object') return;

  if (request.type === 'preload') {
    try {
      await ensureFfmpeg();
      workerScope.postMessage({ type: 'loaded', jobId: request.jobId });
    } catch (error) {
      workerScope.postMessage({ type: 'error', jobId: request.jobId, message: errorMessage(error) });
    }
    return;
  }

  if (request.type === 'render') {
    await handleRender(request);
  }
};
