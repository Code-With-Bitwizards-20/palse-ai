const CORS_METHODS = 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS';
const DEFAULT_ALLOWED_HEADERS =
  'Content-Type, Range, Authorization, X-Ytdlp-Headers, X-Ytdlp-Key, X-Yt-Origin, X-Yt-Referer, X-Yt-Referrer';
const EXPOSED_HEADERS =
  'X-Ytdlp-Status, X-Ytdlp-Reason, X-Ytdlp-Response-Headers, Content-Length, Content-Range, Content-Type, Accept-Ranges, Content-Disposition, Location';
const YOUTUBE_ORIGIN = 'https://www.youtube.com';
const YOUTUBE_REFERER = 'https://www.youtube.com/';
const YOUTUBE_HOSTS = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|googlevideo\.com)$/i;
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function buildCorsHeaders(request) {
  const requestedHeaders = request.headers.get('access-control-request-headers');
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': CORS_METHODS,
    'Access-Control-Allow-Headers': requestedHeaders || DEFAULT_ALLOWED_HEADERS,
    'Access-Control-Expose-Headers': '*',
    'Access-Control-Max-Age': '86400',
  };
}

function responseHeaders(cors, extra) {
  return new Headers({ ...cors, ...(extra || {}) });
}

function findTargetUrl(requestUrl) {
  const queryTarget =
    requestUrl.searchParams.get('url') ||
    requestUrl.searchParams.get('u') ||
    requestUrl.searchParams.get('quest');
  if (queryTarget && queryTarget.trim()) {
    return queryTarget.trim();
  }

  if (!requestUrl.pathname || requestUrl.pathname === '/') {
    return null;
  }

  const withoutLeadingSlash = requestUrl.pathname.replace(/^\/+/, '');
  const candidates = [withoutLeadingSlash];
  try {
    const decoded = decodeURIComponent(withoutLeadingSlash);
    if (decoded !== withoutLeadingSlash) candidates.push(decoded);
  } catch {
    // Keep only the raw path candidate.
  }

  for (const candidate of candidates) {
    const match = /https?:\/\//i.exec(candidate);
    if (match && match.index >= 0) {
      return `${candidate.slice(match.index)}${requestUrl.search}`;
    }
  }

  return null;
}

function parseForwardedHeaders(raw) {
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) {
    return parsed
      .filter((entry) => Array.isArray(entry) && entry.length >= 2)
      .map(([name, value]) => [String(name), String(value)]);
  }
  if (parsed && typeof parsed === 'object') {
    return Object.entries(parsed).map(([name, value]) => [String(name), String(value)]);
  }
  return null;
}

function isYouTubeHost(hostname) {
  return YOUTUBE_HOSTS.test(hostname);
}

function buildTargetHeaders(request, targetUrl, wrapped) {
  const headers = new Headers();
  let aliasOrigin = request.headers.get('x-yt-origin');
  let aliasReferer = request.headers.get('x-yt-referer') || request.headers.get('x-yt-referrer');

  if (wrapped) {
    const forwarded = parseForwardedHeaders(request.headers.get('x-ytdlp-headers'));
    if (!forwarded) return null;
    for (const [name, value] of forwarded) {
      const lower = name.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(lower) || lower === 'host' || lower === 'content-length') continue;
      if (lower === 'x-yt-origin') {
        aliasOrigin = aliasOrigin || value;
        continue;
      }
      if (lower === 'x-yt-referer' || lower === 'x-yt-referrer') {
        aliasReferer = aliasReferer || value;
        continue;
      }
      if (lower.startsWith('x-ytdlp-')) continue;
      headers.set(name, value);
    }
  } else {
    request.headers.forEach((value, name) => {
      const lower = name.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(lower) || lower === 'host' || lower === 'content-length') return;
      if (lower.startsWith('x-ytdlp-') || lower.startsWith('x-yt-')) return;
      if (lower.startsWith('access-control-')) return;
      headers.set(name, value);
    });
  }

  if (aliasOrigin) headers.set('origin', aliasOrigin);
  if (aliasReferer) headers.set('referer', aliasReferer);
  headers.delete('x-yt-origin');
  headers.delete('x-yt-referer');
  headers.delete('x-yt-referrer');

  const target = new URL(targetUrl);
  if (isYouTubeHost(target.hostname)) {
    const explicitOrigin = aliasOrigin || (wrapped ? headers.get('origin') : null);
    const explicitReferer = aliasReferer || (wrapped ? headers.get('referer') : null);
    headers.set('origin', explicitOrigin || YOUTUBE_ORIGIN);
    headers.set('referer', explicitReferer || YOUTUBE_REFERER);
  }

  headers.set('accept-encoding', 'identity');
  return headers;
}

function collectResponseHeaderPairs(headers) {
  const pairs = [];
  if (typeof headers.getSetCookie === 'function') {
    headers.forEach((value, name) => {
      if (name.toLowerCase() === 'set-cookie') return;
      pairs.push([name, value]);
    });
    for (const value of headers.getSetCookie()) {
      pairs.push(['set-cookie', value]);
    }
  } else {
    headers.forEach((value, name) => {
      pairs.push([name, value]);
    });
  }
  return pairs.filter(([name]) => {
    const lower = name.toLowerCase();
    return !HOP_BY_HOP_HEADERS.has(lower) && !lower.startsWith('access-control-');
  });
}

function buildPlainResponse(upstream, cors) {
  const headers = new Headers(cors);
  upstream.headers.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower) || lower.startsWith('access-control-')) return;
    if (lower === 'set-cookie') return;
    headers.set(name, value);
  });
  if (typeof upstream.headers.getSetCookie === 'function') {
    for (const cookie of upstream.headers.getSetCookie()) {
      headers.append('set-cookie', cookie);
    }
  }
  const body = upstream.body && upstream.status !== 204 && upstream.status !== 304 ? upstream.body : null;
  return new Response(body, { status: upstream.status, statusText: upstream.statusText, headers });
}

function buildWrappedResponse(upstream, cors) {
  const pairs = collectResponseHeaderPairs(upstream.headers);
  const headers = responseHeaders(cors, {
    'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
    'X-Ytdlp-Status': String(upstream.status),
    'X-Ytdlp-Reason': upstream.statusText || '',
    'X-Ytdlp-Response-Headers': JSON.stringify(pairs),
  });
  const body = upstream.body && upstream.status !== 204 && upstream.status !== 304 ? upstream.body : null;
  return new Response(body, { status: 200, headers });
}

function textResponse(message, status, cors, extra) {
  return new Response(message, {
    status,
    headers: responseHeaders(cors, { 'Content-Type': 'text/plain; charset=utf-8', ...(extra || {}) }),
  });
}

export default {
  async fetch(request) {
    const cors = buildCorsHeaders(request);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: responseHeaders(cors) });
    }

    const requestUrl = new URL(request.url);
    const target = findTargetUrl(requestUrl);
    if (!target) {
      return textResponse(
        'Missing target URL. Use /?url=<encoded-url> or /<https://target-url>.',
        400,
        cors
      );
    }

    let targetUrl;
    try {
      targetUrl = new URL(target);
    } catch {
      return textResponse('Invalid target URL.', 400, cors);
    }
    if (targetUrl.protocol !== 'https:' && targetUrl.protocol !== 'http:') {
      return textResponse('Only http:// and https:// targets are supported.', 400, cors);
    }
    if (targetUrl.username || targetUrl.password) {
      return textResponse('Target URL must not include credentials.', 400, cors);
    }

    const wrapped = request.headers.has('x-ytdlp-headers');
    const headers = buildTargetHeaders(request, targetUrl.href, wrapped);
    if (!headers) {
      return textResponse('Invalid X-Ytdlp-Headers JSON.', 400, cors);
    }

    const method = request.method.toUpperCase();
    const init = {
      method,
      headers,
      redirect: wrapped ? 'manual' : 'follow',
    };
    if (method !== 'GET' && method !== 'HEAD') {
      init.body = request.body;
      init.duplex = 'half';
    }

    try {
      const upstream = await fetch(targetUrl.href, init);
      return wrapped ? buildWrappedResponse(upstream, cors) : buildPlainResponse(upstream, cors);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return textResponse(`Proxy fetch failed: ${message}`, 502, cors);
    }
  },
};
