export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UPSTREAM_TIMEOUT_MS = 20_000;

interface ResolveBody {
  url?: unknown;
  proxyBase?: unknown;
}

interface ResolverResponse {
  videoUrl?: unknown;
  url?: unknown;
  audioUrl?: unknown;
  title?: unknown;
  duration?: unknown;
  author?: unknown;
  channel?: unknown;
  thumbnailUrl?: unknown;
  qualityLabel?: unknown;
  videoMimeType?: unknown;
  audioMimeType?: unknown;
  hasAudio?: unknown;
  source?: unknown;
}

function errorResponse(message: string, code: string, status: number) {
  return Response.json({ success: false, error: message, code }, { status });
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

/**
 * Stateless forwarder for YouTube stream resolution.
 *
 * It never invokes yt-dlp, Python, or any binary. It forwards the request to an
 * external resolver configured with YOUTUBE_RESOLVER_URL (or the optional
 * per-request proxyBase) and returns the stream URLs to the browser.
 */
export async function POST(request: Request) {
  let body: ResolveBody;
  try {
    body = (await request.json()) as ResolveBody;
  } catch {
    return errorResponse('Request body must be valid JSON: { "url": string }.', 'INVALID_BODY', 400);
  }

  const url = asString(body.url);
  if (!url) {
    return errorResponse('Missing "url" in request body.', 'INVALID_URL', 400);
  }
  if (!isHttpUrl(url)) {
    return errorResponse('The "url" value must be a valid http(s) URL.', 'INVALID_URL', 400);
  }

  const proxyBase = asString(body.proxyBase) || process.env.YOUTUBE_RESOLVER_URL?.trim() || '';
  if (!proxyBase) {
    return errorResponse(
      'YouTube link mode requires a resolver URL. Use local file upload or configure YOUTUBE_RESOLVER_URL.',
      'YOUTUBE_RESOLVER_NOT_CONFIGURED',
      503
    );
  }
  if (!isHttpUrl(proxyBase)) {
    return errorResponse(
      'The resolver URL must be a valid http(s) URL.',
      'YOUTUBE_RESOLVER_INVALID',
      400
    );
  }

  const endpoint = `${proxyBase.replace(/\/+$/, '')}/resolve`;

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: 'no-store',
    });

    if (!upstream.ok) {
      let upstreamMessage = `Resolver responded with HTTP ${upstream.status}.`;
      try {
        const payload = (await upstream.json()) as { error?: unknown; message?: unknown };
        const detail = asString(payload.error) || asString(payload.message);
        if (detail) upstreamMessage = detail;
      } catch {
        // Ignore non-JSON upstream error bodies.
      }
      return errorResponse(upstreamMessage, 'YOUTUBE_RESOLVER_UPSTREAM_ERROR', 502);
    }

    let data: ResolverResponse;
    try {
      data = (await upstream.json()) as ResolverResponse;
    } catch {
      return errorResponse(
        'The resolver returned a non-JSON response.',
        'YOUTUBE_RESOLVER_BAD_RESPONSE',
        502
      );
    }

    const videoUrl = asString(data.videoUrl) || asString(data.url);
    if (!videoUrl) {
      return errorResponse(
        'The resolver did not return a videoUrl.',
        'YOUTUBE_RESOLVER_NO_STREAM',
        502
      );
    }

    const audioUrl = asString(data.audioUrl);
    return Response.json(
      {
        success: true,
        videoUrl,
        audioUrl,
        title: asString(data.title),
        duration: asNumber(data.duration),
        author: asString(data.author) || asString(data.channel),
        thumbnailUrl: asString(data.thumbnailUrl),
        qualityLabel: asString(data.qualityLabel),
        videoMimeType: asString(data.videoMimeType),
        audioMimeType: asString(data.audioMimeType),
        hasAudio: typeof data.hasAudio === 'boolean' ? data.hasAudio : Boolean(audioUrl),
        source: asString(data.source) || 'resolver',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'The resolver timed out. Try again or use local file upload.'
        : err instanceof Error
          ? `Could not reach the resolver: ${err.message}`
          : 'Could not reach the resolver.';
    return errorResponse(message, 'YOUTUBE_RESOLVER_UNREACHABLE', 502);
  }
}
