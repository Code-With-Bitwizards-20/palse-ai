import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkSsrf, checkSsrfWithDns, safeFetchHead } from './ssrfGuard.ts';
import { extractYouTubeVideoId } from '../features/ingestion/services/url-validator.ts';

const PUBLIC_DNS = async () => [{ address: '93.184.216.34' }];

describe('SSRF Guard — URL & Redirect Validation', () => {
  it('allows public HTTPS video URLs', () => {
    assert.deepEqual(checkSsrf('https://cdn.example.com/videos/sample.mp4'), { allowed: true });
    assert.deepEqual(
      checkSsrf('https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4'),
      { allowed: true }
    );
  });

  it('blocks non-HTTPS schemes and malformed URLs', () => {
    assert.equal(checkSsrf('http://cdn.example.com/video.mp4').allowed, false);
    assert.equal(checkSsrf('file:///etc/passwd').allowed, false);
    assert.equal(checkSsrf('ftp://example.com/video.mp4').allowed, false);
    assert.equal(checkSsrf('javascript:alert(1)').allowed, false);
    assert.equal(checkSsrf('not-a-url').allowed, false);
  });

  it('blocks loopback, private RFC1918, CGNAT, metadata, IPv6 local, and internal hostnames', () => {
    const blockedUrls = [
      'https://localhost/video.mp4',
      'https://127.0.0.1/video.mp4',
      'https://127.5.6.7:8080/video.mp4',
      'https://0.0.0.0/video.mp4',
      'https://10.0.0.1/internal.mp4',
      'https://172.16.0.1/internal.mp4',
      'https://172.31.255.254/internal.mp4',
      'https://192.168.1.10/video.mp4',
      'https://100.64.0.1/cgnat.mp4',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/video.mp4',
      'https://[fc00::1]/video.mp4',
      'https://[fe80::1]/video.mp4',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://printer.local/video.mp4',
      'https://service.internal/video.mp4',
    ];

    for (const url of blockedUrls) {
      const result = checkSsrf(url);
      assert.equal(result.allowed, false, `Expected SSRF guard to block ${url}`);
    }
  });

  it('blocks redirects pointing to private/metadata hosts via manual redirect mode', async () => {
    const mockFetch = async (_url, init) => {
      assert.equal(init.redirect, 'manual', 'safeFetchHead must enforce redirect: manual');
      return new Response(null, {
        status: 302,
        headers: { location: 'http://169.254.169.254/latest/meta-data/' },
      });
    };

    const result = await safeFetchHead('https://public.example.com/redirect.mp4', {
      fetchImpl: mockFetch,
      dnsLookupImpl: PUBLIC_DNS,
    });
    assert.equal(result.ssrfBlocked, true);
    assert.equal(result.response, undefined);
  });

  it('follows safe HTTPS redirects and falls back to Range GET when HEAD returns 405', async () => {
    const seen = [];
    const mockFetch = async (url, init) => {
      seen.push({ url: String(url), method: init.method });
      if (String(url).includes('redirect.mp4')) {
        return new Response(null, {
          status: 301,
          headers: { location: 'https://cdn.example.com/final.mp4' },
        });
      }
      if (init.method === 'HEAD') {
        return new Response(null, { status: 405 });
      }
      return new Response(null, {
        status: 206,
        headers: { 'content-type': 'video/mp4', 'content-length': '1024' },
      });
    };

    const result = await safeFetchHead('https://public.example.com/redirect.mp4', {
      fetchImpl: mockFetch,
      dnsLookupImpl: PUBLIC_DNS,
    });
    assert.equal(result.ssrfBlocked, undefined);
    assert.equal(result.finalUrl, 'https://cdn.example.com/final.mp4');
    assert.equal(result.response?.status, 206);
    assert.equal(seen[0].method, 'HEAD');
    assert.equal(seen[2].method, 'GET');
  });

  it('aborts after exceeding maximum redirect hops', async () => {
    let count = 0;
    const mockFetch = async () => {
      count++;
      return new Response(null, {
        status: 302,
        headers: { location: `https://cdn.example.com/hop-${count}.mp4` },
      });
    };

    const result = await safeFetchHead('https://cdn.example.com/start.mp4', {
      maxRedirects: 3,
      fetchImpl: mockFetch,
      dnsLookupImpl: PUBLIC_DNS,
    });
    assert.equal(result.response, undefined);
    assert.match(result.error || '', /Too many redirects/i);
  });

  it('blocks hostnames whose DNS resolves to private or loopback IPs', async () => {
    const privateDns = async () => [{ address: '127.0.0.1' }];
    const cgnatDns = async () => [{ address: '10.20.30.40' }];
    assert.equal((await checkSsrfWithDns('https://evil.example.com/v.mp4', privateDns)).allowed, false);
    assert.equal((await checkSsrfWithDns('https://rebind.example.com/v.mp4', cgnatDns)).allowed, false);
    assert.equal((await checkSsrfWithDns('https://public.example.com/v.mp4', PUBLIC_DNS)).allowed, true);
  });

  it('extracts 11-char YouTube IDs for direct client-side Timestamp Studio routing', () => {
    assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=42'), 'dQw4w9WgXcQ');
    assert.equal(extractYouTubeVideoId('https://youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(extractYouTubeVideoId('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(extractYouTubeVideoId('https://cdn.example.com/video.mp4'), null);
  });
});
