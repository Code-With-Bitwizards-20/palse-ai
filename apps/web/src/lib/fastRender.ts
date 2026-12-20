/**
 * Lightning-fast render path using the browser's native WebCodecs hardware
 * decoder/encoder (GPU) and mediabunny range reads. It reads only the bytes
 * around the clip range, so a 3 GB / 100 min source opens in milliseconds.
 *
 * Returns null when the browser cannot run this path (or any error occurs),
 * so the caller falls back to the FFmpeg.wasm renderer.
 */
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { Input, BlobSource, ALL_FORMATS, CanvasSink, AudioSampleSink } from 'mediabunny';
import type { AspectRatio, BrowserResolution, CaptionStyleInput, WorkerRenderRequest } from './ffmpegTypes';

const FONT_URLS = [
  '/fonts/Anton-Regular.ttf',
  'https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/anton/Anton-Regular.ttf',
];

let cachedFontBytes: Uint8Array | null = null;

interface H264Choice {
  codec: string;
  hardwareAcceleration: HardwareAcceleration;
}

const encoderChoices = new Map<string, H264Choice | null>();

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

function roundEven(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function getOutDimensions(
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

  if (resolution === '2k') {
    return { width: even((base.width * 4) / 3), height: even((base.height * 4) / 3) };
  }
  if (resolution === '1080p') return base;
  return {
    width: even(base.width * (2 / 3)),
    height: even(base.height * (2 / 3)),
  };
}

function cssColor(input: string | undefined, alpha: number): string {
  const fallback = '#FFFFFF';
  if (!input) return `rgba(255,255,255,${clamp(alpha, 0, 1).toFixed(2)})`;
  const clean = input.trim().replace(/^#/, '');
  const expanded =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const hex = /^[0-9a-fA-F]{6}$/.test(expanded) ? expanded : fallback.slice(1);
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${clamp(alpha, 0, 1).toFixed(2)})`;
}

function wrapLines(text: string, maxChars: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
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
  return lines.slice(0, 3);
}

function wrapCaptionText(text: string, maxChars: number): string {
  return wrapLines(text, maxChars).join('\n');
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
  throw lastError instanceof Error ? lastError : new Error('Caption font could not be loaded.');
}

async function selectH264Config(
  width: number,
  height: number,
  bitrate: number,
  framerate: number
): Promise<H264Choice | null> {
  const candidates: H264Choice[] = [
    { codec: 'avc1.640033', hardwareAcceleration: 'prefer-hardware' },
    { codec: 'avc1.4d4028', hardwareAcceleration: 'prefer-hardware' },
    { codec: 'avc1.42e01e', hardwareAcceleration: 'prefer-hardware' },
    { codec: 'avc1.640033', hardwareAcceleration: 'no-preference' },
    { codec: 'avc1.4d4028', hardwareAcceleration: 'no-preference' },
    { codec: 'avc1.42e01e', hardwareAcceleration: 'no-preference' },
  ];
  const makeConfig = (choice: H264Choice): VideoEncoderConfig => ({
    codec: choice.codec,
    width,
    height,
    bitrate,
    framerate,
    hardwareAcceleration: choice.hardwareAcceleration,
  });

  for (const choice of candidates) {
    const key = `${choice.codec}|${choice.hardwareAcceleration}|${width}x${height}|${bitrate}|${framerate}`;
    if (encoderChoices.has(key)) {
      const cached = encoderChoices.get(key);
      if (cached) return cached;
      continue;
    }
    try {
      const result = await VideoEncoder.isConfigSupported(makeConfig(choice));
      if (result.supported) {
        encoderChoices.set(key, choice);
        return choice;
      }
    } catch {
      // Try the next profile / acceleration mode.
    }
    encoderChoices.set(key, null);
  }
  return null;
}

function waitForQueue(
  encoder: { encodeQueueSize: number; addEventListener: EventTarget['addEventListener']; removeEventListener: EventTarget['removeEventListener'] },
  threshold: number
): Promise<void> {
  if (encoder.encodeQueueSize <= threshold) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        encoder.removeEventListener('dequeue', check);
      } catch {
        // Ignore listener cleanup failures.
      }
      resolve();
    };
    const check = () => {
      if (encoder.encodeQueueSize <= threshold) finish();
    };
    const timer = setTimeout(finish, 250);
    try {
      encoder.addEventListener('dequeue', check);
    } catch {
      finish();
    }
  });
}

interface PreparedCue {
  lines: string[];
  start: number;
  end: number;
}

function drawCaptions(
  ctx: OffscreenCanvasRenderingContext2D,
  cues: PreparedCue[],
  time: number,
  outW: number,
  outH: number,
  fontSize: number,
  fontFamily: string,
  style: CaptionStyleInput
): void {
  const x = outW * clamp((style.xPercent ?? 50) / 100, 0, 1);
  const y = outH * clamp((style.yPercent ?? 78) / 100, 0, 1);
  const fontColor = cssColor(style.textColor ?? '#FFFFFF', 1);
  const bgColor = cssColor(style.backgroundColor ?? '#000000', style.backgroundOpacity ?? 0.75);
  const border = Math.max(4, Math.round(fontSize * 0.28));
  const lineSpacing = Math.max(2, Math.round(fontSize * 0.14));
  const lineHeight = fontSize + lineSpacing;

  ctx.font = `${fontSize}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const cue of cues) {
    if (time < cue.start || time >= cue.end) continue;
    const blockHeight = cue.lines.length * lineHeight;
    let lineY = y - blockHeight / 2 + lineHeight / 2;
    for (const line of cue.lines) {
      const textWidth = ctx.measureText(line).width;
      ctx.fillStyle = bgColor;
      ctx.fillRect(
        x - textWidth / 2 - border,
        lineY - fontSize / 2 - border,
        textWidth + border * 2,
        fontSize + border * 2
      );
      ctx.fillStyle = fontColor;
      ctx.fillText(line, x, lineY);
      lineY += lineHeight;
    }
  }
}

// The hardware path runs on the page main thread (workers cannot load the
// split library chunks). Limit it to 2 clips at a time so the GPU encoder and
// memory stay healthy even for large batches.
const MAX_FAST_CONCURRENT = 2;
let fastActive = 0;
const fastWaiters: Array<{ resolve: () => void; signal?: AbortSignal; onAbort?: () => void }> = [];

function acquireFastSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Browser render cancelled.', 'AbortError'));
  }
  if (fastActive < MAX_FAST_CONCURRENT) {
    fastActive += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const waiter: { resolve: () => void; signal?: AbortSignal; onAbort?: () => void } = {
      resolve,
      signal,
    };
    if (signal) {
      waiter.onAbort = () => {
        const index = fastWaiters.indexOf(waiter);
        if (index >= 0) fastWaiters.splice(index, 1);
        reject(new DOMException('Browser render cancelled.', 'AbortError'));
      };
      signal.addEventListener('abort', waiter.onAbort, { once: true });
    }
    fastWaiters.push(waiter);
  });
}

function releaseFastSlot(): void {
  const next = fastWaiters.shift();
  if (!next) {
    fastActive = Math.max(0, fastActive - 1);
    return;
  }
  if (next.signal && next.onAbort) next.signal.removeEventListener('abort', next.onAbort);
  next.resolve();
}

function abortError(): Error {
  return new DOMException('Browser render cancelled.', 'AbortError');
}

export async function tryWebCodecsRender(
  request: WorkerRenderRequest,
  onProgress: (progress: number, stage?: string) => void,
  signal?: AbortSignal
): Promise<ArrayBuffer | null> {
  await acquireFastSlot(signal);
  try {
    return await runWebCodecsRender(request, onProgress, signal);
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      throw abortError();
    }
    console.warn('[fastRender] Hardware path unavailable, using FFmpeg.wasm fallback:', error);
    return null;
  } finally {
    releaseFastSlot();
  }
}

async function runWebCodecsRender(
  request: WorkerRenderRequest,
  onProgress: (progress: number, stage?: string) => void,
  signal?: AbortSignal
): Promise<ArrayBuffer | null> {
  if (
    typeof VideoEncoder === 'undefined' ||
    typeof VideoDecoder === 'undefined' ||
    typeof AudioEncoder === 'undefined' ||
    typeof OffscreenCanvas === 'undefined' ||
    typeof VideoFrame === 'undefined'
  ) {
    return null;
  }
  // Separate audio source or unknown browser APIs: let FFmpeg.wasm handle it.
  if (request.audioInput) return null;

  const start = Math.max(0, Number(request.start) || 0);
  const end = Number(request.end) || 0;
  const duration = end - start;
  if (!Number.isFinite(duration) || duration <= 0.05) return null;

  const fps = Math.max(1, Math.round(request.fps && request.fps > 0 ? request.fps : 30));
  const { width: outW, height: outH } = getOutDimensions(
    request.aspectRatio,
    request.resolution || '720p'
  );

  onProgress(0.03, 'Reading clip with the browser hardware decoder (fast path)...');
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(request.input.blob),
  });

  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) return null;
    if (!(await videoTrack.canDecode())) return null;

    const srcW = Math.round(videoTrack.displayWidth) || Number(request.sourceWidth) || 0;
    const srcH = Math.round(videoTrack.displayHeight) || Number(request.sourceHeight) || 0;
    if (srcW < 2 || srcH < 2) return null;

    // ── Audio: use WebCodecs AAC encode, else fall back to FFmpeg.wasm ──
    const audioTrack = await input.getPrimaryAudioTrack();
    let audioConfig: { sampleRate: number; channels: number } | null = null;
    if (audioTrack) {
      if (!(await audioTrack.canDecode())) return null;
      const sampleRate = Math.round(audioTrack.sampleRate);
      const channels = Math.round(audioTrack.numberOfChannels);
      // Multichannel audio: let FFmpeg.wasm handle the downmix.
      if (!Number.isFinite(sampleRate) || sampleRate <= 0 || channels < 1 || channels > 2) {
        return null;
      }
      try {
        const check = await AudioEncoder.isConfigSupported({
          codec: 'mp4a.40.2',
          sampleRate,
          numberOfChannels: channels,
          bitrate: 128_000,
        });
        if (!check.supported) return null;
      } catch {
        return null;
      }
      audioConfig = { sampleRate, channels };
    }

    // ── Video encoder: hardware H.264 if the browser has it ──
    const pixels = outW * outH;
    const baseBitrate = pixels <= 1_100_000 ? 4_500_000 : pixels <= 2_300_000 ? 8_000_000 : 14_000_000;
    const bitrate = Math.round(baseBitrate * (fps > 30 ? 1.4 : 1));
    const selected = await selectH264Config(outW, outH, bitrate, fps);
    if (!selected) return null;

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: 'avc', width: outW, height: outH },
      ...(audioConfig
        ? {
            audio: {
              codec: 'aac',
              numberOfChannels: audioConfig.channels,
              sampleRate: audioConfig.sampleRate,
            },
          }
        : {}),
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    const canvas = new OffscreenCanvas(outW, outH);
    const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) return null;

    // ── Captions ──
    const style = request.captionStyle || {};
    const scale = Math.min(outW, outH) / 1080;
    const fontSize = Math.max(16, Math.round((style.fontSize ?? 54) * scale));
    const maxChars = Math.max(12, Math.floor((outW * 0.86) / (fontSize * 0.58)));
    const cues: PreparedCue[] = [];
    (request.captions || []).forEach((cue) => {
      if (!cue || typeof cue.text !== 'string') return;
      const rawStart = Number(cue.start);
      const rawEnd = Number(cue.end);
      if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) return;
      const relStart = clamp(rawStart - start, 0, duration);
      const relEnd = clamp(rawEnd - start, 0, duration);
      if (relEnd <= relStart + 0.05) return;
      const rawText = style.uppercase ? cue.text.toUpperCase() : cue.text;
      const wrapped = wrapCaptionText(rawText, maxChars);
      if (!wrapped) return;
      cues.push({ lines: wrapped.split('\n'), start: relStart, end: relEnd });
    });

    let fontFamily = 'Arial, Helvetica, sans-serif';
    if (cues.length > 0) {
      try {
        const fontSet =
          typeof document !== 'undefined'
            ? document.fonts
            : (self as unknown as { fonts?: FontFaceSet }).fonts;
        const fontBytes = await fetchFontBytes();
        const face = new FontFace('PaltCaption', fontBytes as unknown as BufferSource);
        await face.load();
        if (fontSet) {
          fontSet.add(face);
          fontFamily = '"PaltCaption", Arial, Helvetica, sans-serif';
        }
      } catch {
        // Keep the system font fallback.
      }
    }

    // ── Reframe / background layout ──
    const reframe = request.reframe || 'crop';
    const mode: 'crop' | 'fit-blur' | 'fit-image' =
      reframe === 'fit-image' && request.backgroundImage
        ? 'fit-image'
        : reframe === 'fit-blur'
          ? 'fit-blur'
          : 'crop';
    const decoderOptions = { hardwareAcceleration: 'no-preference' as const };

    let sink: CanvasSink;
    let bgCanvas: OffscreenCanvas | null = null;
    let smallCanvas: OffscreenCanvas | null = null;
    let smallCtx: OffscreenCanvasRenderingContext2D | null = null;
    let fg: { x: number; y: number; w: number; h: number } | null = null;

    if (mode === 'crop') {
      const targetAspect = outW / outH;
      const srcAspect = srcW / srcH;
      let crop: { left: number; top: number; width: number; height: number };
      if (srcAspect > targetAspect) {
        const cw = Math.max(2, Math.round(srcH * targetAspect));
        const ch = srcH;
        const centerX = clamp((request.cropCenterX ?? 50) / 100, 0, 1);
        crop = { left: Math.round((srcW - cw) * centerX), top: 0, width: cw, height: ch };
      } else {
        const cw = srcW;
        const ch = Math.max(2, Math.round(srcW / targetAspect));
        crop = { left: 0, top: Math.round((srcH - ch) / 2), width: cw, height: ch };
      }
      sink = new CanvasSink(videoTrack, {
        width: outW,
        height: outH,
        fit: 'cover',
        crop,
        poolSize: 2,
        decoderOptions,
      });
    } else {
      sink = new CanvasSink(videoTrack, {
        width: srcW,
        height: srcH,
        fit: 'fill',
        poolSize: 2,
        decoderOptions,
      });
      const fit = Math.min(outW / srcW, outH / srcH);
      const fw = srcW * fit;
      const fh = srcH * fit;

      if (mode === 'fit-image' && request.backgroundImage) {
        let bitmap: ImageBitmap;
        try {
          bitmap = await createImageBitmap(request.backgroundImage.blob);
        } catch {
          return null;
        }
        bgCanvas = new OffscreenCanvas(outW, outH);
        const bgCtx = bgCanvas.getContext('2d', { alpha: false });
        if (!bgCtx) {
          bitmap.close();
          return null;
        }
        bgCtx.fillStyle = '#000000';
        bgCtx.fillRect(0, 0, outW, outH);
        let usedBars = false;
        if (request.backgroundLayout === 'bars') {
          const fgHeight = Math.min(outH, roundEven(srcH * fit));
          const barHeight = roundEven((outH - fgHeight) / 2);
          if (barHeight >= 4) {
            const drawLogo = (barTop: number) => {
              const s = Math.min(outW / bitmap.width, barHeight / bitmap.height);
              const w = bitmap.width * s;
              const h = bitmap.height * s;
              bgCtx.drawImage(bitmap, (outW - w) / 2, barTop + (barHeight - h) / 2, w, h);
            };
            drawLogo(0);
            drawLogo(outH - barHeight);
            fg = { x: (outW - fw) / 2, y: (outH - fgHeight) / 2, w: fw, h: fgHeight };
            usedBars = true;
          }
        }
        if (!usedBars) {
          const s = Math.max(outW / bitmap.width, outH / bitmap.height);
          const w = bitmap.width * s;
          const h = bitmap.height * s;
          bgCtx.drawImage(bitmap, (outW - w) / 2, (outH - h) / 2, w, h);
          fg = { x: (outW - fw) / 2, y: (outH - fh) / 2, w: fw, h: fh };
        }
        bitmap.close();
      } else {
        fg = { x: (outW - fw) / 2, y: (outH - fh) / 2, w: fw, h: fh };
        smallCanvas = new OffscreenCanvas(
          Math.max(16, Math.round(outW / 8)),
          Math.max(16, Math.round(outH / 8))
        );
        smallCtx = smallCanvas.getContext('2d', { alpha: false });
        if (!smallCtx) return null;
      }
    }

    const activeFg = fg;
    const renderFrame = (
      src: OffscreenCanvas | HTMLCanvasElement | null,
      time: number
    ): void => {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'low';
      ctx.globalAlpha = 1;

      if (mode === 'crop') {
        if (src) {
          ctx.drawImage(src as CanvasImageSource, 0, 0, outW, outH);
        } else {
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, outW, outH);
        }
      } else if (mode === 'fit-image' && bgCanvas) {
        ctx.drawImage(bgCanvas, 0, 0, outW, outH);
        if (src && activeFg) {
          ctx.drawImage(src as CanvasImageSource, activeFg.x, activeFg.y, activeFg.w, activeFg.h);
        }
      } else {
        // Fit + Blur: fast low-resolution blur (upscaled soft background).
        if (src && smallCanvas && smallCtx) {
          const sw = smallCanvas.width;
          const sh = smallCanvas.height;
          const s = Math.max(sw / srcW, sh / srcH);
          const dw = srcW * s;
          const dh = srcH * s;
          smallCtx.drawImage(src as CanvasImageSource, (sw - dw) / 2, (sh - dh) / 2, dw, dh);
          ctx.drawImage(smallCanvas, 0, 0, outW, outH);
        } else {
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, outW, outH);
        }
        if (src && activeFg) {
          ctx.drawImage(src as CanvasImageSource, activeFg.x, activeFg.y, activeFg.w, activeFg.h);
        }
      }

      if (cues.length > 0) {
        drawCaptions(ctx, cues, time, outW, outH, fontSize, fontFamily, style);
      }
    };

    // ── Encode video ──
    let encoderError: Error | null = null;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          muxer.addVideoChunk(chunk, meta);
        } catch (error) {
          encoderError = encoderError || (error as Error);
        }
      },
      error: (error) => {
        encoderError = encoderError || (error as Error);
      },
    });
    encoder.configure({
      codec: selected.codec,
      width: outW,
      height: outH,
      bitrate,
      framerate: fps,
      hardwareAcceleration: selected.hardwareAcceleration,
    });

    const totalFrames = Math.max(1, Math.round(duration * fps));
    const frameDurUs = Math.round(1_000_000 / fps);
    const keyInterval = Math.max(1, Math.round(fps * 2));

    const sourceTimestamps = async function* (): AsyncGenerator<number> {
      for (let i = 0; i < totalFrames; i += 1) {
        yield Math.min(end - 0.0005, start + i / fps);
      }
    };

    let fi = 0;
    let lastSrc: OffscreenCanvas | HTMLCanvasElement | null = null;
    onProgress(0.08, `Rendering with hardware encoder (${outW}x${outH} @ ${fps} fps)...`);

    const encodeFrame = (src: OffscreenCanvas | HTMLCanvasElement | null, index: number) => {
      renderFrame(src, index / fps);
      const frame = new VideoFrame(canvas, {
        timestamp: index * frameDurUs,
        duration: frameDurUs,
      });
      try {
        encoder.encode(frame, { keyFrame: index % keyInterval === 0 });
      } finally {
        frame.close();
      }
    };

    for await (const wrapped of sink.canvasesAtTimestamps(sourceTimestamps())) {
      if (signal?.aborted) throw abortError();
      if (encoderError) throw encoderError;
      if (wrapped && wrapped.canvas) lastSrc = wrapped.canvas;
      encodeFrame(lastSrc, fi);
      fi += 1;
      if (fi >= totalFrames) break;
      if (encoder.encodeQueueSize > 8) await waitForQueue(encoder, 4);
      if (fi % 5 === 0) {
        onProgress(
          0.08 + Math.min(1, fi / totalFrames) * 0.82,
          `Rendering frame ${fi}/${totalFrames} with hardware encoder...`
        );
      }
    }

    // Fill missing tail frames (for example, a source that ends a bit early).
    while (fi < totalFrames) {
      if (encoderError) throw encoderError;
      encodeFrame(lastSrc, fi);
      fi += 1;
      if (encoder.encodeQueueSize > 8) await waitForQueue(encoder, 4);
    }

    if (encoderError) throw encoderError;
    await encoder.flush();
    if (encoderError) throw encoderError;
    encoder.close();

    // ── Encode audio ──
    if (audioTrack && audioConfig) {
      onProgress(0.92, 'Encoding audio...');
      const audioSink = new AudioSampleSink(audioTrack);
      let audioError: Error | null = null;
      const audioEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          try {
            muxer.addAudioChunk(chunk, meta);
          } catch (error) {
            audioError = audioError || (error as Error);
          }
        },
        error: (error) => {
          audioError = audioError || (error as Error);
        },
      });
      audioEncoder.configure({
        codec: 'mp4a.40.2',
        sampleRate: audioConfig.sampleRate,
        numberOfChannels: audioConfig.channels,
        bitrate: 128_000,
      });

      try {
        for await (const sample of audioSink.samples(start, end)) {
          if (!sample) {
            if (signal?.aborted) throw abortError();
            if (audioError) throw audioError;
            continue;
          }
          // Always close every AudioSample, also on skip/break/error paths.
          try {
            if (signal?.aborted) throw abortError();
            if (audioError) throw audioError;
            const sampleStart = sample.timestamp;
            const sampleEnd = sample.timestamp + sample.duration;
            if (sampleEnd <= start) continue;
            if (sampleStart >= end) break;

            let clipped = sample;
            if (sampleStart < start) {
              const drop = Math.min(
                sample.numberOfFrames - 1,
                Math.round((start - sampleStart) * sample.sampleRate)
              );
              if (drop <= 0) continue;
              clipped = sample.trim(drop);
            }
            if (clipped.timestamp + clipped.duration > end) {
              const keep = Math.round((end - clipped.timestamp) * clipped.sampleRate);
              if (keep <= 0) {
                if (clipped !== sample) clipped.close();
                break;
              }
              if (keep < clipped.numberOfFrames) {
                const trimmed = clipped.trim(0, keep);
                if (clipped !== sample) clipped.close();
                clipped = trimmed;
              }
            }
            clipped.setTimestamp(Math.max(0, clipped.timestamp - start));
            const audioData = clipped.toAudioData();
            try {
              audioEncoder.encode(audioData);
            } finally {
              audioData.close();
              if (clipped !== sample) clipped.close();
            }
            if (audioEncoder.encodeQueueSize > 24) await waitForQueue(audioEncoder, 8);
          } finally {
            sample.close();
          }
        }
        if (audioError) throw audioError;
        await audioEncoder.flush();
        if (audioError) throw audioError;
      } finally {
        try {
          audioEncoder.close();
        } catch {
          // Already closed.
        }
      }
    }

    onProgress(0.97, 'Finalizing MP4 container...');
    muxer.finalize();
    const buffer = target.buffer;
    if (!buffer || buffer.byteLength < 1024) return null;
    onProgress(1, 'MP4 ready for local download.');
    return buffer;
  } finally {
    try {
      input.dispose();
    } catch {
      // Ignore disposal failures.
    }
  }
}
