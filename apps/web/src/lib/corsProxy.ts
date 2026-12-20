/**
 * Helpers for optional user-supplied CORS proxies.
 *
 * The production app is 100% client-side: it never proxies through its own
 * backend. Some third-party hosts (notably YouTube / googlevideo.com) do not
 * send Access-Control-Allow-Origin headers, so a browser fetch only succeeds
 * when the user supplies a CORS proxy (or uploads the video file directly).
 */

export const DEFAULT_CORS_PROXIES = [
  'https://api.allorigins.win/raw?url=',
  'https://corsproxy.io/?url=',
  'https://api.codetabs.com/v1/proxy?quest=',
];

export function buildProxyUrl(proxy: string, targetUrl: string): string {
  const trimmedProxy = proxy.trim();
  if (!trimmedProxy) return targetUrl;

  const encoded = encodeURIComponent(targetUrl);

  if (trimmedProxy.includes('{url}')) {
    return trimmedProxy.replace(/\{url\}/g, encoded);
  }
  if (/[?&](url|u|quest)=$/i.test(trimmedProxy)) {
    return `${trimmedProxy}${encoded}`;
  }
  if (/[?&]$/.test(trimmedProxy)) {
    return `${trimmedProxy}url=${encoded}`;
  }
  if (trimmedProxy.includes('?')) {
    return `${trimmedProxy}&url=${encoded}`;
  }
  // Bare proxy base (for example a Cloudflare Worker URL) expects ?url=<target>.
  return `${trimmedProxy.replace(/\/+$/, '')}/?url=${encoded}`;
}

export function isAbortError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'name' in error &&
      (error as { name?: string }).name === 'AbortError'
  );
}
