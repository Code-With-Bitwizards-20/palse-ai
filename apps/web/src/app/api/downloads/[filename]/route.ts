export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import {
  resolveWorkerEndpoint,
  buildWorkerHeaders,
  workerUnavailableResponse,
} from '@/lib/workerClient';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ filename: string }> }
) {
  const { filename } = await params;

  const safe = filename.replace(/[/\\]/g, '');
  if (!safe || safe !== filename) {
    return Response.json({ error: 'Invalid filename.', code: 'BAD_REQUEST' }, { status: 400 });
  }

  const worker = resolveWorkerEndpoint();
  if (!worker.url) return workerUnavailableResponse(worker.reason);

  const forwardHeaders = buildWorkerHeaders();
  const rangeHeader = request.headers.get('range');
  if (rangeHeader) {
    forwardHeaders['Range'] = rangeHeader;
  }

  let workerRes: Response;
  try {
    workerRes = await fetch(`${worker.url}/api/downloads/${encodeURIComponent(safe)}`, {
      headers: forwardHeaders,
    });
  } catch {
    return workerUnavailableResponse(worker.reason);
  }

  if (!workerRes.ok || !workerRes.body) {
    return Response.json(
      { error: 'File not found or worker error.', code: 'NOT_FOUND' },
      { status: workerRes.status }
    );
  }

  const urlObj = new URL(request.url);
  const forceDownload = urlObj.searchParams.get('download') === '1';

  const headers = new Headers();
  const passthroughHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges'];
  for (const key of passthroughHeaders) {
    const val = workerRes.headers.get(key);
    if (val) headers.set(key, val);
  }
  if (!headers.has('accept-ranges')) {
    headers.set('Accept-Ranges', 'bytes');
  }
  headers.set(
    'Content-Disposition',
    `${forceDownload ? 'attachment' : 'inline'}; filename="${safe}"`
  );
  headers.set('Cache-Control', 'private, no-store');

  return new Response(workerRes.body, {
    status: workerRes.status === 206 ? 206 : 200,
    headers,
  });
}
