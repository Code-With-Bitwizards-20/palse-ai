'use client';

import {
  resolveYouTubeStream,
  type ResolvedYouTubeStream,
  type ResolveYouTubeStreamOptions,
} from './youtubeProxyClient';

export * from './youtubeProxyClient';

export type YouTubeStreamInfo = ResolvedYouTubeStream & { durationSeconds?: number };
export type GetYouTubeStreamOptions = ResolveYouTubeStreamOptions & { corsProxy?: string };

export async function getYouTubeStreamInfo(
  input: string,
  options: GetYouTubeStreamOptions = {}
): Promise<YouTubeStreamInfo> {
  const info = await resolveYouTubeStream(input, options.corsProxy || '', options);
  return { ...info, durationSeconds: info.duration || undefined };
}
