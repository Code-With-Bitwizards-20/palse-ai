/**
 * Minimal free YouTube resolver Worker.
 *
 * Accepts POST /resolve with { url }. Calls a keyless, yt-dlp-compatible
 * metadata API (a public Piped instance by default, or the URL in the
 * PIPED_API_BASE variable) and returns stream URLs as JSON.
 *
 * No API key is required and nothing is stored.
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json',
};

const DEFAULT_API_BASE = 'https://pipedapi.kavin.rocks';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: CORS_HEADERS });
}

function extractVideoId(input) {
  const value = String(input || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(value)) return value;
  const match = value.match(
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/
  );
  return match ? match[1] : null;
}

function heightFromLabel(label) {
  const match = /(\d{3,4})p/.exec(String(label || ''));
  return match ? Number(match[1]) : 0;
}

function toStreamUrl(stream) {
  if (!stream || typeof stream !== 'object') return null;
  const url = stream.url || stream.videoUrl;
  if (typeof url !== 'string' || !url) return null;
  return url;
}

async function handleResolve(inputUrl, env) {
  const videoId = extractVideoId(inputUrl);
  if (!videoId) {
    return json({ error: 'Invalid YouTube URL or video ID.' }, 400);
  }

  const apiBase = (env && env.PIPED_API_BASE) || DEFAULT_API_BASE;
  const upstreamUrl = `${String(apiBase).replace(/\/+$/, '')}/streams/${videoId}`;

  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    return json({ error: `Could not reach extraction service: ${err.message}` }, 502);
  }

  if (!upstream.ok) {
    return json({ error: `Extraction service HTTP ${upstream.status}.` }, 502);
  }

  let data;
  try {
    data = await upstream.json();
  } catch {
    return json({ error: 'Extraction service returned non-JSON.' }, 502);
  }

  if (data.error || data.message) {
    return json({ error: data.error || data.message }, 502);
  }

  const videoStreams = Array.isArray(data.videoStreams) ? data.videoStreams : [];
  const audioStreams = Array.isArray(data.audioStreams) ? data.audioStreams : [];

  const mp4Videos = videoStreams
    .filter((s) => toStreamUrl(s))
    .filter((s) => String(s.mimeType || s.format || '').toLowerCase().includes('mp4') || !s.mimeType)
    .filter((s) => heightFromLabel(s.quality) <= 1080)
    .sort((a, b) => heightFromLabel(b.quality) - heightFromLabel(a.quality));

  const anyVideos = videoStreams
    .filter((s) => toStreamUrl(s))
    .sort((a, b) => heightFromLabel(b.quality) - heightFromLabel(a.quality));

  const bestVideo = mp4Videos[0] || anyVideos[0];

  const m4aAudios = audioStreams
    .filter((s) => toStreamUrl(s))
    .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
  const bestAudio = m4aAudios.find((s) => String(s.mimeType || '').includes('mp4')) || m4aAudios[0];

  if (!bestVideo) {
    return json({ error: 'No playable stream URLs returned for this video.' }, 502);
  }

  return json({
    success: true,
    videoUrl: toStreamUrl(bestVideo),
    audioUrl: bestAudio ? toStreamUrl(bestAudio) : undefined,
    title: data.title,
    duration: typeof data.duration === 'number' ? data.duration : undefined,
    author: data.uploader,
    thumbnailUrl: data.thumbnailUrl,
    qualityLabel: bestVideo.quality,
    videoMimeType: bestVideo.mimeType,
    audioMimeType: bestAudio ? bestAudio.mimeType : undefined,
    hasAudio: Boolean(bestAudio),
    source: 'piped',
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === '/resolve' && request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: 'Invalid JSON body.' }, 400);
      }
      return handleResolve(body && body.url, env);
    }

    if (url.pathname === '/resolve' && request.method === 'GET') {
      return handleResolve(url.searchParams.get('url'), env);
    }

    return json({ error: 'Not found. Use POST /resolve with { "url": "..." }.' }, 404);
  },
};
