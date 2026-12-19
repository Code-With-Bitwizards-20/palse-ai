/**
 * Shared client & security utilities for Next.js API routes communicating
 * with the remote media worker.
 */

export interface WorkerEndpointConfig {
  url: string | null;
  isDefault?: boolean;
  reason?: string;
}

const DEFAULT_LOCAL_WORKER = 'http://localhost:8080';
const PLACEHOLDER_SECRET = 'change-this-to-a-random-32-char-secret';

let warnedDefaultUrl = false;
let warnedMissingSecret = false;

export function isWorkerSecretConfigured(): boolean {
  const secret = (process.env.WORKER_SECRET || '').trim();
  return Boolean(secret && secret !== PLACEHOLDER_SECRET);
}

export function isServerlessHost(): boolean {
  return process.env.VERCEL === '1' || process.env.NETLIFY === 'true';
}

/**
 * Resolve the browser-reachable base URL of the media worker for direct-to-worker
 * streaming uploads (bypassing Vercel's 4.5 MB serverless function body limit).
 * Note: Returns only the worker origin/base URL, NEVER WORKER_SECRET.
 */
export function resolvePublicWorkerUrl(serverWorkerUrl: string | null): string | null {
  const explicitPublic = (process.env.PUBLIC_MEDIA_WORKER_URL || '').trim().replace(/\/+$/, '');
  if (explicitPublic) {
    return explicitPublic;
  }
  if (!serverWorkerUrl) return null;
  // Internal Docker service hostnames like http://media-worker:8080 cannot be dialed directly by browsers
  try {
    const host = new URL(serverWorkerUrl).hostname.toLowerCase();
    if (host === 'media-worker' || host === 'worker') return null;
  } catch {
    return null;
  }
  return serverWorkerUrl;
}

export function resolveWorkerEndpoint(): WorkerEndpointConfig {
  const configured = (process.env.MEDIA_WORKER_URL || '').trim().replace(/\/+$/, '');
  if (configured) {
    return { url: configured, isDefault: false };
  }

  // On cloud hosting (e.g. Vercel/Netlify), silently falling back to localhost:8080 is invalid.
  if (process.env.VERCEL === '1' || process.env.NETLIFY === 'true') {
    return {
      url: null,
      reason:
        'MEDIA_WORKER_URL not configured in cloud environment variables. Deploy Dockerfile.worker and set MEDIA_WORKER_URL.',
    };
  }

  if (!warnedDefaultUrl) {
    warnedDefaultUrl = true;
    console.warn(
      `[workerClient] MEDIA_WORKER_URL is unset; defaulting to ${DEFAULT_LOCAL_WORKER} for local development (set it in apps/web/.env.local).`
    );
  }

  return { url: DEFAULT_LOCAL_WORKER, isDefault: true };
}

export function buildWorkerHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  const secret = (process.env.WORKER_SECRET || '').trim();
  if (secret && secret !== PLACEHOLDER_SECRET) {
    headers['Authorization'] = `Bearer ${secret}`;
    headers['X-Worker-Secret'] = secret;
  } else if (!warnedMissingSecret) {
    warnedMissingSecret = true;
    console.warn(
      '[workerClient] WORKER_SECRET is unset or still uses the example placeholder. Configure a strong shared secret on both Next.js and media-worker.'
    );
  }
  return headers;
}

export function workerUnavailableResponse(reason?: string) {
  return Response.json(
    {
      success: false,
      error: 'WORKER_UNAVAILABLE',
      message: reason || 'Remote media worker is currently unavailable.',
      code: 'WORKER_UNAVAILABLE',
    },
    { status: 503 }
  );
}

// ─────────────────────────── In-Memory Rate Limiting ──────────────────────────
const rateLimitStore = new Map<string, number[]>();

export function checkRateLimit(
  request: Request,
  bucket: string,
  maxRequests: number = 30,
  windowMs: number = 60_000
): { allowed: boolean; retryAfterSeconds?: number } {
  const ipHeader =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'local';
  const key = `${bucket}:${ipHeader}`;
  const now = Date.now();
  const windowStart = now - windowMs;

  const timestamps = (rateLimitStore.get(key) || []).filter((ts) => ts > windowStart);
  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateLimitStore.set(key, timestamps);
    return { allowed: false, retryAfterSeconds };
  }

  timestamps.push(now);
  rateLimitStore.set(key, timestamps);

  // Prevent unbounded growth across long uptimes
  if (rateLimitStore.size > 2000) {
    for (const [k, list] of rateLimitStore.entries()) {
      if (list.every((ts) => ts <= windowStart)) rateLimitStore.delete(k);
    }
  }

  return { allowed: true };
}

export function checkPersonalAccessPasscode(request: Request): boolean {
  const required = (process.env.PERSONAL_ACCESS_KEY || '').trim();
  if (!required) return true;
  const provided = (request.headers.get('x-access-key') || '').trim();
  return provided === required;
}
