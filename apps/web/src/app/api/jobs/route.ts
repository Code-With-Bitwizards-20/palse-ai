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
