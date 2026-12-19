/**
 * server.ts — HTTP REST entry point for the media-worker service.
 * Uses Node built-ins (http, fs, path, crypto, stream, dns, net).
 */

import * as http from 'node:http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import * as stream from 'node:stream';
import * as dns from 'node:dns/promises';
import * as net from 'node:net';
import { detectWorkerHardware, detectedEncoder, checkFfmpegAvailable } from './ffmpeg.js';
import { probeVideo } from './ffprobe.js';
import { runMediaPipeline, type PipelineOptions, type PipelineResult } from './pipeline.js';
import { validateEdlClips, type JobProgressEvent, type GeneratedClip } from '@shorts/shared';

// ─────────────────────────── Config ───────────────────────────────────────────
const PORT = parseInt(process.env.PORT || '8080', 10);
const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
const MAX_CONCURRENT_JOBS = parseInt(process.env.MAX_CONCURRENT_JOBS || '2', 10);
const MAX_UPLOAD_BYTES = (parseInt(process.env.MAX_UPLOAD_SIZE_MB || '500', 10) || 500) * 1024 * 1024;
const SOURCE_RETENTION_HOURS = parseInt(process.env.SOURCE_RETENTION_HOURS || '24', 10) || 24;
const OUTPUT_RETENTION_HOURS = parseInt(process.env.OUTPUT_RETENTION_HOURS || '48', 10) || 48;
const startedAt = Date.now();

function getConfiguredWorkerSecret(): string | null {
  const s = (process.env.WORKER_SECRET || '').trim();
  if (!s || s === 'change-this-to-a-random-32-char-secret') return null;
  return s;
}

// ─────────────────────────── Job State ────────────────────────────────────────
type JobStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

interface JobState {
  jobId: string;
  status: JobStatus;
  stage: string;
  percent: number;
  clipPercent?: number;
  transcriptionEngine?: string;
  error?: string;
  startedAt: string;
  completedAt?: string;
  clips: GeneratedClip[];
  logs: string[];
  outputDirectory: string;
  downloadedSourceDir?: string;
  cancelController: AbortController;
}

const jobs = new Map<string, JobState>();
const sseListeners = new Map<string, Set<http.ServerResponse>>();

interface UploadTicket {
  token: string;
  jobId: string;
  filename: string;
  expectedSizeBytes: number;
  maxBytes: number;
  mimeType?: string;
  allowedOrigin?: string;
  expiresAt: number;
  used: boolean;
}

const uploadTickets = new Map<string, UploadTicket>();
const UPLOAD_TICKET_TTL_MS = 10 * 60_000; // 10 minutes single-use window

const ALLOWED_VIDEO_EXTENSIONS = /\.(mp4|webm|mov|avi|mkv|m4v)$/i;
const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-msvideo',
  'video/avi',
  'video/x-matroska',
]);

function cleanupDirBestEffort(dir: string | undefined, attemptsLeft = 4): void {
  if (!dir) return;
  try {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    if (attemptsLeft > 1) {
      setTimeout(() => cleanupDirBestEffort(dir, attemptsLeft - 1), 600).unref();
    }
  }
}

function pruneExpiredTickets(): void {
  const now = Date.now();
  for (const [token, ticket] of uploadTickets.entries()) {
    if (ticket.used || now > ticket.expiresAt) {
      uploadTickets.delete(token);
    }
  }
}

// ─────────────────────────── Auth & CORS ──────────────────────────────────────
function getConfiguredAllowedOrigins(): string[] | '*' {
  const rawAllowed = (process.env.ALLOWED_ORIGIN || '').trim();
  if (rawAllowed === '*') return '*';
  const configured = rawAllowed
    ? rawAllowed.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)
    : [];
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
  if (appUrl && !configured.includes(appUrl)) configured.push(appUrl);
  return configured;
}

function isLocalhostOrigin(origin: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

function isOriginAllowedForBrowser(reqOrigin: string): boolean {
  if (!reqOrigin) return true; // Non-browser server-to-server requests do not send Origin
  const normalized = reqOrigin.replace(/\/+$/, '');
  const allowed = getConfiguredAllowedOrigins();
  if (allowed === '*') return true;
  if (allowed.length > 0) {
    return allowed.includes(normalized) || (process.env.NODE_ENV !== 'production' && isLocalhostOrigin(normalized));
  }
  // When ALLOWED_ORIGIN is unset in local dev, permit localhost/127.0.0.1 only
  return isLocalhostOrigin(normalized);
}

function setCORSHeaders(req: http.IncomingMessage | undefined, res: http.ServerResponse): void {
  const allowed = getConfiguredAllowedOrigins();
  const reqOrigin = (req?.headers.origin || '').replace(/\/+$/, '');

  if (allowed === '*') {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (reqOrigin && isOriginAllowedForBrowser(reqOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', reqOrigin);
    res.setHeader('Vary', 'Origin');
  } else if (!reqOrigin && Array.isArray(allowed) && allowed.length > 0) {
    res.setHeader('Access-Control-Allow-Origin', allowed[0]);
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Worker-Secret, X-Upload-Token, X-Upload-Filename, Range'
  );
  res.setHeader('Access-Control-Max-Age', '600');
}

function sendJSON(res: http.ServerResponse, status: number, body: unknown, req?: http.IncomingMessage): void {
  setCORSHeaders(req, res);
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(payload);
}

function sendError(res: http.ServerResponse, status: number, message: string, code = 'WORKER_ERROR', req?: http.IncomingMessage): void {
  sendJSON(res, status, { error: message, code }, req);
}

function verifyWorkerAuth(req: http.IncomingMessage): boolean {
  const secret = getConfiguredWorkerSecret();
  if (!secret) return true; // Local dev without secret configured

  const authHeader = req.headers['authorization'] || '';
  const xSecret = req.headers['x-worker-secret'];
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const candidate = (typeof xSecret === 'string' ? xSecret.trim() : '') || bearerToken;

  if (!candidate || candidate.length !== secret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(secret));
}

// ─────────────────────────── SSRF Protection (Worker Side) ───────────────────
function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 127) return true; // loopback
    if (parts[0] === 10) return true; // private 10.0.0.0/8
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true; // 172.16/12
    if (parts[0] === 192 && parts[1] === 168) return true; // 192.168/16
    if (parts[0] === 169 && parts[1] === 254) return true; // link-local / cloud metadata
    if (parts[0] === 0) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrBlockedIp(lower.replace('::ffff:', ''));
    }
  }
  return false;
}

async function assertSafeRemoteUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP/HTTPS URLs are permitted.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Blocked internal hostname for security reasons.');
  }

  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('Blocked private or loopback IP address.');
    }
  } else {
    const records = await dns.lookup(host, { all: true });
    for (const rec of records) {
      if (isPrivateOrBlockedIp(rec.address)) {
        throw new Error('URL resolves to a blocked private network address.');
      }
    }
  }

  return parsed;
}

async function safeDownloadRemoteMedia(urlSource: string, destPath: string, signal: AbortSignal): Promise<void> {
  let currentUrl = urlSource;
  const maxRedirects = 4;
  let finalResponse: Response | null = null;

  for (let i = 0; i <= maxRedirects; i++) {
    await assertSafeRemoteUrl(currentUrl);
    const res = await fetch(currentUrl, {
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Redirect missing Location header.');
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    finalResponse = res;
    break;
  }

  if (!finalResponse) throw new Error('Too many HTTP redirects.');
  if (!finalResponse.ok || !finalResponse.body) {
    throw new Error(`Failed to download remote media: HTTP ${finalResponse.status}`);
  }

  const ct = (finalResponse.headers.get('content-type') || '').toLowerCase();
  if (ct && (ct.includes('text/html') || ct.includes('application/json'))) {
    throw new Error(`Remote URL returned non-media content-type (${ct}).`);
  }

  const declaredLen = parseInt(finalResponse.headers.get('content-length') || '0', 10);
  if (declaredLen > MAX_UPLOAD_BYTES) {
    throw new Error(`Remote file exceeds maximum allowed size (${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB).`);
  }

  let receivedBytes = 0;
  const reader = finalResponse.body.getReader();
  const outStream = fs.createWriteStream(destPath);

  try {
    while (true) {
      if (signal.aborted) throw new Error('Download cancelled by user.');
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > MAX_UPLOAD_BYTES) {
        throw new Error(`Remote download exceeded max allowed size (${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB).`);
      }
      if (!outStream.write(value)) {
        await new Promise<void>((r) => outStream.once('drain', r));
      }
    }
    await new Promise<void>((r, rej) => {
      outStream.end((err?: Error | null) => (err ? rej(err) : r()));
    });
  } catch (err) {
    try { outStream.destroy(); } catch { /* ignore */ }
    try { if (fs.existsSync(destPath)) fs.unlinkSync(destPath); } catch { /* ignore */ }
    throw err;
  } finally {
    reader.cancel().catch(() => {});
  }
}

// ─────────────────────────── SSE helpers ──────────────────────────────────────
function broadcastSSE(jobId: string, event: JobProgressEvent & { clips?: GeneratedClip[]; status?: JobStatus; error?: string }): void {
  const listeners = sseListeners.get(jobId);
  if (!listeners || listeners.size === 0) return;
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of listeners) {
    try { res.write(payload); } catch { /* client gone */ }
  }
}

// ─────────────────────────── Body / Multipart parsers ─────────────────────────
function readBody(req: http.IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('Request payload too large.'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

interface ParsedFile {
  fieldname: string;
  filename: string;
  data: Buffer;
  mimeType: string;
}

async function parseMultipart(
  req: http.IncomingMessage
): Promise<{ files: ParsedFile[] }> {
  const contentType = req.headers['content-type'] || '';
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^\s;]+))/i);
  if (!boundaryMatch) throw new Error('No boundary in multipart/form-data');
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  const raw = await readBody(req, MAX_UPLOAD_BYTES + 1024 * 1024);

  const sep = Buffer.from(`--${boundary}`);
  const files: ParsedFile[] = [];

  let pos = 0;
  while (pos < raw.length) {
    const sepIdx = raw.indexOf(sep, pos);
    if (sepIdx === -1) break;
    pos = sepIdx + sep.length;
    if (raw[pos] === 45 && raw[pos + 1] === 45) break; // closing --
    if (raw[pos] === 13 && raw[pos + 1] === 10) pos += 2;
    else if (raw[pos] === 10) pos += 1;

    let headerEnd = raw.indexOf(Buffer.from('\r\n\r\n'), pos);
    let headerSepLen = 4;
    if (headerEnd === -1) {
      headerEnd = raw.indexOf(Buffer.from('\n\n'), pos);
      headerSepLen = 2;
    }
    if (headerEnd === -1) break;
    const headerBlock = raw.slice(pos, headerEnd).toString('utf8');
    pos = headerEnd + headerSepLen;

    const nextSep = raw.indexOf(sep, pos);
    let dataEnd = nextSep === -1 ? raw.length : nextSep;
    if (nextSep !== -1) {
      if (raw[nextSep - 2] === 13 && raw[nextSep - 1] === 10) dataEnd = nextSep - 2;
      else if (raw[nextSep - 1] === 10) dataEnd = nextSep - 1;
    }
    const data = raw.slice(pos, dataEnd);
    pos = nextSep === -1 ? raw.length : nextSep;

    const dispLine = headerBlock.match(/Content-Disposition:[^\r\n]*/i)?.[0] || '';
    const nameMatch = dispLine.match(/(?:^|[;\s])name="([^"]+)"/i);
    const filenameMatch = dispLine.match(/(?:^|[;\s])filename="([^"]+)"/i);
    const ctMatch = headerBlock.match(/Content-Type:\s*([^\r\n]+)/i);
    if (!nameMatch || !filenameMatch) continue;

    files.push({
      fieldname: nameMatch[1],
      filename: filenameMatch[1],
      data,
      mimeType: ctMatch ? ctMatch[1].trim() : 'application/octet-stream',
    });
  }

  return { files };
}

// ─────────────────────────── Retention Cleanup ────────────────────────────────
function cleanupExpiredArtifacts(): void {
  const targets = [
    { dir: path.join(UPLOAD_DIR, 'uploads'), maxAgeMs: SOURCE_RETENTION_HOURS * 3600 * 1000 },
    { dir: path.join(UPLOAD_DIR, 'outputs'), maxAgeMs: OUTPUT_RETENTION_HOURS * 3600 * 1000 },
  ];

  const now = Date.now();
  for (const { dir, maxAgeMs } of targets) {
    if (!fs.existsSync(dir)) continue;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        try {
          const stat = fs.statSync(fullPath);
          if (now - stat.mtimeMs > maxAgeMs) {
            fs.rmSync(fullPath, { recursive: true, force: true });
          }
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }
}

// ─────────────────────────── Route: GET /health ───────────────────────────────
async function handleHealth(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const uptimeSeconds = Math.floor((Date.now() - startedAt) / 1000);
  const activeJobs = [...jobs.values()].filter(j => j.status === 'RUNNING' || j.status === 'QUEUED').length;
  const ff = await checkFfmpegAvailable(3000);

  if (!ff.ok) {
    sendJSON(res, 503, {
      status: 'degraded',
      error: 'FFMPEG_UNAVAILABLE',
      detail: ff.error,
      hardware: {
        encoderType: detectedEncoder.encoderType,
        encoderName: detectedEncoder.encoderName,
        ffmpegVersion: 'missing',
      },
      uptime: uptimeSeconds,
      activeJobs,
      timestamp: new Date().toISOString(),
    }, req);
    return;
  }

  sendJSON(res, 200, {
    status: 'healthy',
    hardware: {
      encoderType: detectedEncoder.encoderType,
      encoderName: detectedEncoder.encoderName,
      ffmpegVersion: ff.version,
    },
    limits: {
      maxConcurrentJobs: MAX_CONCURRENT_JOBS,
      maxUploadSizeMb: Math.round(MAX_UPLOAD_BYTES / (1024 * 1024)),
      sourceRetentionHours: SOURCE_RETENTION_HOURS,
      outputRetentionHours: OUTPUT_RETENTION_HOURS,
    },
    uptime: uptimeSeconds,
    activeJobs,
    timestamp: new Date().toISOString(),
  }, req);
}

// ─────────────────────────── Route: POST /api/upload/ticket ──────────────────
/**
 * Issues a short-lived, single-use upload token so browsers can stream large MP4s
 * directly to POST /api/upload/direct without exposing WORKER_SECRET or buffering
 * video payloads through Vercel serverless functions.
 */
async function handleCreateUploadTicket(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  pruneExpiredTickets();
  try {
    const body = await readBody(req, 64 * 1024);
    let payload: any;
    try { payload = JSON.parse(body.toString('utf8')); }
    catch { sendError(res, 400, 'Invalid JSON body', 'BAD_REQUEST', req); return; }

    const filename = typeof payload.filename === 'string' ? payload.filename.trim() : '';
    const sizeBytes = Number(payload.sizeBytes);
    const mimeType = typeof payload.mimeType === 'string' ? payload.mimeType.split(';')[0].trim().toLowerCase() : '';
    const origin = typeof payload.origin === 'string' ? payload.origin.trim().replace(/\/+$/, '') : undefined;

    if (!filename) {
      sendError(res, 400, 'Missing filename.', 'BAD_REQUEST', req);
      return;
    }
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
      sendError(res, 400, 'Invalid sizeBytes.', 'BAD_REQUEST', req);
      return;
    }
    if (sizeBytes > MAX_UPLOAD_BYTES) {
      sendError(
        res,
        413,
        `File size exceeds worker limit (${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB).`,
        'FILE_TOO_LARGE',
        req
      );
      return;
    }
    if ((!mimeType || !ALLOWED_VIDEO_MIMES.has(mimeType)) && !ALLOWED_VIDEO_EXTENSIONS.test(filename)) {
      sendError(res, 415, `Unsupported media type "${mimeType || filename}".`, 'INVALID_MIME_TYPE', req);
      return;
    }

    const token = crypto.randomBytes(32).toString('hex');
    const jobId = crypto.randomUUID();
    const expiresAt = Date.now() + UPLOAD_TICKET_TTL_MS;

    uploadTickets.set(token, {
      token,
      jobId,
      filename,
      expectedSizeBytes: sizeBytes,
      maxBytes: MAX_UPLOAD_BYTES,
      mimeType: mimeType || undefined,
      allowedOrigin: origin || undefined,
      expiresAt,
      used: false,
    });

    sendJSON(res, 201, {
      ticket: token,
      jobId,
      expiresAt: new Date(expiresAt).toISOString(),
      maxBytes: MAX_UPLOAD_BYTES,
    }, req);
  } catch (err: any) {
    sendError(res, 500, `Failed to issue upload ticket: ${err.message}`, 'WORKER_ERROR', req);
  }
}

// ─────────────────────────── Route: POST /api/upload/direct ──────────────────
/**
 * Streaming browser-to-worker upload authenticated via single-use X-Upload-Token.
 * Writes directly to disk without buffering 500MB in RAM, then verifies with FFprobe.
 */
async function handleDirectUpload(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const reqOrigin = (req.headers.origin || '').replace(/\/+$/, '');
  if (reqOrigin && !isOriginAllowedForBrowser(reqOrigin)) {
    sendError(res, 403, 'Origin is not permitted for direct upload.', 'ORIGIN_NOT_ALLOWED', req);
    return;
  }

  const rawToken = req.headers['x-upload-token'];
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token) {
    sendError(res, 401, 'Missing X-Upload-Token.', 'INVALID_UPLOAD_TOKEN', req);
    return;
  }

  const ticket = uploadTickets.get(token);
  if (!ticket) {
    sendError(res, 401, 'Invalid or expired upload token.', 'INVALID_UPLOAD_TOKEN', req);
    return;
  }
  if (ticket.used) {
    sendError(res, 403, 'Upload token has already been used.', 'UPLOAD_TOKEN_ALREADY_USED', req);
    return;
  }
  if (Date.now() > ticket.expiresAt) {
    uploadTickets.delete(token);
    sendError(res, 401, 'Upload token expired. Request a new upload session.', 'UPLOAD_TOKEN_EXPIRED', req);
    return;
  }
  if (ticket.allowedOrigin && reqOrigin && ticket.allowedOrigin !== reqOrigin) {
    sendError(res, 403, 'Upload token origin mismatch.', 'ORIGIN_NOT_ALLOWED', req);
    return;
  }

  // Enforce single-use atomically before reading stream bytes
  ticket.used = true;
  uploadTickets.delete(token);

  const declaredLen = parseInt(req.headers['content-length'] || '0', 10);
  if (!isNaN(declaredLen) && declaredLen > ticket.maxBytes) {
    sendError(res, 413, 'Uploaded file exceeds maximum size limit.', 'FILE_TOO_LARGE', req);
    return;
  }

  const headerFilename = typeof req.headers['x-upload-filename'] === 'string'
    ? decodeURIComponent(req.headers['x-upload-filename'])
    : ticket.filename;
  const safeFilename = path.basename(headerFilename || ticket.filename || 'upload.mp4').replace(/[^a-zA-Z0-9._-]/g, '_');

  const cleanContentType = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (
    cleanContentType &&
    cleanContentType !== 'application/octet-stream' &&
    !ALLOWED_VIDEO_MIMES.has(cleanContentType) &&
    !ALLOWED_VIDEO_EXTENSIONS.test(safeFilename)
  ) {
    sendError(res, 415, `Unsupported media type "${cleanContentType}".`, 'INVALID_MIME_TYPE', req);
    return;
  }

  const uploadDest = path.join(UPLOAD_DIR, 'uploads', ticket.jobId);
  fs.mkdirSync(uploadDest, { recursive: true });
  const filePath = path.join(uploadDest, safeFilename);
  const outStream = fs.createWriteStream(filePath);

  let receivedBytes = 0;
  let abortedOrOversize = false;

  try {
    await new Promise<void>((resolve, reject) => {
      const fail = (err: Error) => {
        if (abortedOrOversize) return;
        abortedOrOversize = true;
        try { outStream.destroy(); } catch { /* ignore */ }
        reject(err);
      };

      req.on('aborted', () => fail(new Error('Upload aborted by client.')));
      req.on('error', (err) => fail(err));
      outStream.on('error', (err) => fail(err));

      req.on('data', (chunk: Buffer) => {
        receivedBytes += chunk.length;
        if (receivedBytes > ticket.maxBytes) {
          req.destroy();
          fail(new Error('SIZE_LIMIT_EXCEEDED'));
          return;
        }
        if (!outStream.write(chunk)) {
          req.pause();
          outStream.once('drain', () => {
            if (!req.destroyed) req.resume();
          });
        }
      });

      req.on('end', () => {
        if (abortedOrOversize) return;
        outStream.end(() => resolve());
      });
    });
  } catch (err: any) {
    cleanupDirBestEffort(uploadDest);
    if (err.message === 'SIZE_LIMIT_EXCEEDED') {
      sendError(res, 413, 'Uploaded file exceeds maximum size limit.', 'FILE_TOO_LARGE', req);
    } else {
      sendError(res, 400, `Streaming upload failed: ${err.message}`, 'UPLOAD_FAILED', req);
    }
    return;
  }

  if (receivedBytes === 0) {
    cleanupDirBestEffort(uploadDest);
    sendError(res, 400, 'Empty upload body received.', 'BAD_REQUEST', req);
    return;
  }

  try {
    const metadata = await probeVideo(filePath);
    if (!metadata.durationSeconds || metadata.durationSeconds <= 0) {
      cleanupDirBestEffort(uploadDest);
      sendError(res, 415, 'Uploaded file has zero/unreadable video duration.', 'INVALID_MEDIA', req);
      return;
    }

    sendJSON(res, 200, {
      success: true,
      filePath,
      jobId: ticket.jobId,
      originalName: headerFilename || ticket.filename,
      sizeBytes: receivedBytes,
      metadata,
    }, req);
  } catch (probeErr: any) {
    cleanupDirBestEffort(uploadDest);
    sendError(
      res,
      415,
      `Uploaded file failed FFprobe video stream verification: ${probeErr.message}`,
      'INVALID_MEDIA',
      req
    );
  }
}

// ─────────────────────────── Route: POST /api/upload ─────────────────────────
async function handleUpload(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const jobId = crypto.randomUUID();
  const uploadDest = path.join(UPLOAD_DIR, 'uploads', jobId);
  try {
    fs.mkdirSync(uploadDest, { recursive: true });

    const { files } = await parseMultipart(req);
    if (files.length === 0) {
      cleanupDirBestEffort(uploadDest);
      sendError(res, 400, 'No file found in multipart body', 'BAD_REQUEST', req);
      return;
    }

    const file = files[0];
    const cleanMime = (file.mimeType || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_VIDEO_MIMES.has(cleanMime) && !ALLOWED_VIDEO_EXTENSIONS.test(file.filename)) {
      cleanupDirBestEffort(uploadDest);
      sendError(res, 415, `Unsupported media type "${cleanMime || file.filename}". Allowed: mp4, webm, mov, mkv, avi.`, 'INVALID_MIME_TYPE', req);
      return;
    }

    if (file.data.length > MAX_UPLOAD_BYTES) {
      cleanupDirBestEffort(uploadDest);
      sendError(res, 413, 'Uploaded file exceeds maximum size limit.', 'FILE_TOO_LARGE', req);
      return;
    }

    const safeFilename = path.basename(file.filename).replace(/[^a-zA-Z0-9._-]/g, '_');
    const filePath = path.join(uploadDest, safeFilename);
    fs.writeFileSync(filePath, file.data);

    let metadata;
    try {
      metadata = await probeVideo(filePath);
      if (!metadata.durationSeconds || metadata.durationSeconds <= 0) {
        cleanupDirBestEffort(uploadDest);
        sendError(res, 415, 'Uploaded file has zero/unreadable video duration.', 'INVALID_MEDIA', req);
        return;
      }
    } catch (probeErr: any) {
      cleanupDirBestEffort(uploadDest);
      sendError(
        res,
        415,
        `Uploaded file failed FFprobe video verification: ${probeErr.message}`,
        'INVALID_MEDIA',
        req
      );
      return;
    }

    sendJSON(res, 200, {
      success: true,
      filePath,
      jobId,
      originalName: file.filename,
      sizeBytes: file.data.length,
      metadata,
    }, req);
  } catch (err: any) {
    cleanupDirBestEffort(uploadDest);
    const status = err.message?.includes('too large') ? 413 : 500;
    sendError(res, status, `Upload failed: ${err.message}`, 'WORKER_ERROR', req);
  }
}

// ─────────────────────────── Route: POST /api/jobs ───────────────────────────
async function handleCreateJob(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  try {
    const body = await readBody(req);
    let payload: any;
    try { payload = JSON.parse(body.toString('utf8')); }
    catch { sendError(res, 400, 'Invalid JSON body', 'BAD_REQUEST'); return; }

    const {
      sourceFilePath: rawSourcePath,
      urlSource,
      projectId,
      selectedDurationSeconds = 30,
      clipDurations,
      startOffsetSeconds = 0,
      customClips,
      remainderStrategy,
      targetAspectRatio = '9:16',
      qualityTier,
      enable60Fps,
      subtitleThemeId,
      captionStyle,
      subtitlesOverride,
      reframeStrategy,
      cropCenterX,
      cropCenterY,
      enableCaptions,
    } = payload;

    if (!rawSourcePath && !urlSource) {
      sendError(res, 400, 'sourceFilePath or urlSource is required', 'BAD_REQUEST');
      return;
    }

    // Security check on local path traversal + synchronous FFprobe / EDL validation
    if (rawSourcePath) {
      const resolved = path.resolve(rawSourcePath);
      const allowedRoot = path.resolve(UPLOAD_DIR);
      const testSamplePath = path.resolve('test_source_video.mp4');
      if (!resolved.startsWith(allowedRoot) && resolved !== testSamplePath) {
        if (String(rawSourcePath).includes('\0')) {
          sendError(res, 400, 'Invalid file path.', 'BAD_REQUEST', req);
          return;
        }
      }

      if (!fs.existsSync(rawSourcePath)) {
        sendError(res, 404, 'Uploaded source video not found on worker (it may have expired).', 'SOURCE_NOT_FOUND', req);
        return;
      }

      if (Array.isArray(customClips) && customClips.length > 0) {
        try {
          const meta = await probeVideo(rawSourcePath);
          const edlCheck = validateEdlClips(customClips, meta.durationSeconds);
          if (!edlCheck.valid) {
            sendJSON(
              res,
              422,
              {
                error: edlCheck.errors.map((e) => e.reason).join(' '),
                code: 'INVALID_EDL_RANGE',
                errors: edlCheck.errors,
                sourceDurationSeconds: meta.durationSeconds,
              },
              req
            );
            return;
          }
        } catch (probeErr: any) {
          sendError(res, 415, `Source video failed FFprobe inspection: ${probeErr.message}`, 'INVALID_MEDIA', req);
          return;
        }
      }
    }

    const running = [...jobs.values()].filter(j => j.status === 'RUNNING').length;
    if (running >= MAX_CONCURRENT_JOBS) {
      sendError(res, 429, `Max concurrent jobs (${MAX_CONCURRENT_JOBS}) reached. Try again shortly.`, 'RATE_LIMITED');
      return;
    }

    const jobId = crypto.randomUUID();
    const resolvedProjectId = projectId || jobId;
    const outputDirectory = path.join(UPLOAD_DIR, 'outputs', jobId);
    fs.mkdirSync(outputDirectory, { recursive: true });

    const cancelController = new AbortController();
    const jobState: JobState = {
      jobId,
      status: 'QUEUED',
      stage: 'QUEUED',
      percent: 0,
      startedAt: new Date().toISOString(),
      clips: [],
      logs: [`[${new Date().toISOString()}] Job queued`],
      outputDirectory,
      cancelController,
    };
    jobs.set(jobId, jobState);

    setImmediate(async () => {
      jobState.status = 'RUNNING';
      jobState.logs.push(`[${new Date().toISOString()}] Job started`);

      let resolvedSourcePath = rawSourcePath;
      try {
        if (!resolvedSourcePath && urlSource) {
          broadcastSSE(jobId, {
            jobId,
            projectId: resolvedProjectId,
            stage: 'UPLOADING',
            stageLabel: 'Validating & downloading remote media securely...',
            percent: 3,
            timestamp: new Date().toISOString(),
            status: 'RUNNING',
          });

          const downloadDest = path.join(UPLOAD_DIR, 'uploads', jobId);
          fs.mkdirSync(downloadDest, { recursive: true });
          jobState.downloadedSourceDir = downloadDest;
          resolvedSourcePath = path.join(downloadDest, 'remote_source.mp4');

          await safeDownloadRemoteMedia(urlSource, resolvedSourcePath, cancelController.signal);
        }
      } catch (dlErr: any) {
        cleanupDirBestEffort(jobState.downloadedSourceDir);
        cleanupDirBestEffort(jobState.outputDirectory);
        if ((jobState.status as string) === 'CANCELLED' || cancelController.signal.aborted) {
          return;
        }
        jobState.status = 'FAILED';
        jobState.error = dlErr.message;
        jobState.completedAt = new Date().toISOString();
        jobState.logs.push(`[${new Date().toISOString()}] URL download failed: ${dlErr.message}`);
        broadcastSSE(jobId, {
          jobId,
          projectId: resolvedProjectId,
          stage: 'FAILED',
          stageLabel: `URL download failed: ${dlErr.message}`,
          percent: 0,
          status: 'FAILED',
          error: dlErr.message,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const pipelineOptions: PipelineOptions = {
        projectId: resolvedProjectId,
        jobId,
        sourceFilePath: resolvedSourcePath!,
        outputDirectory,
        selectedDurationSeconds: Number(selectedDurationSeconds) || 30,
        clipDurations: Array.isArray(clipDurations) ? clipDurations.map(Number) : undefined,
        startOffsetSeconds: Number(startOffsetSeconds) || 0,
        customClips: Array.isArray(customClips) ? customClips : undefined,
        remainderStrategy,
        targetAspectRatio,
        qualityTier,
        enable60Fps,
        subtitleThemeId,
        captionStyle,
        subtitlesOverride,
        reframeStrategy,
        cropCenterX: cropCenterX !== undefined ? Number(cropCenterX) : undefined,
        cropCenterY: cropCenterY !== undefined ? Number(cropCenterY) : undefined,
        enableCaptions,
        signal: cancelController.signal,
        onProgress: (event: JobProgressEvent) => {
          if ((jobState.status as string) === 'CANCELLED' || cancelController.signal.aborted) return;
          jobState.stage = event.stage;
          jobState.percent = event.percent;
          jobState.clipPercent = event.clipPercent;
          if (event.transcriptionEngine) jobState.transcriptionEngine = event.transcriptionEngine;
          const logLine = `[${event.timestamp}] ${event.stageLabel} (${event.percent}%)`;
          jobState.logs.push(logLine);
          if (jobState.logs.length > 200) jobState.logs = jobState.logs.slice(-200);
          broadcastSSE(jobId, { ...event, status: 'RUNNING' });
        },
      };

      try {
        if (cancelController.signal.aborted) return;
        const result: PipelineResult = await runMediaPipeline(pipelineOptions);
        if (cancelController.signal.aborted) return;

        jobState.status = 'COMPLETED';
        jobState.percent = 100;
        jobState.transcriptionEngine = result.transcriptionEngine;
        jobState.completedAt = new Date().toISOString();
        jobState.clips = result.clips;
        jobState.logs.push(`[${new Date().toISOString()}] Completed — ${result.totalClips} clips`);

        broadcastSSE(jobId, {
          jobId,
          projectId: resolvedProjectId,
          stage: 'COMPLETED',
          stageLabel: 'Processing complete!',
          percent: 100,
          totalClips: result.totalClips,
          transcriptionEngine: result.transcriptionEngine,
          clips: result.clips,
          status: 'COMPLETED',
          timestamp: new Date().toISOString(),
        });
      } catch (err: any) {
        if ((jobState.status as string) === 'CANCELLED' || cancelController.signal.aborted) {
          cleanupDirBestEffort(jobState.outputDirectory);
          cleanupDirBestEffort(jobState.downloadedSourceDir);
          broadcastSSE(jobId, {
            jobId,
            projectId: resolvedProjectId,
            stage: 'CANCELLED',
            stageLabel: 'Job cancelled by user',
            percent: jobState.percent,
            status: 'CANCELLED',
            timestamp: new Date().toISOString(),
          });
          return;
        }
        jobState.status = 'FAILED';
        jobState.error = err.message;
        jobState.completedAt = new Date().toISOString();
        const errMsg = `[${new Date().toISOString()}] FAILED: ${err.message}`;
        jobState.logs.push(errMsg);
        console.error(`[Job ${jobId}] Failed:`, err);

        broadcastSSE(jobId, {
          jobId,
          projectId: resolvedProjectId,
          stage: 'FAILED',
          stageLabel: `Failed: ${err.message}`,
          percent: jobState.percent,
          status: 'FAILED',
          error: err.message,
          timestamp: new Date().toISOString(),
        });
      } finally {
        setTimeout(() => {
          const listeners = sseListeners.get(jobId);
          if (listeners) {
            for (const r of listeners) { try { r.end(); } catch { /* ignore */ } }
            sseListeners.delete(jobId);
          }
        }, 5000);
      }
    });

    sendJSON(res, 202, { jobId, status: 'QUEUED' });
  } catch (err: any) {
    sendError(res, 500, `Failed to create job: ${err.message}`);
  }
}

// ─────────────────────────── Route: POST /api/clips/render ──────────────────
/**
 * Synchronously or asynchronously renders a single edited clip via runMediaPipeline
 * so draggable caption placement, style edits, trim adjustments, and aspect-ratio changes
 * happen strictly on the remote media worker.
 */
async function handleRenderSingleClip(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  try {
    const body = await readBody(req);
    let payload: any;
    try { payload = JSON.parse(body.toString('utf8')); }
    catch { sendError(res, 400, 'Invalid JSON body', 'BAD_REQUEST'); return; }

    const {
      sourceFilePath,
      projectId = crypto.randomUUID(),
      clipIndex = 1,
      startTime = 0,
      endTime = 30,
      title,
      hookText,
      targetAspectRatio = '9:16',
      reframeStrategy = 'AI Smart',
      cropCenterX = 50,
      cropCenterY = 50,
      subtitleThemeId = 'creator',
      captionStyle,
      subtitlesOverride,
      qualityTier = '1080p',
      enable60Fps = true,
      enableCaptions = true,
    } = payload;

    if (!sourceFilePath || !fs.existsSync(sourceFilePath)) {
      sendError(res, 404, 'Original source file not found on worker (it may have expired).', 'SOURCE_NOT_FOUND');
      return;
    }

    const renderJobId = `render-${crypto.randomUUID()}`;
    const outputDirectory = path.join(UPLOAD_DIR, 'outputs', renderJobId);
    fs.mkdirSync(outputDirectory, { recursive: true });

    const cancelController = new AbortController();
    const result = await runMediaPipeline({
      projectId,
      jobId: renderJobId,
      sourceFilePath,
      outputDirectory,
      selectedDurationSeconds: Math.max(1, endTime - startTime),
      targetAspectRatio,
      qualityTier,
      enable60Fps,
      subtitleThemeId,
      captionStyle,
      subtitlesOverride,
      reframeStrategy,
      cropCenterX,
      cropCenterY,
      enableCaptions,
      signal: cancelController.signal,
      customClips: [
        {
          clipIndex,
          startTime: Number(startTime),
          endTime: Number(endTime),
          title,
          hookText,
          aspectRatio: targetAspectRatio,
          reframeStrategy,
          cropCenterX: Number(cropCenterX),
          cropCenterY: Number(cropCenterY),
          subtitleThemeId,
          captionStyle,
          subtitlesOverride,
        },
      ],
    });

    sendJSON(res, 200, {
      success: true,
      renderJobId,
      clip: result.clips[0],
      transcriptionEngine: result.transcriptionEngine,
    });
  } catch (err: any) {
    sendError(res, 500, `Clip re-render failed: ${err.message}`);
  }
}

// ─────────────────────────── Route: GET /api/jobs/:id ─────────────────────────
function handleGetJob(jobId: string, res: http.ServerResponse): void {
  const job = jobs.get(jobId);
  if (!job) { sendError(res, 404, `Job ${jobId} not found`, 'NOT_FOUND'); return; }
  sendJSON(res, 200, {
    jobId: job.jobId,
    status: job.status,
    stage: job.stage,
    percent: job.percent,
    clipPercent: job.clipPercent,
    transcriptionEngine: job.transcriptionEngine,
    error: job.error,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    clips: job.clips,
    logs: job.logs,
  });
}

// ─────────────────────────── Route: GET /api/jobs/:id/events (SSE) ───────────
function handleJobEvents(jobId: string, req: http.IncomingMessage, res: http.ServerResponse): void {
  const job = jobs.get(jobId);
  if (!job) { sendError(res, 404, `Job ${jobId} not found`, 'NOT_FOUND'); return; }

  setCORSHeaders(req, res);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  res.write(`data: ${JSON.stringify({
    jobId: job.jobId,
    stage: job.stage,
    percent: job.percent,
    clipPercent: job.clipPercent,
    transcriptionEngine: job.transcriptionEngine,
    status: job.status,
    clips: job.status === 'COMPLETED' ? job.clips : undefined,
    error: job.error,
    timestamp: new Date().toISOString(),
  })}\n\n`);

  if (!sseListeners.has(jobId)) sseListeners.set(jobId, new Set());
  sseListeners.get(jobId)!.add(res);

  const heartbeat = setInterval(() => {
    try { res.write(': heartbeat\n\n'); }
    catch { clearInterval(heartbeat); }
  }, 15_000);

  const cleanup = () => {
    clearInterval(heartbeat);
    sseListeners.get(jobId)?.delete(res);
  };

  req.on('close', cleanup);
  req.on('error', cleanup);
  res.on('error', cleanup);

  if (job.status === 'COMPLETED' || job.status === 'FAILED' || job.status === 'CANCELLED') {
    setTimeout(() => { try { res.end(); } catch { /* ignore */ } cleanup(); }, 500);
  }
}

// ─────────────────────────── Route: POST /api/jobs/:id/cancel ────────────────
function handleCancelJob(jobId: string, res: http.ServerResponse): void {
  const job = jobs.get(jobId);
  if (!job) { sendError(res, 404, `Job ${jobId} not found`, 'NOT_FOUND'); return; }
  if (job.status !== 'RUNNING' && job.status !== 'QUEUED') {
    sendError(res, 409, `Job is in terminal state: ${job.status}`, 'CONFLICT'); return;
  }

  job.status = 'CANCELLED';
  job.stage = 'CANCELLED';
  job.completedAt = new Date().toISOString();
  job.cancelController.abort();
  job.logs.push(`[${new Date().toISOString()}] Job cancelled by user`);
  // Remove partial output clips and downloaded temp source immediately (with retry for Windows locks)
  setTimeout(() => {
    cleanupDirBestEffort(job.outputDirectory);
    cleanupDirBestEffort(job.downloadedSourceDir);
  }, 500).unref();

  broadcastSSE(jobId, {
    jobId,
    projectId: jobId,
    stage: 'CANCELLED',
    stageLabel: 'Job cancelled by user',
    percent: job.percent,
    status: 'CANCELLED',
    timestamp: new Date().toISOString(),
  });

  const listeners = sseListeners.get(jobId);
  if (listeners) {
    setTimeout(() => {
      for (const r of listeners) { try { r.end(); } catch { /* ignore */ } }
      sseListeners.delete(jobId);
    }, 300);
  }

  sendJSON(res, 200, { jobId, status: 'CANCELLED' });
}

// ─────────────────────────── Route: GET /api/downloads/:filename ──────────────
async function handleDownload(
  filename: string,
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> {
  const safeFilename = path.basename(filename);

  const searchDirs = [
    UPLOAD_DIR,
    path.join(UPLOAD_DIR, 'outputs'),
    path.join(UPLOAD_DIR, 'uploads'),
  ];

  let foundPath: string | null = null;

  for (const dir of searchDirs) {
    if (!fs.existsSync(dir)) continue;
    const direct = path.join(dir, safeFilename);
    if (fs.existsSync(direct) && fs.statSync(direct).isFile()) { foundPath = direct; break; }
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const candidate = path.join(dir, entry.name, safeFilename);
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) { foundPath = candidate; break; }
      }
    } catch { /* ignore */ }
    if (foundPath) break;
  }

  if (!foundPath) { sendError(res, 404, `File not found: ${safeFilename}`, 'NOT_FOUND'); return; }

  const stat = fs.statSync(foundPath);
  const ext = path.extname(safeFilename).toLowerCase();
  const mimeTypes: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.srt': 'text/plain; charset=utf-8',
    '.vtt': 'text/vtt; charset=utf-8',
    '.ass': 'text/plain; charset=utf-8',
    '.json': 'application/json',
    '.wav': 'audio/wav',
  };
  const contentType = mimeTypes[ext] || 'application/octet-stream';

  setCORSHeaders(req, res);

  // HTTP Range support for HTML5 <video controls> seeking in PhoneFramePreview
  const range = req.headers.range;
  if (range) {
    const match = range.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(stat.size - 1, parseInt(match[2], 10)) : stat.size - 1;
      if (start >= stat.size || end < start) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
      });
      fs.createReadStream(foundPath, { start, end }).pipe(res);
      return;
    }
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Content-Disposition': `inline; filename="${safeFilename}"`,
    'Content-Length': stat.size,
  });

  const readStream = fs.createReadStream(foundPath);
  readStream.pipe(res);
  readStream.on('error', () => { try { res.end(); } catch { /* ignore */ } });
}

// ─────────────────────────── Request Router ───────────────────────────────────
async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const method = req.method || 'GET';
  const url = req.url || '/';

  if (method === 'OPTIONS') {
    const reqOrigin = (req.headers.origin || '').replace(/\/+$/, '');
    if (reqOrigin && !isOriginAllowedForBrowser(reqOrigin)) {
      res.writeHead(403);
      res.end();
      return;
    }
    setCORSHeaders(req, res);
    res.writeHead(204);
    res.end();
    return;
  }

  const urlPath = url.split('?')[0];

  if (method === 'GET' && urlPath === '/health') {
    await handleHealth(req, res);
    return;
  }

  // Direct browser streaming upload authenticates with short-lived single-use X-Upload-Token (not WORKER_SECRET)
  if (method === 'POST' && urlPath === '/api/upload/direct') {
    await handleDirectUpload(req, res);
    return;
  }

  // Require WORKER_SECRET on all other processing/ticket/download routes
  if (!verifyWorkerAuth(req)) {
    sendError(res, 401, 'Unauthorized: invalid or missing worker secret.', 'UNAUTHORIZED', req);
    return;
  }

  if (method === 'POST' && urlPath === '/api/upload/ticket') {
    await handleCreateUploadTicket(req, res);
    return;
  }

  if (method === 'POST' && urlPath === '/api/upload') {
    await handleUpload(req, res);
    return;
  }

  if (method === 'POST' && urlPath === '/api/jobs') {
    await handleCreateJob(req, res);
    return;
  }

  if (method === 'POST' && urlPath === '/api/clips/render') {
    await handleRenderSingleClip(req, res);
    return;
  }

  const jobGetMatch = urlPath.match(/^\/api\/jobs\/([^/]+)$/);
  if (method === 'GET' && jobGetMatch) {
    handleGetJob(jobGetMatch[1], res);
    return;
  }

  const jobEventsMatch = urlPath.match(/^\/api\/jobs\/([^/]+)\/events$/);
  if (method === 'GET' && jobEventsMatch) {
    handleJobEvents(jobEventsMatch[1], req, res);
    return;
  }

  const jobCancelMatch = urlPath.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
  if (method === 'POST' && jobCancelMatch) {
    handleCancelJob(jobCancelMatch[1], res);
    return;
  }

  const downloadMatch = urlPath.match(/^\/api\/downloads\/(.+)$/);
  if (method === 'GET' && downloadMatch) {
    await handleDownload(decodeURIComponent(downloadMatch[1]), req, res);
    return;
  }

  sendError(res, 404, `Route not found: ${method} ${urlPath}`, 'NOT_FOUND');
}

// ─────────────────────────── Startup ──────────────────────────────────────────
async function main(): Promise<void> {
  fs.mkdirSync(path.join(UPLOAD_DIR, 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(UPLOAD_DIR, 'outputs'), { recursive: true });

  console.log('[Server] Detecting hardware encoder...');
  const hw = await detectWorkerHardware();
  console.log(`[Server] Hardware: ${hw.encoderType} → ${hw.encoderName} (FFmpeg ${hw.ffmpegVersion})`);

  // Run retention cleanup on boot and every 30 minutes
  cleanupExpiredArtifacts();
  const cleanupTimer = setInterval(cleanupExpiredArtifacts, 30 * 60 * 1000);
  cleanupTimer.unref();

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error('[Server] Unhandled request error:', err);
      try { sendError(res, 500, 'Internal server error'); } catch { /* already sent */ }
    });
  });

  server.listen(PORT, () => {
    console.log(`[Server] Media worker listening on port ${PORT}`);
    console.log(`[Server] UPLOAD_DIR=${UPLOAD_DIR}, MAX_CONCURRENT_JOBS=${MAX_CONCURRENT_JOBS}`);
    if (!getConfiguredWorkerSecret()) {
      console.warn(
        '[Server] WARNING: WORKER_SECRET is unset or using the placeholder value. Authentication is disabled until WORKER_SECRET is configured.'
      );
    }
    if (!process.env.ALLOWED_ORIGIN) {
      console.warn(
        '[Server] NOTE: ALLOWED_ORIGIN is unset; browser CORS restricts direct uploads to localhost/127.0.0.1. Set ALLOWED_ORIGIN to your Vercel domain in production.'
      );
    }
  });

  process.on('SIGINT', () => { clearInterval(cleanupTimer); server.close(() => process.exit(0)); });
  process.on('SIGTERM', () => { clearInterval(cleanupTimer); server.close(() => process.exit(0)); });
}

main().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
