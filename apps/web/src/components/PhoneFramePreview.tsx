'use client';

import React, { useRef, useState } from 'react';
import { type PlatformId } from '@shorts/platform-presets';
import type { AspectRatioOption, CaptionStyleConfig } from '@shorts/shared';
import { SafeZoneOverlay } from './SafeZoneOverlay';
import { Move, Smartphone } from 'lucide-react';

export interface PreviewCaptionCue {
  id: string;
  startTime: number;
  endTime: number;
  text: string;
}

interface PhoneFramePreviewProps {
  videoSrc?: string;
  backgroundImageSrc?: string;
  /** 'cover' fills the whole frame; 'bars' puts the full logo in the top and bottom bars. */
  backgroundLayout?: 'cover' | 'bars';
  aspectRatio?: AspectRatioOption;
  reframeStrategy?: string;
  cropCenterX?: number;
  captionStyle: CaptionStyleConfig;
  captions?: PreviewCaptionCue[];
  editableCaptions?: boolean;
  /** True when playing a clip already rendered in the browser with burned-in subtitles */
  isRenderedVideo?: boolean;
  safeZonePlatform?: PlatformId | 'none';
  onCaptionPositionChange?: (xPercent: number, yPercent: number) => void;
  clipIndexLabel?: string;
}

const DEFAULT_SAMPLE_CAPTION = 'Drag or use arrow keys to position captions';

export function PhoneFramePreview({
  videoSrc,
  backgroundImageSrc,
  backgroundLayout = 'cover',
  aspectRatio = '9:16',
  reframeStrategy = 'AI Smart',
  cropCenterX = 50,
  captionStyle,
  captions = [],
  editableCaptions = false,
  isRenderedVideo = false,
  safeZonePlatform = 'none',
  onCaptionPositionChange,
  clipIndexLabel,
}: PhoneFramePreviewProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [isDraggingCaption, setIsDraggingCaption] = useState(false);
  const [videoAspect, setVideoAspect] = useState(16 / 9);

  const xPercent = captionStyle.xPercent ?? 50;
  const yPercent = captionStyle.yPercent ?? 78;

  const activeCue =
    captions.find((c) => currentTime >= c.startTime && currentTime <= c.endTime) ||
    captions[0];

  const previewText = activeCue?.text || DEFAULT_SAMPLE_CAPTION;
  const formattedText = captionStyle.uppercase ? previewText.toUpperCase() : previewText;

  const updateCoordinatesFromPointer = (clientX: number, clientY: number) => {
    if (!frameRef.current || !onCaptionPositionChange) return;
    const rect = frameRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const rawX = ((clientX - rect.left) / rect.width) * 100;
    const rawY = ((clientY - rect.top) / rect.height) * 100;
    const clampedX = Math.round(Math.max(8, Math.min(92, rawX)));
    const clampedY = Math.round(Math.max(8, Math.min(92, rawY)));
    onCaptionPositionChange(clampedX, clampedY);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!editableCaptions || !onCaptionPositionChange) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingCaption(true);
    updateCoordinatesFromPointer(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDraggingCaption) return;
    updateCoordinatesFromPointer(e.clientX, e.clientY);
  };

  const handlePointerUp = () => {
    setIsDraggingCaption(false);
  };

  const handleCaptionKeyDown = (e: React.KeyboardEvent) => {
    if (!editableCaptions || !onCaptionPositionChange) return;
    const step = e.shiftKey ? 10 : 2;
    let nextX = xPercent;
    let nextY = yPercent;

    switch (e.key) {
      case 'ArrowLeft':
        e.preventDefault();
        nextX = Math.max(8, xPercent - step);
        break;
      case 'ArrowRight':
        e.preventDefault();
        nextX = Math.min(92, xPercent + step);
        break;
      case 'ArrowUp':
        e.preventDefault();
        nextY = Math.max(8, yPercent - step);
        break;
      case 'ArrowDown':
        e.preventDefault();
        nextY = Math.min(92, yPercent + step);
        break;
      default:
        return;
    }

    onCaptionPositionChange(nextX, nextY);
  };

  // Aspect ratio CSS classes for viewport box
  const aspectClass =
    aspectRatio === '1:1'
      ? 'aspect-square max-w-[300px]'
      : aspectRatio === '4:5'
        ? 'aspect-[4/5] max-w-[290px]'
        : aspectRatio === '16:9'
          ? 'aspect-video max-w-full'
          : 'aspect-[9/16] max-w-[260px] xs:max-w-[280px]';

  const isImageMode = reframeStrategy === 'Fit + Image';
  const isBlurMode =
    isImageMode || reframeStrategy === 'Fit + Blur' || reframeStrategy === 'blurred-background';
  const isBarsMode = isImageMode && Boolean(backgroundImageSrc) && backgroundLayout === 'bars';

  const videoNode = videoSrc ? (
    <video
      src={videoSrc}
      controls
      playsInline
      preload="metadata"
      onLoadedMetadata={(e) => {
        const v = e.currentTarget;
        if (v.videoWidth > 0 && v.videoHeight > 0) setVideoAspect(v.videoWidth / v.videoHeight);
      }}
      onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
      style={
        !isRenderedVideo && !isBlurMode ? { objectPosition: `${cropCenterX}% 50%` } : undefined
      }
      className={`h-full w-full max-w-full ${
        isRenderedVideo
          ? 'object-contain'
          : isImageMode
            ? 'relative object-contain'
            : isBlurMode
              ? 'object-contain bg-slate-900'
              : 'object-cover'
      }`}
    />
  ) : null;

  const bgOpacity = captionStyle.backgroundOpacity ?? 0.7;
  const bgHex = captionStyle.backgroundColor || '#000000';
  const r = parseInt(bgHex.slice(1, 3) || '00', 16);
  const g = parseInt(bgHex.slice(3, 5) || '00', 16);
  const b = parseInt(bgHex.slice(5, 7) || '00', 16);
  const bgRgba = `rgba(${r}, ${g}, ${b}, ${bgOpacity})`;

  // Scale reference font size cleanly for the miniature phone screen width
  const previewFontPx = Math.max(11, Math.round((captionStyle.fontSize || 52) * 0.28));

  return (
    <div className="flex flex-col items-center w-full">
      {/* Sleek Mobile Phone Bezel */}
      <div
        className={`relative w-full ${aspectClass} rounded-[28px] border-[6px] border-slate-800 bg-black shadow-2xl shadow-black/70 overflow-hidden ring-1 ring-white/10 transition-all`}
      >
        {/* Top Phone Speaker Notch (for portrait modes) */}
        {(aspectRatio === '9:16' || aspectRatio === '4:5') && (
          <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-30 h-3.5 w-16 rounded-full bg-slate-900/90 border border-white/10 flex items-center justify-center gap-1.5">
            <span className="h-1 w-6 rounded-full bg-slate-700" />
            <span className="h-1.5 w-1.5 rounded-full bg-slate-700" />
          </div>
        )}

        {/* Inner Interactive Canvas / Video Container */}
        <div ref={frameRef} className="relative h-full w-full bg-slate-950 overflow-hidden select-none">
          {isBarsMode ? (
            <div className="absolute inset-0 flex flex-col bg-black">
              <div className="relative min-h-0 flex-1 overflow-hidden">
                <img
                  src={backgroundImageSrc}
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                />
              </div>
              <div
                className="relative w-full shrink-0 bg-slate-950"
                style={{ aspectRatio: `${videoAspect}` }}
              >
                {videoNode}
              </div>
              <div className="relative min-h-0 flex-1 overflow-hidden">
                <img
                  src={backgroundImageSrc}
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                />
              </div>
            </div>
          ) : (
            <>
              {isImageMode && backgroundImageSrc && (
                <img
                  src={backgroundImageSrc}
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                />
              )}
              {videoNode || (
                <div className="h-full w-full flex flex-col items-center justify-center p-4 text-center text-slate-500 bg-gradient-to-b from-slate-900 to-black">
                  <Smartphone className="h-8 w-8 mb-2 opacity-40" />
                  <p className="text-xs font-medium text-slate-400">
                    {aspectRatio} Phone Frame Preview
                  </p>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Upload a video file to preview framing &amp; captions
                  </p>
                </div>
              )}
            </>
          )}

          {/* Optional Platform UI Safe Zones */}
          {safeZonePlatform !== 'none' && (
            <SafeZoneOverlay platformId={safeZonePlatform} visible={true} />
          )}

          {/* Clip Identifier Badge */}
          {clipIndexLabel && (
            <div className="pointer-events-none absolute top-3 left-3 z-20 rounded-md bg-black/70 px-2 py-0.5 text-[10px] font-bold text-white border border-white/15 backdrop-blur-sm">
              {clipIndexLabel} • {aspectRatio}
            </div>
          )}

          {/* Draggable + Keyboard-Accessible Caption Overlay Box */}
          {(!isRenderedVideo || editableCaptions) && (
            <div
              role={editableCaptions ? 'slider' : undefined}
              tabIndex={editableCaptions ? 0 : -1}
              aria-label={
                editableCaptions
                  ? `Draggable caption position: horizontal ${xPercent}%, vertical ${yPercent}%. Use arrow keys to reposition.`
                  : undefined
              }
              aria-valuetext={editableCaptions ? `${xPercent}% horizontal, ${yPercent}% vertical` : undefined}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onKeyDown={handleCaptionKeyDown}
              style={{
                left: `${xPercent}%`,
                top: `${yPercent}%`,
                transform: 'translate(-50%, -50%)',
                fontFamily: captionStyle.fontFamily || 'Inter, sans-serif',
                fontSize: `${previewFontPx}px`,
                color: captionStyle.textColor || '#FFFFFF',
                backgroundColor: bgRgba,
                textAlign: captionStyle.textAlign || 'center',
              }}
              className={`absolute z-30 max-w-[88%] rounded-lg px-2.5 py-1 font-extrabold leading-tight shadow-lg transition-shadow focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
                editableCaptions
                  ? 'cursor-grab active:cursor-grabbing border border-dashed border-cyan-400/70 hover:border-cyan-300'
                  : 'pointer-events-none'
              }`}
            >
              {editableCaptions && (
                <span className="inline-flex items-center gap-1 mr-1.5 text-[9px] font-mono uppercase text-cyan-300 align-middle opacity-80">
                  <Move className="h-2.5 w-2.5" />
                </span>
              )}
              <span>{formattedText}</span>
            </div>
          )}
        </div>
      </div>

      {/* Caption Position Readout */}
      {editableCaptions && (
        <p className="mt-2 text-[11px] text-slate-400 text-center">
          Caption anchor: <span className="font-mono text-cyan-300">X {xPercent}%</span>,{' '}
          <span className="font-mono text-cyan-300">Y {yPercent}%</span> (drag caption or use arrow keys)
        </p>
      )}
    </div>
  );
}
