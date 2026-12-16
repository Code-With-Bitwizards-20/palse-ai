export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import {
  resolveWorkerEndpoint,
  buildWorkerHeaders,
  workerUnavailableResponse,
} from '@/lib/workerClient';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const worker = resolveWorkerEndpoint();
  if (!worker.url) return workerUnavailableResponse(worker.reason);

  let workerRes: Response;
  try {
    workerRes = await fetch(`${worker.url}/api/jobs/${encodeURIComponent(id)}`, {
      headers: buildWorkerHeaders(),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return workerUnavailableResponse(worker.reason);
  }

  const data = await workerRes.json().catch(() => ({}));
  return Response.json(data, { status: workerRes.status });
}
