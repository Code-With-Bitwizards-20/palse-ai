export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { resolveWorkerEndpoint, buildWorkerHeaders } from '@/lib/workerClient';

export async function GET() {
  const worker = resolveWorkerEndpoint();
  if (!worker.url) {
    return Response.json(
      {
        status: 'unconfigured',
        workerReachable: false,
        configured: false,
        message: worker.reason,
      },
      { status: 503 }
    );
  }

  try {
    const res = await fetch(`${worker.url}/health`, {
      method: 'GET',
      headers: buildWorkerHeaders(),
      signal: AbortSignal.timeout(4000),
    });

    if (!res.ok) {
      return Response.json(
        {
          status: 'degraded',
          workerReachable: false,
          configured: true,
          statusCode: res.status,
          message: 'Worker returned a non-200 status code.',
        },
        { status: 502 }
      );
    }

    const data = await res.json();
    return Response.json(
      {
        status: 'healthy',
        workerReachable: true,
        configured: true,
        ...data,
      },
      { status: 200 }
    );
  } catch (err: any) {
    return Response.json(
      {
        status: 'offline',
        workerReachable: false,
        configured: true,
        message: 'Media worker service is not currently reachable.',
        detail: err.message,
      },
      { status: 503 }
    );
  }
}
