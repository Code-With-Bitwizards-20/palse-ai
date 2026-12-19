export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import {
  resolveWorkerEndpoint,
  isServerlessHost,
  buildWorkerHeaders,
  workerUnavailableResponse,
  checkRateLimit,
  checkPersonalAccessPasscode,
} from '@/lib/workerClient';

const MAX_BYTES = 500 * 1024 * 1024; // 500 MB
const VERCEL_SERVERLESS_SAFE_BYTES = 4_400_000; // Vercel Functions cap request bodies at 4.5 MB

const ALLOWED_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-msvideo',
  'video/avi',
  'video/x-matroska',
]);

export async function POST(request: Request) {
  if (!checkPersonalAccessPasscode(request)) {
    return Response.json({ error: 'Unauthorized access passcode.', code: 'UNAUTHORIZED' }, { status: 401 });
  }

  const rl = checkRateLimit(request, 'upload', 20, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { error: 'Rate limit exceeded. Please wait before uploading again.', code: 'RATE_LIMITED' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds ?? 60) } }
    );
  }

  const worker = resolveWorkerEndpoint();
  if (!worker.url) {
    return workerUnavailableResponse(worker.reason);
  }

  const contentLength = request.headers.get('content-length');
  if (contentLength !== null) {
    const bytes = parseInt(contentLength, 10);
    if (!isNaN(bytes) && bytes > MAX_BYTES) {
      return Response.json(
        { error: 'File exceeds the 500 MB size limit.', code: 'FILE_TOO_LARGE' },
        { status: 413 }
      );
    }
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json({ error: 'Invalid multipart form data.', code: 'BAD_REQUEST' }, { status: 400 });
  }

  const file = formData.get('file');
  if (!(file instanceof File)) {
    return Response.json({ error: 'No file field found in form data.', code: 'BAD_REQUEST' }, { status: 400 });
  }

  const mimeType = file.type.split(';')[0].trim().toLowerCase();
  const hasVideoExtension = /\.(mp4|webm|mov|avi|mkv|m4v)$/i.test(file.name);
  if ((!mimeType || !ALLOWED_MIME_TYPES.has(mimeType)) && !hasVideoExtension) {
    return Response.json(
      {
        error: `Unsupported file type "${mimeType || file.name}". Allowed: mp4, webm, mov, mkv, avi.`,
        code: 'INVALID_MIME_TYPE',
      },
      { status: 415 }
    );
  }

  if (file.size > MAX_BYTES) {
    return Response.json(
      { error: 'File exceeds the 500 MB size limit.', code: 'FILE_TOO_LARGE' },
      { status: 413 }
    );
  }

  if (isServerlessHost() && file.size > VERCEL_SERVERLESS_SAFE_BYTES) {
    return Response.json(
      {
        error:
          'Files over 4.4 MB cannot proxy through Vercel Functions (4.5 MB limit). Use /api/upload/init direct browser-to-worker upload.',
        code: 'PAYLOAD_TOO_LARGE_FOR_SERVERLESS',
      },
      { status: 413 }
    );
  }

  const workerForm = new FormData();
  workerForm.append('file', file, file.name);

  let workerRes: Response;
  try {
    workerRes = await fetch(`${worker.url}/api/upload`, {
      method: 'POST',
      headers: buildWorkerHeaders(),
      body: workerForm,
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    return workerUnavailableResponse(worker.reason);
  }

  if (!workerRes.ok) {
    const text = await workerRes.text().catch(() => '');
    return Response.json(
      { error: 'Worker rejected the upload.', code: 'WORKER_ERROR', detail: text },
      { status: workerRes.status }
    );
  }

  const data = await workerRes.json();
  return Response.json(data, { status: 200 });
}
