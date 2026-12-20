/**
 * Minimal free CORS proxy Worker for browser-side YouTube extraction.
 *
 * Usage:
 *   GET  /?url=<encoded-target>
 *   POST /?url=<encoded-target>
 *   OPTIONS /            (CORS preflight, 204)
 *
 * It also speaks the protocol used by @project516/yt-dlp-wasm:
 *   request header  X-Ytdlp-Headers          JSON object of target headers
 *   response header X-Ytdlp-Status           upstream status code
 *   response header X-Ytdlp-Reason           upstream status text
 *   response header X-Ytdlp-Response-Headers JSON array of [name, value] pairs
 * Redirects are not followed in that mode, so the library can handle them.
 *
 * The Worker is stateless. It forwards requests and adds CORS headers.
 * It sets YouTube Origin/Referer headers when the browser strips them.
 */

const EXPOSE_HEADERS =
  'X-Ytdlp-Status, X-Ytdlp-Reason, X-Ytdlp-Response-Headers, Content-Length, Content-Range, Accept-Ranges, Content-Type';

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-encoding',
  'content-length',
]);

function corsHeaders(request) {
  const requestedHeaders = request.headers.get('Access-Control-Request-Headers');
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      requestedHeaders ||
      '*, Content-Type, Range, X-Ytdlp-Headers, X-Ytdlp-Key, x-yt-origin, x-yt-referer',
    'Access-Control-Expose-Headers': EXPOSE_HEADERS,
    'Access-Control-Max-Age': '86400',
  };
}

function plainText(message, status, cors) {
  return new Response(message, {
    status,
    headers: { ...cors, 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

// Header values must be ASCII for every client to read them.
function asciiJson(value) {
  return JSON.stringify(value).replace(
    /[\u0080-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}

function isYouTubeHost(hostname) {
  return /(^|\.)(youtube\.com|youtu\.be|googlevideo\.com|ytimg\.com|googleusercontent\.com)$/i.test(
    hostname
  );
}

function getTarget(request, url) {
  const raw =
    url.searchParams.get('url') ||
    (url.pathname.length > 1 ? decodeURIComponent(url.pathname.slice(1)) : '');
  if (!raw) return null;
  try {
    const target = new URL(raw);
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return null;
    return target;
  } catch {
    return null;
  }
}

function normalizeRequestHeaders(headers, target, isYtdlpProtocol) {
  // Restore aliases the browser may have sent instead of Origin/Referer.
  const origin = headers.get('x-yt-origin') || headers.get('X-Yt-Origin');
  const referer = headers.get('x-yt-referer') || headers.get('X-Yt-Referer');
  if (origin) headers.set('Origin', origin);
  if (referer) headers.set('Referer', referer);
  headers.delete('x-yt-origin');
  headers.delete('x-yt-referer');
  headers.delete('X-Yt-Origin');
  headers.delete('X-Yt-Referer');
  headers.delete('host');
  headers.delete('accept-encoding');

  if (isYouTubeHost(target.hostname)) {
    if (!headers.has('Origin')) headers.set('Origin', 'https://www.youtube.com');
    if (!headers.has('Referer')) headers.set('Referer', 'https://www.youtube.com/');
  }

  return headers;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const target = getTarget(request, url);
    if (!target) {
      return plainText('Invalid or missing "url" query parameter.', 400, cors);
    }

    const isYtdlpProtocol = Boolean(
      request.headers.get('X-Ytdlp-Headers') || env?.YTDLP_PROTOCOL === '1'
    );

    let headers;
    try {
      headers = normalizeRequestHeaders(
        new Headers(
          isYtdlpProtocol
            ? JSON.parse(request.headers.get('X-Ytdlp-Headers') || '{}')
            : request.headers
        ),
        target,
        isYtdlpProtocol
      );
    } catch {
      return plainText('Invalid X-Ytdlp-Headers JSON.', 400, cors);
    }

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const length = request.headers.get('Content-Length');
    if (length) headers.set('Content-Length', length);

    let upstream;
    try {
      upstream = await fetch(target, {
        method: request.method,
        headers,
        body: hasBody ? request.body : undefined,
        redirect: isYtdlpProtocol ? 'manual' : 'follow',
        ...(hasBody ? { duplex: 'half' } : {}),
      });
    } catch (error) {
      return plainText(`Fetching the target failed: ${error.message}`, 502, cors);
    }

    if (isYtdlpProtocol) {
      return new Response(upstream.body, {
        status: 200,
        headers: {
          ...cors,
          'Content-Type': 'application/octet-stream',
          'X-Ytdlp-Status': String(upstream.status),
          'X-Ytdlp-Reason': upstream.statusText || '',
          'X-Ytdlp-Response-Headers': asciiJson([...upstream.headers]),
        },
      });
    }

    const responseHeaders = new Headers(cors);
    upstream.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (HOP_BY_HOP.has(lower) || lower === 'set-cookie') return;
      if (lower.startsWith('access-control-')) return;
      responseHeaders.set(key, value);
    });
    responseHeaders.set('Access-Control-Allow-Origin', '*');

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  },
};
