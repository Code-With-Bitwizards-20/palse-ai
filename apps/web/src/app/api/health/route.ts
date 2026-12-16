export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { resolveWorkerEndpoint, buildWorkerHeaders } from '@/lib/workerClient';

export async function GET() {
  const worker = resolveWorkerEndpoint();
  let workerHealth: unknown = null;

  if (worker.url) {
    try {
      const res = await fetch(`${worker.url}/health`, {
        headers: buildWorkerHeaders(),
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        workerHealth = await res.json();
      }
    } catch {
      // Worker unreachable — workerHealth stays null
    }
  }

  return Response.json(
    {
      app: 'healthy',
      workerConfigured: Boolean(worker.url),
      workerReachable: Boolean(workerHealth),
      worker: workerHealth,
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'",
      },
    }
  );
}
