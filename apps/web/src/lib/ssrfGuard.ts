/**
 * SSRF Protection Guard
 * Blocks requests to private/loopback/metadata IP ranges, internal hostnames,
 * non-HTTPS URLs, and unsafe redirect hops.
 */

const PRIVATE_IP_PATTERNS = [
  // Unspecified / current network
  /^0\./,
  /^::$/,
  // Loopback
  /^127\./,
  /^::1$/,
  /^localhost$/i,
  // Link-local
  /^169\.254\./,
  /^fe80:/i,
  // Private class A
  /^10\./,
  // Carrier-grade NAT (RFC 6598): 100.64.0.0 – 100.127.255.255
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  // Private class B: 172.16.0.0 – 172.31.255.255
  /^172\.(1[6-9]|2\d|3[01])\./,
  // Private class C
  /^192\.168\./,
  // IPv6 Unique Local (fc00::/7)
  /^f[cd][0-9a-f]{0,2}:/i,
  // IPv4-mapped IPv6
  /^::ffff:0\./i,
  /^::ffff:10\./i,
  /^::ffff:127\./i,
  /^::ffff:169\.254\./i,
  /^::ffff:192\.168\./i,
  /^::ffff:172\.(1[6-9]|2\d|3[01])\./i,
  // Multicast / reserved
  /^224\./,
  /^240\./,
  // AWS / cloud metadata
  /^169\.254\.169\.254$/,
];

export interface SsrfCheckResult {
  allowed: boolean;
  reason?: string;
}

/**
 * Validate a URL for SSRF safety.
 * Returns { allowed: true } when safe, or { allowed: false, reason } when blocked.
 */
export function checkSsrf(rawUrl: string): SsrfCheckResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { allowed: false, reason: 'Invalid URL format.' };
  }

  // Only allow HTTPS (blocks http:, file:, ftp:, gopher:, javascript:, data:)
  if (parsed.protocol !== 'https:') {
    return { allowed: false, reason: 'Only HTTPS URLs are allowed.' };
  }

  const hostname = parsed.hostname.toLowerCase();

  // Strip surrounding brackets for IPv6 literals
  const bare = hostname.replace(/^\[/, '').replace(/\]$/, '');

  for (const pattern of PRIVATE_IP_PATTERNS) {
    if (pattern.test(bare)) {
      return { allowed: false, reason: 'URL resolves to a private or reserved address.' };
    }
  }

  // Block plain "localhost" or internal hostnames (.local, .internal, cloud metadata)
  if (
    bare === 'localhost' ||
    bare.endsWith('.local') ||
    bare.endsWith('.internal') ||
    bare === 'metadata.google.internal' ||
    bare === 'metadata'
  ) {
    return { allowed: false, reason: 'URL resolves to a private or reserved address.' };
  }

  return { allowed: true };
}

export interface SafeFetchHeadResult {
  response?: Response;
  finalUrl: string;
  ssrfBlocked?: boolean;
  error?: string;
}

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string }>>;

/**
 * Check whether an IP literal (IPv4 or IPv6) falls inside private, loopback,
 * CGNAT, link-local, metadata, or reserved address ranges.
 */
export function isPrivateIpLiteral(ip: string): boolean {
  const bare = ip.toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  for (const pattern of PRIVATE_IP_PATTERNS) {
    if (pattern.test(bare)) return true;
  }
  return false;
}

/**
 * Server-side SSRF check combining static URL/hostname checks with DNS resolution
 * so hostnames that resolve to private/loopback/metadata IPs are rejected before fetch.
 */
export async function checkSsrfWithDns(
  rawUrl: string,
  dnsLookupImpl?: DnsLookupFn
): Promise<SsrfCheckResult> {
  const staticCheck = checkSsrf(rawUrl);
  if (!staticCheck.allowed) return staticCheck;

  const parsed = new URL(rawUrl);
  const bare = parsed.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '');

  // If hostname is already an IP literal, static patterns already checked it
  const netMod = await import('node:net');
  if (netMod.isIP(bare)) {
    return isPrivateIpLiteral(bare)
      ? { allowed: false, reason: 'URL resolves to a private or reserved address.' }
      : { allowed: true };
  }

  let lookupFn = dnsLookupImpl;
  if (!lookupFn) {
    const dnsMod = await import('node:dns/promises');
    lookupFn = (host: string) => dnsMod.lookup(host, { all: true });
  }

  let records: Array<{ address: string }>;
  try {
    records = await lookupFn(bare);
  } catch {
    return { allowed: false, reason: 'Could not resolve hostname for security verification.' };
  }

  if (!records || records.length === 0) {
    return { allowed: false, reason: 'Hostname resolved to no IP addresses.' };
  }

  for (const rec of records) {
    if (isPrivateIpLiteral(rec.address)) {
      return { allowed: false, reason: 'URL resolves to a private or reserved address.' };
    }
  }

  return { allowed: true };
}

/**
 * Perform a HEAD request (with optional Range GET fallback on 405) using
 * manual redirect handling so every redirect hop is checked against checkSsrfWithDns().
 */
export async function safeFetchHead(
  initialUrl: string,
  options?: {
    timeoutMs?: number;
    maxRedirects?: number;
    fetchImpl?: typeof fetch;
    dnsLookupImpl?: DnsLookupFn;
  }
): Promise<SafeFetchHeadResult> {
  const timeoutMs = options?.timeoutMs ?? 15_000;
  const maxRedirects = options?.maxRedirects ?? 4;
  const fetchFn = options?.fetchImpl ?? fetch;

  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await checkSsrfWithDns(currentUrl, options?.dnsLookupImpl);
    if (!check.allowed) {
      return {
        finalUrl: currentUrl,
        ssrfBlocked: true,
        error: check.reason ?? 'URL blocked by SSRF protection.',
      };
    }

    let res: Response;
    try {
      res = await fetchFn(currentUrl, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status === 405 || res.status === 501) {
        res = await fetchFn(currentUrl, {
          method: 'GET',
          headers: { Range: 'bytes=0-0' },
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
        // We only need headers; cancel body immediately so large files aren't downloaded here
        res.body?.cancel().catch(() => {});
      }
    } catch {
      return {
        finalUrl: currentUrl,
        error: 'Could not connect to the remote media URL. Please ensure it is publicly accessible.',
      };
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return { finalUrl: currentUrl, error: 'Redirect response missing Location header.' };
      }
      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        return { finalUrl: currentUrl, error: 'Invalid redirect Location header.' };
      }
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  return { finalUrl: currentUrl, error: 'Too many redirects while validating remote URL.' };
}
