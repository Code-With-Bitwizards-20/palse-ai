export type DetectedPlatform =
  | 'direct-media'
  | 'youtube'
  | 'tiktok'
  | 'twitch'
  | 'vimeo'
  | 'instagram'
  | 'x-twitter'
  | 'unknown';

export interface UrlValidationResult {
  isValid: boolean;
  normalizedUrl: string;
  platform: DetectedPlatform;
  isDirectMedia: boolean;
  errorMessage?: string;
  helpMessage?: string;
  officialExportInstructions?: string[];
}

const DIRECT_MEDIA_EXTENSIONS = /\.(mp4|webm|mov|m4v|ogg|ogv|mkv)($|\?)/i;

const YOUTUBE_ID_REGEX =
  /(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtube-nocookie\.com\/embed\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/;

/**
 * Extract the 11-character YouTube video ID from any supported YouTube URL.
 * Used client-side to open the official embedded Timestamp Studio directly
 * without making an unnecessary /api/upload/url request.
 */
export function extractYouTubeVideoId(input: string): string | null {
  const match = input.trim().match(YOUTUBE_ID_REGEX);
  return match ? match[1] : null;
}

/**
 * Validates a user-supplied URL and detects the source platform.
 * Enforces HTTPS, rejects dangerous schemes (javascript:, file:, data:).
 */
export function validateVideoUrl(input: string): UrlValidationResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      isValid: false,
      normalizedUrl: '',
      platform: 'unknown',
      isDirectMedia: false,
      errorMessage: 'Please enter a valid URL.',
    };
  }

  // Scheme verification
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      isValid: false,
      normalizedUrl: trimmed,
      platform: 'unknown',
      isDirectMedia: false,
      errorMessage: 'Invalid URL format. Include http:// or https://',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      isValid: false,
      normalizedUrl: trimmed,
      platform: 'unknown',
      isDirectMedia: false,
      errorMessage: 'Only HTTPS direct video URLs (or HTTP/HTTPS YouTube preview links) are supported.',
    };
  }

  const host = parsed.hostname.toLowerCase();

  // 1. Direct Media Check (HTTPS required for secure in-browser fetching)
  if (DIRECT_MEDIA_EXTENSIONS.test(parsed.pathname) || DIRECT_MEDIA_EXTENSIONS.test(parsed.href)) {
    if (parsed.protocol !== 'https:') {
      return {
        isValid: false,
        normalizedUrl: parsed.href,
        platform: 'direct-media',
        isDirectMedia: false,
        errorMessage: 'Direct media URLs must use HTTPS for secure in-browser fetching.',
      };
    }
    return {
      isValid: true,
      normalizedUrl: parsed.href,
      platform: 'direct-media',
      isDirectMedia: true,
    };
  }

  // 2. YouTube
  if (host.includes('youtube.com') || host.includes('youtu.be')) {
    return {
      isValid: true,
      normalizedUrl: parsed.href,
      platform: 'youtube',
      isDirectMedia: false,
      helpMessage:
        'YouTube links open the official embed preview and timestamp EDL studio. Best-effort in-browser stream rendering may require a CORS proxy; uploading your own MP4 is the most reliable option.',
      officialExportInstructions: [
        'Open YouTube Studio (studio.youtube.com) on your computer.',
        'Navigate to "Content" and locate your video or livestream VOD.',
        'Click the three dots (⋮) next to the video and select "Download" to save the original MP4 file.',
        'Upload your downloaded MP4 directly into PulseCut AI for in-browser FFmpeg.wasm rendering (nothing is uploaded to a server).',
      ],
    };
  }

  // 3. TikTok
  if (host.includes('tiktok.com')) {
    return {
      isValid: true,
      normalizedUrl: parsed.href,
      platform: 'tiktok',
      isDirectMedia: false,
      helpMessage: 'TikTok web links cannot be loaded without authorized API access.',
      officialExportInstructions: [
        'Open TikTok on your desktop browser or mobile app.',
        'Export or download your original recording via the TikTok Creator Center.',
        'Upload your source video file directly to PulseCut AI.',
      ],
    };
  }

  // 4. Twitch
  if (host.includes('twitch.tv')) {
    return {
      isValid: true,
      normalizedUrl: parsed.href,
      platform: 'twitch',
      isDirectMedia: false,
      helpMessage: 'Twitch VOD streams require stream segment concatenation.',
      officialExportInstructions: [
        'Go to your Twitch Creator Dashboard -> Video Producer.',
        'Find your broadcast and click "Download" or export to YouTube.',
        'Drop the exported MP4 directly into PulseCut AI.',
      ],
    };
  }

  // 5. Instagram
  if (host.includes('instagram.com')) {
    return {
      isValid: true,
      normalizedUrl: parsed.href,
      platform: 'instagram',
      isDirectMedia: false,
      helpMessage: 'Instagram links are protected by authentication barriers and CORS.',
      officialExportInstructions: [
        'Download your original video from your camera roll or Instagram Insights archive.',
        'Upload the MP4 file to PulseCut AI.',
      ],
    };
  }

  // Generic fallback
  return {
    isValid: true,
    normalizedUrl: parsed.href,
    platform: 'unknown',
    isDirectMedia: false,
    helpMessage:
      'This URL does not end in a direct media format (.mp4, .webm, .mov, .mkv). PulseCut AI will try to load it as a direct HTTPS video stream in your browser, subject to CORS.',
  };
}
