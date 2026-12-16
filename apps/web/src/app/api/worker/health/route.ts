export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import {
  resolveWorkerEndpoint,
  buildWorkerHeaders,
  isWorkerSecretConfigured,
} from '@/lib/workerClient';

export async function GET() {
  const worker = resolveWorkerEndpoint();
  if (!worker.url) {
    return Response.json(
      {
        error: 'MEDIA_WORKER_URL not configured',
        code: 'WORKER_UNCONFIGURED',
        status: 'unconfigured',
        workerReachable: false,
        configured: false,
        message: worker.reason || 'Set MEDIA_WORKER_URL to your deployed media worker endpoint.',
      },
      { status: 503 }
    );
  }

  if ((process.env.VERCEL === '1' || process.env.NETLIFY === 'true') && !isWorkerSecretConfigured()) {
    return Response.json(
      {
        error: 'WORKER_SECRET not configured',
        code: 'WORKER_UNCONFIGURED',
        status: 'unconfigured',
        workerReachable: false,
        configured: false,
        message: 'Set a strong shared WORKER_SECRET in Vercel/Netlify and on the media worker.',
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
      const errBody = await res.json().catch(() => ({}));
      const isAuthError = res.status === 401 || res.status === 403;
      return Response.json(
        {
          error: isAuthError ? 'WORKER_AUTH_FAILED' : 'WORKER_UNAVAILABLE',
          code: isAuthError ? 'UNAUTHORIZED' : 'WORKER_UNAVAILABLE',
          status: isAuthError ? 'auth_failed' : 'degraded',
          workerReachable: false,
          configured: true,
          statusCode: res.status,
          message: isAuthError
            ? 'WORKER_SECRET mismatch between Next.js and media worker.'
            : errBody?.error || 'Worker returned a non-200 status code.',
        },
        { status: 503 }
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
        error: 'WORKER_UNAVAILABLE',
        code: 'WORKER_UNAVAILABLE',
        status: 'offline',
        workerReachable: false,
        configured: true,
        message: 'Media worker service is not currently reachable.',
        detail: err?.message,
      },
      { status: 503 }
    );
  }
}
