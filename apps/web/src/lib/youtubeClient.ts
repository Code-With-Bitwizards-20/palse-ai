'use client';

import { isAbortError } from './corsProxy';
import { extractYouTubeVideoId } from '@/features/ingestion/services/url-validator';

export { extractYouTubeVideoId };

export type YouTubeStreamSource = 'resolver';

export interface YouTubeStreamInfo {
  videoId: string;
  title?: string;
  author?: string;
  durationSeconds?: number;
  thumbnailUrl?: string;
  videoUrl: string;
  audioUrl?: string;
  videoMimeType?: string;
  audioMimeType?: string;
  qualityLabel?: string;
  hasAudio: boolean;
  source: YouTubeStreamSource;
  /** True when stream URLs came through the server-side resolver. */
  proxied?: boolean;
}

export interface GetYouTubeStreamOptions {
  /** Optional override for the external resolver base URL. */
  proxyBase?: string;
  signal?: AbortSignal;
}

export class YouTubeExtractionError extends Error {
  code: string;

  constructor(message: string, code: string = 'YOUTUBE_EXTRACTION_FAILED') {
    super(message);
    this.name = 'YouTubeExtractionError';
    this.code = code;
  }
}

interface ResolveApiResponse {
  success?: boolean;
  videoUrl?: string;
  audioUrl?: string;
  title?: string;
  duration?: number;
  author?: string;
  thumbnailUrl?: string;
  qualityLabel?: string;
  videoMimeType?: string;
  audioMimeType?: string;
  hasAudio?: boolean;
  source?: string;
  error?: string;
  code?: string;
}

/**
 * Resolves YouTube stream URLs through the same-origin Next.js API route
 * (/api/youtube/resolve). The browser never calls youtube.com directly.
 */
export async function getYouTubeStreamInfo(
  input: string,
  options: GetYouTubeStreamOptions = {}
): Promise<YouTubeStreamInfo> {
  const videoId =
    extractYouTubeVideoId(input) ||
    (/^[a-zA-Z0-9_-]{11}$/.test(input.trim()) ? input.trim() : null);
  if (!videoId) {
    throw new YouTubeExtractionError(
      'That does not look like a valid YouTube URL or 11-character video ID.',
      'YOUTUBE_INVALID_URL'
    );
  }

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const payload: { url: string; proxyBase?: string } = { url: watchUrl };
  if (options.proxyBase?.trim()) {
    payload.proxyBase = options.proxyBase.trim();
  }

  let response: Response;
  try {
    response = await fetch('/api/youtube/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: options.signal,
    });
  } catch (error) {
    if (isAbortError(error)) {
      throw new DOMException('YouTube stream lookup cancelled.', 'AbortError');
    }
    throw new YouTubeExtractionError(
      'Could not reach /api/youtube/resolve. Check your connection or use local file upload.',
      'YOUTUBE_RESOLVER_UNREACHABLE'
    );
  }

  let data: ResolveApiResponse;
  try {
    data = (await response.json()) as ResolveApiResponse;
  } catch {
    throw new YouTubeExtractionError(
      'The server returned a non-JSON response. Use local file upload.',
      'YOUTUBE_RESOLVER_BAD_RESPONSE'
    );
  }

  if (!response.ok || !data.videoUrl) {
    const message =
      data.error ||
      'YouTube link mode requires a resolver URL. Use local file upload or configure YOUTUBE_RESOLVER_URL.';
    throw new YouTubeExtractionError(message, data.code || 'YOUTUBE_RESOLVE_FAILED');
  }

  return {
    videoId,
    title: data.title,
    author: data.author,
    durationSeconds: data.duration,
    thumbnailUrl: data.thumbnailUrl || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    videoUrl: data.videoUrl,
    audioUrl: data.audioUrl,
    videoMimeType: data.videoMimeType,
    audioMimeType: data.audioMimeType,
    qualityLabel: data.qualityLabel,
    hasAudio: typeof data.hasAudio === 'boolean' ? data.hasAudio : Boolean(data.audioUrl),
    source: 'resolver',
    proxied: true,
  };
}
