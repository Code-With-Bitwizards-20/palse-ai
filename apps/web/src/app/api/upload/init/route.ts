export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import crypto from 'node:crypto';
import {
  resolveWorkerEndpoint,
  resolvePublicWorkerUrl,
  isServerlessHost,
  buildWorkerHeaders,
  workerUnavailableResponse,
  checkRateLimit,
  checkPersonalAccessPasscode,
} from '@/lib/workerClient';

const MAX_BYTES = 500 * 1024 * 1024; // 500 MB
const VERCEL_SERVERLESS_SAFE_BYTES = 4 * 1024 * 1024; // 4 MB safety ceiling below Vercel's 4.5 MB cap

const ALLOWED_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-msvideo',
  'video/avi',
  'video/x-matroska',
]);

const ALLOWED_EXTENSIONS = /\.(mp4|webm|mov|avi|mkv|m4v)$/i;

export async function POST(request: Request) {
  if (!checkPersonalAccessPasscode(request)) {
    return Response.json(
      { success: false, error: 'Unauthorized access passcode.', code: 'UNAUTHORIZED' },
      { status: 401 }
    );
  }

  const rl = checkRateLimit(request, 'upload-init', 30, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { success: false, error: 'Rate limit exceeded. Try again shortly.', code: 'RATE_LIMITED' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds ?? 60) } }
    );
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { success: false, error: 'Invalid JSON payload.', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  const { filename, sizeBytes, mimeType, projectId } = body;

  if (!filename || typeof filename !== 'string' || !filename.trim()) {
    return Response.json(
      { success: false, error: 'Missing filename.', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  if (typeof sizeBytes !== 'number' || !Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return Response.json(
      { success: false, error: 'Invalid sizeBytes parameter.', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  if (sizeBytes > MAX_BYTES) {
    return Response.json(
      {
        success: false,
        error: `File size exceeds the 500 MB limit (${(sizeBytes / (1024 * 1024)).toFixed(1)} MB).`,
        code: 'FILE_TOO_LARGE',
      },
      { status: 413 }
    );
  }

  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if ((!cleanMime || !ALLOWED_MIME_TYPES.has(cleanMime)) && !ALLOWED_EXTENSIONS.test(filename)) {
    return Response.json(
      {
        success: false,
        error: `File type "${cleanMime || filename}" is not a supported video format (.mp4, .mov, .webm, .mkv).`,
        code: 'INVALID_MIME_TYPE',
      },
      { status: 415 }
    );
  }

  const worker = resolveWorkerEndpoint();
  if (!worker.url) {
    return workerUnavailableResponse(worker.reason);
  }

  const publicWorkerBase = resolvePublicWorkerUrl(worker.url);
  if (!publicWorkerBase) {
    if (isServerlessHost() && sizeBytes > VERCEL_SERVERLESS_SAFE_BYTES) {
      return Response.json(
        {
          success: false,
          error:
            'Files over 4 MB require direct upload to a browser-reachable HTTPS MEDIA_WORKER_URL (or PUBLIC_MEDIA_WORKER_URL) because Vercel Functions cap request bodies at 4.5 MB.',
          code: 'DIRECT_UPLOAD_UNCONFIGURED',
        },
        { status: 503 }
      );
    }

    const fallbackId = crypto.randomUUID();
    return Response.json(
      {
        success: true,
        uploadMode: 'proxy-fallback',
        uploadId: fallbackId,
        projectId: projectId || fallbackId,
        filename,
        sizeBytes,
        maxBytes: MAX_BYTES,
        uploadUrl: '/api/upload',
      },
      { status: 200 }
    );
  }

  // Request a short-lived, single-use upload token from the media worker (authenticated server-side via WORKER_SECRET)
  const reqOrigin = request.headers.get('origin') || undefined;
  let ticketRes: Response;
  try {
    ticketRes = await fetch(`${worker.url}/api/upload/ticket`, {
      method: 'POST',
      headers: buildWorkerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        filename: filename.trim(),
        sizeBytes,
        mimeType: cleanMime || undefined,
        origin: reqOrigin,
      }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch (err: any) {
    return workerUnavailableResponse(worker.reason || err?.message);
  }

  const ticketData = await ticketRes.json().catch(() => ({}));
  if (!ticketRes.ok || !ticketData.ticket) {
    const isAuth = ticketRes.status === 401 || ticketRes.status === 403;
    return Response.json(
      {
        success: false,
        error: isAuth
          ? 'Worker authentication failed (verify matching WORKER_SECRET).'
          : ticketData.error || 'Worker could not issue a direct upload session.',
        code: isAuth ? 'WORKER_AUTH_FAILED' : ticketData.code || 'WORKER_UNAVAILABLE',
      },
      { status: ticketRes.status >= 400 && ticketRes.status < 500 && !isAuth ? ticketRes.status : 503 }
    );
  }

  return Response.json(
    {
      success: true,
      uploadMode: 'direct-worker',
      uploadId: ticketData.jobId,
      projectId: projectId || ticketData.jobId,
      filename: filename.trim(),
      sizeBytes,
      maxBytes: ticketData.maxBytes || MAX_BYTES,
      expiresAt: ticketData.expiresAt,
      uploadToken: ticketData.ticket,
      uploadUrl: `${publicWorkerBase}/api/upload/direct`,
    },
    { status: 200 }
  );
}
