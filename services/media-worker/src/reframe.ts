import type { CropKeyframe } from '@shorts/shared';

export interface ReframeParams {
  strategy: string;
  sourceWidth: number;
  sourceHeight: number;
  targetWidth: number;
  targetHeight: number;
  keyframes?: CropKeyframe[];
  defaultCenterX?: number; // 0 to 100%
  defaultCenterY?: number; // 0 to 100%
}

export interface ReframeFilterResult {
  filterComplex: string;
  isComplexFilter: boolean;
  keyframes: CropKeyframe[];
}

const STRATEGY_ALIAS_MAP: Record<string, string> = {
  'fit + blur': 'blurred-background',
  'fit-blur': 'blurred-background',
  'fit-entire-frame': 'blurred-background',
  'blurred-background': 'blurred-background',
  'ai smart': 'ai-smart-crop',
  'ai-smart-crop': 'ai-smart-crop',
  gameplay: 'gameplay-focus',
  'gameplay-focus': 'gameplay-focus',
  'face focus': 'speaker-focus',
  'face-focus': 'speaker-focus',
  'speaker focus': 'speaker-focus',
  'speaker-focus': 'speaker-focus',
  center: 'center-crop',
  'center-crop': 'center-crop',
  manual: 'manual-crop',
  'manual-crop': 'manual-crop',
  left: 'left',
  right: 'right',
};

export function normalizeReframeStrategy(strategy: string): string {
  const key = (strategy || 'ai-smart-crop').trim().toLowerCase();
  return STRATEGY_ALIAS_MAP[key] || key;
}

/**
 * Smooth an array of crop keyframes to prevent sudden jumps or camera jitter.
 * Uses an exponential moving average (EMA) filter on horizontal focal centers.
 */
export function smoothKeyframes(
  keyframes: CropKeyframe[],
  alpha: number = 0.25
): CropKeyframe[] {
  if (keyframes.length <= 1) return keyframes;

  const smoothed: CropKeyframe[] = [];
  let currentX = keyframes[0].centerXPercent;
  let currentY = keyframes[0].centerYPercent;

  for (const kf of keyframes) {
    currentX = alpha * kf.centerXPercent + (1 - alpha) * currentX;
    currentY = alpha * kf.centerYPercent + (1 - alpha) * currentY;

    smoothed.push({
      timestamp: kf.timestamp,
      centerXPercent: Math.round(currentX * 10) / 10,
      centerYPercent: Math.round(currentY * 10) / 10,
      scale: kf.scale,
    });
  }

  return smoothed;
}

/**
 * Builds FFmpeg video filter for smart reframing according to strategy.
 */
export function buildReframeFilter(params: ReframeParams): ReframeFilterResult {
  const {
    strategy,
    sourceWidth,
    sourceHeight,
    targetWidth,
    targetHeight,
    keyframes = [],
    defaultCenterX,
    defaultCenterY = 50,
  } = params;

  const normalized = normalizeReframeStrategy(strategy);
  const targetRatio = targetWidth / targetHeight; // e.g. 1080/1920 = 0.5625
  const sourceRatio = sourceWidth / sourceHeight; // e.g. 1920/1080 = 1.777

  // Strategy 1: Blurred Background (fits entire frame with aesthetic frosted glass background)
  if (normalized === 'blurred-background') {
    const filterComplex = [
      `split=2[bg_src][fg_src]`,
      `[bg_src]scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=increase,crop=${targetWidth}:${targetHeight},boxblur=25:5[bg]`,
      `[fg_src]scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=decrease[fg]`,
      `[bg][fg]overlay=(W-w)/2:(H-h)/2`,
    ].join(';');

    return {
      filterComplex,
      isComplexFilter: true,
      keyframes: [],
    };
  }

  // If source already matches target aspect ratio (within 3%):
  if (Math.abs(sourceRatio - targetRatio) < 0.03) {
    return {
      filterComplex: `scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=increase,crop=${targetWidth}:${targetHeight},setsar=1`,
      isComplexFilter: false,
      keyframes: [],
    };
  }

  // Calculate crop window dimensions on source frame
  let cropW: number;
  let cropH: number;

  if (sourceRatio > targetRatio) {
    cropH = sourceHeight;
    cropW = Math.round(sourceHeight * targetRatio);
  } else {
    cropW = sourceWidth;
    cropH = Math.round(sourceWidth / targetRatio);
  }

  // Ensure crop dimensions are even numbers <= source bounds (required by h264/yuv420p)
  cropW = Math.min(sourceWidth, cropW % 2 === 0 ? cropW : cropW - 1);
  cropH = Math.min(sourceHeight, cropH % 2 === 0 ? cropH : cropH - 1);
  cropW = Math.max(2, cropW);
  cropH = Math.max(2, cropH);

  const maxOffsetX = Math.max(0, sourceWidth - cropW);
  const maxOffsetY = Math.max(0, sourceHeight - cropH);

  let focalX = defaultCenterX ?? 50;
  if (normalized === 'left') focalX = 20;
  else if (normalized === 'right') focalX = 80;
  else if (normalized === 'gameplay-focus' && defaultCenterX === undefined) {
    // Gameplay: bias away from extreme edges toward central action crosshair
    focalX = 50;
  }

  let focalY = defaultCenterY;
  if (normalized === 'gameplay-focus' && defaultCenterY === 50) {
    // Slight upper-middle focus keeps HUD/crosshair above bottom captions zone
    focalY = 46;
  }

  if (keyframes.length > 1) {
    const smoothed = smoothKeyframes(keyframes);
    const avgX = smoothed.reduce((acc, k) => acc + k.centerXPercent, 0) / smoothed.length;
    const avgY = smoothed.reduce((acc, k) => acc + k.centerYPercent, 0) / smoothed.length;
    focalX = avgX;
    focalY = avgY;

    const targetOffsetX = Math.round((Math.max(0, Math.min(100, focalX)) / 100) * sourceWidth - cropW / 2);
    const targetOffsetY = Math.round((Math.max(0, Math.min(100, focalY)) / 100) * sourceHeight - cropH / 2);
    const clampedOffsetX = Math.max(0, Math.min(maxOffsetX, targetOffsetX));
    const clampedOffsetY = Math.max(0, Math.min(maxOffsetY, targetOffsetY));

    return {
      filterComplex: `crop=${cropW}:${cropH}:${clampedOffsetX}:${clampedOffsetY},scale=${targetWidth}:${targetHeight},setsar=1`,
      isComplexFilter: false,
      keyframes: smoothed,
    };
  }

  const targetOffsetX = Math.round((Math.max(0, Math.min(100, focalX)) / 100) * sourceWidth - cropW / 2);
  const targetOffsetY = Math.round((Math.max(0, Math.min(100, focalY)) / 100) * sourceHeight - cropH / 2);
  const clampedOffsetX = Math.max(0, Math.min(maxOffsetX, targetOffsetX));
  const clampedOffsetY = Math.max(0, Math.min(maxOffsetY, targetOffsetY));

  return {
    filterComplex: `crop=${cropW}:${cropH}:${clampedOffsetX}:${clampedOffsetY},scale=${targetWidth}:${targetHeight},setsar=1`,
    isComplexFilter: false,
    keyframes: [
      {
        timestamp: 0,
        centerXPercent: focalX,
        centerYPercent: focalY,
        scale: 1.0,
      },
    ],
  };
}
