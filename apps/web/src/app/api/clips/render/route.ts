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

  const rl = checkRateLimit(request, 'clip-render', 30, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { error: 'Rate limit exceeded. Try again shortly.', code: 'RATE_LIMITED' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds ?? 60) } }
    );
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body.', code: 'BAD_REQUEST' }, { status: 400 });
  }

  if (!body?.sourceFilePath) {
    return Response.json(
      { error: 'Missing required sourceFilePath for remote clip render.', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  const worker = resolveWorkerEndpoint();
  if (!worker.url) return workerUnavailableResponse(worker.reason);

  let workerRes: Response;
  try {
    workerRes = await fetch(`${worker.url}/api/clips/render`, {
      method: 'POST',
      headers: buildWorkerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    return workerUnavailableResponse(worker.reason);
  }

  const data = await workerRes.json().catch(() => ({}));
  return Response.json(data, { status: workerRes.status });
}
