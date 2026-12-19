export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import {
  resolveWorkerEndpoint,
  buildWorkerHeaders,
  workerUnavailableResponse,
  checkRateLimit,
  checkPersonalAccessPasscode,
} from '@/lib/workerClient';

export async function POST(request: Request) {
  if (!checkPersonalAccessPasscode(request)) {
    return Response.json({ error: 'Unauthorized access passcode.', code: 'UNAUTHORIZED' }, { status: 401 });
  }

  const rl = checkRateLimit(request, 'jobs', 30, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { error: 'Rate limit exceeded. Please wait before submitting another job.', code: 'RATE_LIMITED' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds ?? 60) } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body.', code: 'BAD_REQUEST' }, { status: 400 });
  }

  const payload = body as Record<string, unknown>;

  if (!payload.sourceFilePath && !payload.urlSource) {
    return Response.json(
      { error: 'Missing required field: sourceFilePath or urlSource', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  // Validate EDL customClips range structure immediately (before queueing)
  if (payload.customClips !== undefined) {
    if (!Array.isArray(payload.customClips) || payload.customClips.length === 0) {
      return Response.json(
        { error: 'customClips must be a non-empty array when provided.', code: 'INVALID_EDL_RANGE' },
        { status: 422 }
      );
    }
    for (let i = 0; i < payload.customClips.length; i++) {
      const c = payload.customClips[i] as Record<string, unknown>;
      const s = Number(c?.startTime);
      const e = Number(c?.endTime);
      if (!Number.isFinite(s) || !Number.isFinite(e) || s < 0 || e <= s || e - s < 0.5) {
        return Response.json(
          {
            error: `Invalid EDL range in clip #${i + 1}: startTime (${c?.startTime}) must be >= 0 and endTime (${c?.endTime}) must be at least 0.5s after startTime.`,
            code: 'INVALID_EDL_RANGE',
          },
          { status: 422 }
        );
      }
    }
  }

  const worker = resolveWorkerEndpoint();
  if (!worker.url) {
    return workerUnavailableResponse(worker.reason);
  }

  let workerRes: Response;
  try {
    workerRes = await fetch(`${worker.url}/api/jobs`, {
      method: 'POST',
      headers: buildWorkerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return workerUnavailableResponse(worker.reason);
  }

  const data = await workerRes.json().catch(() => ({}));
  return Response.json(data, { status: workerRes.status });
}
