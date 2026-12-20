'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import {
  Upload,
  Sliders,
  Download,
  FileText,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Flame,
  ChevronRight,
  Tv,
  Bot,
  Link2,
  ServerCrash,
  RotateCcw,
  ArrowRight,
  CircleCheck,
  Gamepad2,
  Search,
  Plus,
  XCircle,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Film,
  Laptop,
} from 'lucide-react';
import {
  calculateClips,
  calculateMultiDurationClips,
  validateEdlClips,
  type RemainderStrategy,
  type AspectRatioOption,
  type CaptionStyleConfig,
  type CustomSubtitleCueInput,
  type GeneratedClip,
  type HookOption,
  type SocialPostingCopy,
} from '@shorts/shared';
import { PLATFORM_PRESETS, type PlatformId } from '@shorts/platform-presets';
import { SUBTITLE_THEMES, type SubtitleThemeId } from '@shorts/video-config';
import {
  generateHooks,
  generateLocalShortFilename,
  generatePlatformMetadata,
  evaluateEngagementPotential,
  type GeneratedHook,
  type EngagementBreakdown,
} from '@/lib/localAI';
import { type SubtitleCue, exportToSrt, exportToVtt } from '@/lib/subtitles';
import { DualSourceDropzone } from '@/features/ingestion/components/DualSourceDropzone';
import { extractYouTubeVideoId, validateVideoUrl } from '@/features/ingestion/services/url-validator';
import type { GamingProfile } from '@/lib/gamingClipper';
import type { CandidateClip } from '@/lib/highlightDetector';
import { PhoneFramePreview } from '@/components/PhoneFramePreview';
import { clientProjectStore } from '@/lib/indexedDBStore';
import {
  renderClip,
  triggerBlobDownload,
  terminateFfmpegWorker,
  type BrowserReframeMode,
  type BrowserResolution,
} from '@/lib/ffmpegClient';
import { isAbortError } from '@/lib/corsProxy';

// Lazy-load heavy optional workflows & modals to keep initial Studio load fast
const YouTubeTimestampStudio = dynamic(
  () => import('@/components/YouTubeTimestampStudio').then((m) => m.YouTubeTimestampStudio),
  { ssr: false }
);
const FindMomentsModal = dynamic(
  () => import('@/components/FindMomentsModal').then((m) => m.FindMomentsModal),
  { ssr: false }
);
const ClipEditorModal = dynamic(
  () => import('@/components/ClipEditorModal').then((m) => m.ClipEditorModal),
  { ssr: false }
);

// ─── Types ───────────────────────────────────────────────────────────────────

export type ClippingEngineMode = 'ai-clipping' | 'gaming-clipping' | 'find-moments';
export type BatchGenerationMode = 'multi-duration' | 'sequential' | 'custom-ranges';
export type ReframeStrategy = 'AI Smart' | 'Gameplay' | 'Face Focus' | 'Center' | 'Fit + Blur';
export type EditingStyle = 'Clean' | 'Balanced' | 'High Energy' | 'Extreme';
export type TemplatePresetId = 'standard' | 'gaming-hud' | 'podcast-split' | 'minimal-clean' | 'bold-viral';

interface ShortItem {
  id: string;
  index: number;
  startTime: number;
  endTime: number;
  duration: number;
  filename: string;
  topic: string;
  hook: GeneratedHook;
  engagement: EngagementBreakdown;
  score?: number;
  explanation?: string;
  aspectRatio?: AspectRatioOption;
}

interface UploadResult {
  urlSource?: string;
  originalName?: string;
  sizeBytes?: number;
}

type StudioPhase = 'source' | 'options' | 'processing' | 'results';
type SourceTab = 'upload' | 'url';

const ALL_DURATIONS = [15, 30, 45, 60, 90] as const;
const FONT_CHOICES = ['Inter', 'Impact', 'Montserrat', 'Arial Black', 'Georgia', 'Rubik'] as const;
const CORS_PROXY_STORAGE_KEY = 'pulsecut:corsProxy';

export default function StudioPage() {
  const [phase, setPhase] = useState<StudioPhase>('source');
  const [sourceTab, setSourceTab] = useState<SourceTab>('upload');

  // ── Source / URL State ──
  const [uploadResult, setUploadResult] = useState<UploadResult | null>(null);
  const [urlImportValue, setUrlImportValue] = useState('');
  const [corsProxy, setCorsProxy] = useState('');

  // ── Browser Render State ──
  const [completedClips, setCompletedClips] = useState<GeneratedClip[]>([]);
  const [jobStatus, setJobStatus] = useState<string>('');
  const [jobStage, setJobStage] = useState<string>('');
  const [jobPercent, setJobPercent] = useState<number>(0);
  const [clipPercent, setClipPercent] = useState<number | undefined>(undefined);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  // ── Lightweight Local Preview Info (HTML5 video metadata only — zero local rendering) ──
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(120);
  const [videoWidth, setVideoWidth] = useState<number>(1920);
  const [videoHeight, setVideoHeight] = useState<number>(1080);

  // ── Mani Clips Generation Options ──
  const [clippingMode, setClippingMode] = useState<ClippingEngineMode>('ai-clipping');
  const [gamingProfile, setGamingProfile] = useState<GamingProfile>('GTA VI Gameplay');
  const [batchMode, setBatchMode] = useState<BatchGenerationMode>('multi-duration');
  const [selectedDurations, setSelectedDurations] = useState<number[]>([15, 30, 60]);
  const [clipDuration, setClipDuration] = useState<number>(30);
  const [startOffsetSeconds, setStartOffsetSeconds] = useState<number>(0);
  const [customRanges, setCustomRanges] = useState<
    Array<{ startTime: number; endTime: number; title: string; notes?: string }>
  >([
    { startTime: 0, endTime: 30, title: 'Opening Highlight' },
  ]);
  const [remainderStrategy, setRemainderStrategy] = useState<RemainderStrategy>('ignore');

  // ── Aspect Ratio, Template & Quality ──
  const [templatePreset, setTemplatePreset] = useState<TemplatePresetId>('standard');
  const [targetAspectRatio, setTargetAspectRatio] = useState<AspectRatioOption>('9:16');
  const [selectedPlatform, setSelectedPlatform] = useState<PlatformId>('universal');
  const [reframeStrategy, setReframeStrategy] = useState<ReframeStrategy>('AI Smart');
  const [cropCenterX, setCropCenterX] = useState<number>(50);
  const [resolutionTier, setResolutionTier] = useState<BrowserResolution>('720p');
  const [enable60Fps, setEnable60Fps] = useState<boolean>(true);
  const [subtitleThemeId, setSubtitleThemeId] = useState<SubtitleThemeId>('bold-creator');
  const [enableCaptions, setEnableCaptions] = useState<boolean>(true);
  const [safeZonePreview, setSafeZonePreview] = useState<PlatformId | 'none'>('none');

  // ── Interactive Draggable Caption Style & Custom Transcript ──
  const [captionStyle, setCaptionStyle] = useState<CaptionStyleConfig>({
    fontFamily: 'Inter',
    fontSize: 54,
    textColor: '#FFFFFF',
    highlightColor: '#FACC15',
    backgroundColor: '#000000',
    backgroundOpacity: 0.75,
    textAlign: 'center',
    xPercent: 50,
    yPercent: 78,
    uppercase: false,
  });

  const [manualCaptionText, setManualCaptionText] = useState<string>('');

  const parsedCustomCues: CustomSubtitleCueInput[] = useMemo(() => {
    const lines = manualCaptionText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return [];
    const span = Math.max(2, Math.min(4, videoDuration / lines.length));
    return lines.map((line, i) => ({
      start: Math.round(i * span * 10) / 10,
      end: Math.round(Math.min(videoDuration, (i + 1) * span) * 10) / 10,
      text: line,
    }));
  }, [manualCaptionText, videoDuration]);

  const previewSubtitles: SubtitleCue[] = useMemo(() => {
    if (parsedCustomCues.length > 0) {
      return parsedCustomCues.map((c, idx) => ({
        id: `custom-${idx}`,
        startTime: c.start,
        endTime: c.end,
        text: c.text,
      }));
    }
    return [
      { id: 'prev-1', startTime: 0, endTime: 4, text: 'Type caption lines below to burn them into the MP4' },
    ];
  }, [parsedCustomCues]);

  // ── Clip Plan (Metadata preview prior to in-browser render) ──
  const [shorts, setShorts] = useState<ShortItem[]>([]);
  const [activeShortIndex, setActiveShortIndex] = useState<number>(0);

  // ── Source Notice & YouTube Official Embed State ──
  const [sourceNotice, setSourceNotice] = useState<{
    type: 'youtube' | 'twitch' | 'vimeo' | 'unsupported' | 'error';
    title: string;
    message: string;
    guidance?: string;
    code?: string;
    videoId?: string;
    videoTitle?: string;
    author?: string;
    thumbnailUrl?: string;
    url?: string;
  } | null>(null);
  const [youtubePreviewId, setYoutubePreviewId] = useState<string | null>(null);
  const [youtubeMetadata, setYoutubeMetadata] = useState<{ title?: string; author?: string; url?: string } | null>(null);
  const [pendingEdlClips, setPendingEdlClips] = useState<
    Array<{ startTime: number; endTime: number; title: string; notes?: string }>
  >([]);
  const [pendingEdlVideoId, setPendingEdlVideoId] = useState<string | null>(null);

  // ── Modals & Inline Rename ──
  const [isFindMomentsOpen, setIsFindMomentsOpen] = useState(false);
  const [editingResultIdx, setEditingResultIdx] = useState<number | null>(null);
  const [editingFilenameIdx, setEditingFilenameIdx] = useState<number | null>(null);
  const [editingFilenameValue, setEditingFilenameValue] = useState('');

  // ── Result per-card safe zones ──
  const [cardSafeZones, setCardSafeZones] = useState<Record<number, PlatformId | 'none'>>({});

  const renderAbortRef = useRef<AbortController | null>(null);
  const renderedBlobsRef = useRef<Map<string, Blob>>(new Map());

  // Restore optional CORS proxy from localStorage (used only for remote URL fetching).
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CORS_PROXY_STORAGE_KEY);
      if (saved) setCorsProxy(saved);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    try {
      if (corsProxy.trim()) {
        window.localStorage.setItem(CORS_PROXY_STORAGE_KEY, corsProxy.trim());
      } else {
        window.localStorage.removeItem(CORS_PROXY_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }, [corsProxy]);

  // Honor ?youtubeId=... or ?video=... deep-links directly in Official Timestamp Studio
  // and restore any IndexedDB-persisted EDL clips without leaving the browser.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const paramId = params.get('youtubeId') || params.get('video');
    if (paramId && /^[a-zA-Z0-9_-]{11}$/.test(paramId.trim())) {
      const id = paramId.trim();
      setYoutubePreviewId(id);
      setPendingEdlVideoId(id);
      setYoutubeMetadata({ url: `https://www.youtube.com/watch?v=${id}` });
      setSourceTab('url');
      clientProjectStore.getYouTubeEdl(id).then((saved) => {
        if (saved && Array.isArray(saved.clips) && saved.clips.length > 0) {
          setPendingEdlClips(
            saved.clips.map((c) => ({
              startTime: c.startTime,
              endTime: c.endTime,
              title: c.title,
              notes: c.notes,
            }))
          );
        }
      });
    }
  }, []);

  // Revoke object URL on unmount/change
  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  // Stop any active browser render and revoke generated blob URLs on unmount.
  useEffect(() => {
    return () => {
      renderAbortRef.current?.abort();
      renderedBlobsRef.current.clear();
    };
  }, []);

  // Apply Template Presets cleanly
  const applyTemplatePreset = (presetId: TemplatePresetId) => {
    setTemplatePreset(presetId);
    switch (presetId) {
      case 'gaming-hud':
        setClippingMode('gaming-clipping');
        setTargetAspectRatio('9:16');
        setReframeStrategy('Gameplay');
        setSubtitleThemeId('gaming-edge');
        setCaptionStyle((p) => ({
          ...p,
          fontFamily: 'Impact',
          textColor: '#00FFFF',
          backgroundColor: '#000000',
          backgroundOpacity: 0.75,
          yPercent: 22, // Avoid bottom radar / minimap in GTA UI
          uppercase: true,
        }));
        break;
      case 'podcast-split':
        setClippingMode('ai-clipping');
        setTargetAspectRatio('4:5');
        setReframeStrategy('Face Focus');
        setSubtitleThemeId('podcast-style');
        setCaptionStyle((p) => ({
          ...p,
          fontFamily: 'Inter',
          textColor: '#F8FAFC',
          backgroundColor: '#0F172A',
          backgroundOpacity: 0.85,
          yPercent: 80,
          uppercase: false,
        }));
        break;
      case 'minimal-clean':
        setTargetAspectRatio('9:16');
        setReframeStrategy('Center');
        setSubtitleThemeId('clean-minimal');
        setCaptionStyle((p) => ({
          ...p,
          fontFamily: 'Inter',
          textColor: '#FFFFFF',
          backgroundColor: '#000000',
          backgroundOpacity: 0.5,
          yPercent: 78,
          uppercase: false,
        }));
        break;
      case 'bold-viral':
        setTargetAspectRatio('9:16');
        setReframeStrategy('AI Smart');
        setSubtitleThemeId('bold-creator');
        setCaptionStyle((p) => ({
          ...p,
          fontFamily: 'Arial Black',
          textColor: '#FACC15',
          backgroundColor: '#000000',
          backgroundOpacity: 0.8,
          yPercent: 72,
          uppercase: true,
        }));
        break;
      default:
        setTargetAspectRatio('9:16');
        setReframeStrategy('AI Smart');
        setSubtitleThemeId('bold-creator');
        break;
    }
  };

  // Toggle duration inside Multi-Duration Batch
  const toggleDurationChip = (dur: number) => {
    setSelectedDurations((prev) => {
      if (prev.includes(dur)) {
        return prev.length > 1 ? prev.filter((d) => d !== dur) : prev;
      }
      return [...prev, dur].sort((a, b) => a - b);
    });
  };

  const customEdlValidation = useMemo(() => {
    if (batchMode !== 'custom-ranges') return null;
    return validateEdlClips(customRanges, videoDuration);
  }, [batchMode, customRanges, videoDuration]);

  // Compute clip preview plan cleanly from duration + mode
  useEffect(() => {
    if (videoDuration <= 0) return;
    try {
      let boundaries: Array<{ index: number; startTime: number; endTime: number; duration: number; label?: string }> = [];

      if (batchMode === 'multi-duration') {
        boundaries = calculateMultiDurationClips(videoDuration, selectedDurations, startOffsetSeconds);
      } else if (batchMode === 'custom-ranges') {
        // Preserve exact EDL timestamps (never silently truncate/move invalid ranges)
        boundaries = customRanges.map((r, i) => ({
          index: i + 1,
          startTime: Number(r.startTime) || 0,
          endTime: Number(r.endTime) || 0,
          duration: Math.max(0, Math.round(((Number(r.endTime) || 0) - (Number(r.startTime) || 0)) * 100) / 100),
          label: r.title || `Custom Clip #${i + 1}`,
        }));
      } else {
        const res = calculateClips(videoDuration, clipDuration, remainderStrategy);
        boundaries = res.clips;
      }

      const items: ShortItem[] = boundaries.map((clip) => {
        const topic =
          clip.label ||
          (clippingMode === 'gaming-clipping'
            ? `${gamingProfile} Cut #${clip.index}`
            : `Clip #${clip.index} (${Math.round(clip.duration)}s)`);
        const pacing =
          clippingMode === 'gaming-clipping'
            ? `${gamingProfile} framing processed in-browser via FFmpeg.wasm.`
            : `Rendered in-browser at ${targetAspectRatio} with positioned captions.`;

        const contextText = `Clip ${clip.index}: ${clip.startTime}s to ${clip.endTime}s.`;
        const hooks = generateHooks(contextText, topic);
        const primaryHook = hooks[0] || {
          id: `hook-${clip.index}`,
          category: 'Curiosity',
          text: topic,
          suggestedDurationSeconds: 3.0,
        };
        const engagement = evaluateEngagementPotential(contextText, clip.duration, true);
        const filename = generateLocalShortFilename(topic, clip.index, clip.duration, resolutionTier, enable60Fps ? 60 : 30);

        return {
          id: `short-${clip.index}`,
          index: clip.index,
          startTime: clip.startTime,
          endTime: clip.endTime,
          duration: clip.duration,
          filename,
          topic,
          hook: primaryHook,
          engagement: { ...engagement, pacingNote: pacing },
          score: engagement.score,
          aspectRatio: targetAspectRatio,
        };
      });

      setShorts(items);
      if (items.length > 0 && activeShortIndex >= items.length) setActiveShortIndex(0);

      if (videoFile) {
        clientProjectStore.saveProject({
          id: `proj_${videoFile.name.replace(/[^\w]/g, '_')}`,
          title: videoFile.name.replace(/\.[^.]+$/, ''),
          sourceFilename: videoFile.name,
          sourceDuration: videoDuration,
          sourceWidth: videoWidth,
          sourceHeight: videoHeight,
          sourceFps: enable60Fps ? 60 : 30,
          fileSizeBytes: videoFile.size,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          selectedPlatform,
          targetAspectRatio,
          reframeStrategy,
          selectedDuration: batchMode === 'multi-duration' ? selectedDurations[0] || 30 : clipDuration,
          clippingMode: clippingMode === 'gaming-clipping' ? 'gaming-clipping' : 'ai-clipping',
          clips: items.map((it) => ({
            id: it.id,
            index: it.index,
            startTime: it.startTime,
            endTime: it.endTime,
            duration: it.duration,
            filename: it.filename,
            topic: it.topic,
            hookText: it.hook.text,
            score: it.score || 85,
            aspectRatio: targetAspectRatio,
          })),
        });
      }
    } catch (err) {
      console.error('Error computing clip plan:', err);
    }
  }, [
    videoDuration,
    batchMode,
    selectedDurations,
    startOffsetSeconds,
    customRanges,
    clipDuration,
    remainderStrategy,
    clippingMode,
    gamingProfile,
    targetAspectRatio,
    reframeStrategy,
    resolutionTier,
    enable60Fps,
  ]);

  const revokeClipBlobUrls = useCallback((clip: GeneratedClip) => {
    [clip.previewVideoUrl, clip.srtUrl, clip.vttUrl].forEach((url) => {
      if (url && url.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }
    });
  }, []);

  // ─── Apply persisted YouTube EDL to Custom Ranges ──
  const applyPendingEdlToPlan = useCallback(
    async (authoritativeDur: number) => {
      let edlToApply = pendingEdlClips;
      if (edlToApply.length === 0 && pendingEdlVideoId) {
        const persisted = await clientProjectStore.getYouTubeEdl(pendingEdlVideoId);
        if (persisted?.clips?.length) {
          edlToApply = persisted.clips.map((c) => ({
            startTime: c.startTime,
            endTime: c.endTime,
            title: c.title,
            notes: c.notes,
          }));
        }
      }

      if (edlToApply.length > 0) {
        const exactEdl = edlToApply.map((c) => ({
          startTime: c.startTime,
          endTime: c.endTime,
          title: c.title,
          notes: c.notes,
        }));
        setCustomRanges(exactEdl);
        setBatchMode('custom-ranges');

        const edlCheck = validateEdlClips(exactEdl, authoritativeDur);
        if (!edlCheck.valid) {
          setWorkerError(
            `EDL validation failed against media duration (${authoritativeDur.toFixed(2)}s): ${edlCheck.errors
              .map((e) => e.reason)
              .join(' ')} Edit the Custom Times below or choose the full-length video.`
          );
        }
      }
    },
    [pendingEdlClips, pendingEdlVideoId]
  );

  const probeVideoMetadata = useCallback(
    async (src: string): Promise<{ duration: number; width?: number; height?: number }> => {
      return new Promise((resolve) => {
        if (typeof document === 'undefined') {
          resolve({ duration: 0 });
          return;
        }
        const vid = document.createElement('video');
        vid.preload = 'metadata';
        vid.muted = true;
        let settled = false;
        const finish = (result: { duration: number; width?: number; height?: number }) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          vid.removeAttribute('src');
          try {
            vid.load();
          } catch {
            // ignore cleanup errors
          }
          resolve(result);
        };
        const timer = setTimeout(() => finish({ duration: 0 }), 4000);
        vid.onloadedmetadata = () => {
          const duration = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 0;
          finish({
            duration,
            width: vid.videoWidth || undefined,
            height: vid.videoHeight || undefined,
          });
        };
        vid.onerror = () => finish({ duration: 0 });
        vid.src = src;
      });
    },
    []
  );

  // ─── Local File Selection (100% browser-side, nothing uploaded) ──
  const handleFileSelected = useCallback(
    async (file: File) => {
      setVideoFile(file);
      setWorkerError(null);
      setSourceNotice(null);
      completedClips.forEach(revokeClipBlobUrls);
      setCompletedClips([]);
      renderedBlobsRef.current.clear();
      setIsCancelling(false);
      setJobStatus('');
      setJobStage('');
      setJobPercent(0);
      setClipPercent(undefined);

      const objUrl = URL.createObjectURL(file);
      setLocalPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return objUrl;
      });

      const meta = await probeVideoMetadata(objUrl);
      const authoritativeDur = meta.duration > 0 ? meta.duration : videoDuration > 0 ? videoDuration : 120;
      setVideoDuration(authoritativeDur);
      if (meta.width) setVideoWidth(meta.width);
      if (meta.height) setVideoHeight(meta.height);

      await applyPendingEdlToPlan(authoritativeDur);
      setUploadResult({ originalName: file.name, sizeBytes: file.size });
      setPhase('options');
    },
    [applyPendingEdlToPlan, completedClips, probeVideoMetadata, revokeClipBlobUrls, videoDuration]
  );

  // ─── URL Import (client-side only: direct media URLs or YouTube preview) ──
  const handleUrlImport = useCallback(
    async (overrideUrl?: string) => {
      const trimmed = (overrideUrl ?? urlImportValue).trim();
      if (!trimmed) return;
      if (overrideUrl) setUrlImportValue(trimmed);
      setWorkerError(null);
      setSourceNotice(null);

      const ytId = extractYouTubeVideoId(trimmed);
      if (ytId) {
        setYoutubePreviewId(ytId);
        setPendingEdlVideoId(ytId);
        setYoutubeMetadata({ url: trimmed });
        setSourceTab('url');
        if (typeof window !== 'undefined') {
          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.set('youtubeId', ytId);
          window.history.replaceState({}, '', nextUrl.toString());
        }
        return;
      }

      const validation = validateVideoUrl(trimmed);
      if (!validation.isValid) {
        setSourceNotice({
          type: 'error',
          title: 'Invalid or blocked video URL',
          message: validation.errorMessage || 'Please enter a valid public HTTPS video URL.',
          url: trimmed,
        });
        return;
      }

      if (!validation.isDirectMedia && validation.platform !== 'unknown') {
        const noticeType =
          validation.platform === 'youtube'
            ? 'youtube'
            : validation.platform === 'twitch'
              ? 'twitch'
              : validation.platform === 'vimeo'
                ? 'vimeo'
                : 'unsupported';
        const label =
          validation.platform === 'x-twitter'
            ? 'X / Twitter'
            : validation.platform.charAt(0).toUpperCase() + validation.platform.slice(1);
        setSourceNotice({
          type: noticeType,
          title: `${label} links cannot be fetched directly in your browser`,
          message:
            validation.helpMessage ||
            'Use a direct MP4/WebM/MOV URL or upload the video file directly.',
          guidance: validation.officialExportInstructions?.length
            ? validation.officialExportInstructions
                .map((step, index) => `${index + 1}) ${step}`)
                .join(' ')
            : undefined,
          url: trimmed,
        });
        return;
      }

      setVideoFile(null);
      setLocalPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      completedClips.forEach(revokeClipBlobUrls);
      setCompletedClips([]);
      renderedBlobsRef.current.clear();
      setIsCancelling(false);
      setJobStatus('');
      setJobStage('');
      setJobPercent(0);
      setClipPercent(undefined);

      const meta = await probeVideoMetadata(trimmed);
      const authoritativeDur = meta.duration > 0 ? meta.duration : videoDuration > 0 ? videoDuration : 120;
      setVideoDuration(authoritativeDur);
      if (meta.width) setVideoWidth(meta.width);
      if (meta.height) setVideoHeight(meta.height);

      let originalName = 'Remote Video';
      try {
        const pathname = new URL(trimmed).pathname;
        const last = pathname.split('/').filter(Boolean).pop();
        if (last) originalName = decodeURIComponent(last);
      } catch {
        // keep default name
      }

      await applyPendingEdlToPlan(authoritativeDur);
      setUploadResult({ urlSource: trimmed, originalName });
      setPhase('options');
    },
    [urlImportValue, applyPendingEdlToPlan, completedClips, probeVideoMetadata, revokeClipBlobUrls, videoDuration]
  );

  // ─── GeneratedClip metadata builder (100% local) ──
  const buildGeneratedClip = useCallback(
    (params: {
      short: ShortItem;
      projectId: string;
      mp4Url: string;
      srtUrl?: string;
      vttUrl?: string;
      cues: CustomSubtitleCueInput[];
      aspectRatio: AspectRatioOption;
      reframeStrategy: string;
      cropCenterX: number;
      subtitleThemeId: string;
      captionStyle?: CaptionStyleConfig;
    }): GeneratedClip => {
      const {
        short,
        projectId,
        mp4Url,
        srtUrl,
        vttUrl,
        cues,
        aspectRatio,
        reframeStrategy,
        cropCenterX,
        subtitleThemeId,
        captionStyle,
      } = params;

      const hookTypes: Record<string, HookOption['type']> = {
        Question: 'question',
        Curiosity: 'curiosity',
        Problem: 'problem-solution',
        Surprise: 'surprise',
        Educational: 'educational',
        Story: 'story',
        'Bold Statement': 'bold-statement',
        Contrarian: 'contrarian',
        Mistake: 'problem-solution',
        Warning: 'bold-statement',
        Result: 'bold-statement',
        'Before/After': 'contrarian',
      };
      const toHookOption = (hook: GeneratedHook, fallbackIndex: number): HookOption => ({
        id: hook.id || `hook-${fallbackIndex}`,
        type: hookTypes[hook.category] || 'curiosity',
        text: hook.text,
        spokenSnippet: hook.subtext,
        rationale: hook.subtext || `Generated from clip context (${hook.category}).`,
      });

      const contextText = `Clip ${short.index}: ${short.startTime}s to ${short.endTime}s. ${short.topic}`;
      const alternativeHooks = generateHooks(contextText, short.topic)
        .slice(1)
        .map(toHookOption);
      const platformIds = Object.keys(PLATFORM_PRESETS) as PlatformId[];
      const socialMetadata = platformIds.reduce((acc, platform) => {
        const meta = generatePlatformMetadata(contextText, platform, short.index, short.duration);
        acc[platform] = {
          platform,
          title: meta.title,
          caption: meta.caption,
          description: meta.description,
          hashtags: meta.hashtags,
          cta: meta.callToAction,
          thumbnailText: meta.coverText,
          suggestedCoverTimestamp: short.startTime,
        } satisfies SocialPostingCopy;
        return acc;
      }, {} as Record<PlatformId, SocialPostingCopy>);

      const transcriptSegments = cues
        .map((cue, idx) => ({
          id: `seg-${short.index}-${idx}`,
          start: Math.max(0, Math.min(short.duration, cue.start - short.startTime)),
          end: Math.max(0, Math.min(short.duration, cue.end - short.startTime)),
          text: cue.text,
          words: [],
        }))
        .filter((seg) => seg.end > seg.start);

      return {
        id: `${projectId}-clip-${short.index}`,
        projectId,
        clipIndex: short.index,
        startTime: short.startTime,
        endTime: short.endTime,
        duration: short.duration,
        aspectRatio,
        status: 'READY',
        mainTopic: short.topic,
        summary: `${Math.round(short.duration)}s clip (${short.startTime.toFixed(1)}s–${short.endTime.toFixed(1)}s) — ${short.hook.text}`,
        engagementPotential: short.score ?? short.engagement.score,
        engagementRationale: short.engagement.pacingNote,
        selectedHook: toHookOption(short.hook, 0),
        alternativeHooks,
        transcriptSegments,
        subtitleThemeId,
        captionStyle,
        reframeStrategy,
        cropTimeline: [
          {
            timestamp: 0,
            centerXPercent: cropCenterX,
            centerYPercent: 50,
            scale: 1,
          },
        ],
        socialMetadata,
        cleanFilename: short.filename,
        detailedFilename: short.filename,
        mp4File: short.filename,
        renders: {},
        previewVideoUrl: mp4Url,
        srtUrl,
        vttUrl,
      };
    },
    []
  );

  // ─── Render All Planned Clips in the Browser (FFmpeg.wasm) ───────────────
  const startBrowserRender = useCallback(async () => {
    const source: Blob | File | string | null = videoFile || uploadResult?.urlSource || null;
    if (!source) {
      setWorkerError('No source media is loaded. Choose a video file or direct media URL first.');
      return;
    }
    if (shorts.length === 0) {
      setWorkerError('No clips are planned. Adjust your clip settings first.');
      return;
    }

    if (batchMode === 'custom-ranges') {
      const edlCheck = validateEdlClips(customRanges, videoDuration);
      if (!edlCheck.valid) {
        setWorkerError(
          `Fix EDL timestamp range errors before rendering: ${edlCheck.errors.map((e) => e.reason).join(' ')}`
        );
        return;
      }
    }

    setWorkerError(null);
    setIsCancelling(false);
    completedClips.forEach(revokeClipBlobUrls);
    renderedBlobsRef.current.clear();
    setCompletedClips([]);
    setJobPercent(0);
    setClipPercent(0);
    setJobStatus('RENDERING');
    setJobStage('Loading FFmpeg.wasm in your browser (first run downloads ~30 MB core from CDN)...');
    setPhase('processing');

    const controller = new AbortController();
    renderAbortRef.current = controller;
    const projectId = `browser_${Date.now()}`;
    const results: GeneratedClip[] = [];

    try {
      for (let i = 0; i < shorts.length; i += 1) {
        if (controller.signal.aborted) {
          throw new DOMException('Render cancelled.', 'AbortError');
        }
        const short = shorts[i];
        setJobStage(`Rendering clip ${i + 1} of ${shorts.length}: ${short.topic}`);

        const clipCues = enableCaptions
          ? parsedCustomCues.filter((cue) => cue.end > short.startTime && cue.start < short.endTime)
          : [];
        const relativeCues: CustomSubtitleCueInput[] = clipCues.map((cue) => ({
          start: Math.max(0, cue.start - short.startTime),
          end: Math.min(short.duration, cue.end - short.startTime),
          text: cue.text,
        }));
        const reframeMode: BrowserReframeMode = reframeStrategy === 'Fit + Blur' ? 'fit-blur' : 'crop';

        const blob = await renderClip({
          source,
          start: short.startTime,
          end: short.endTime,
          aspectRatio: targetAspectRatio,
          resolution: resolutionTier,
          reframe: reframeMode,
          cropCenterX,
          fps: enable60Fps ? 60 : 30,
          captions: clipCues.map((cue) => ({ start: cue.start, end: cue.end, text: cue.text })),
          captionStyle: enableCaptions ? captionStyle : undefined,
          corsProxy: corsProxy.trim() || undefined,
          signal: controller.signal,
          onProgress: (clipProgress, stage) => {
            const clamped = Math.max(0, Math.min(1, clipProgress));
            setClipPercent(Math.round(clamped * 100));
            setJobPercent(Math.round(((i + clamped) / shorts.length) * 100));
            if (stage) setJobStage(stage);
          },
        });

        const mp4Url = URL.createObjectURL(blob);
        const subtitleCues: SubtitleCue[] = relativeCues.map((cue, idx) => ({
          id: `cue-${idx}`,
          startTime: cue.start,
          endTime: cue.end,
          text: cue.text,
        }));
        const srtUrl =
          subtitleCues.length > 0
            ? URL.createObjectURL(new Blob([exportToSrt(subtitleCues)], { type: 'text/plain' }))
            : undefined;
        const vttUrl =
          subtitleCues.length > 0
            ? URL.createObjectURL(new Blob([exportToVtt(subtitleCues)], { type: 'text/plain' }))
            : undefined;

        const clip = buildGeneratedClip({
          short,
          projectId,
          mp4Url,
          srtUrl,
          vttUrl,
          cues: clipCues,
          aspectRatio: targetAspectRatio,
          reframeStrategy,
          cropCenterX,
          subtitleThemeId,
          captionStyle: enableCaptions ? captionStyle : undefined,
        });
        renderedBlobsRef.current.set(clip.id, blob);
        results.push(clip);
        setCompletedClips([...results]);
        setJobPercent(Math.round(((i + 1) / shorts.length) * 100));
      }
      setJobStatus('COMPLETED');
      setJobStage('All clips rendered locally in your browser.');
      setPhase('results');
    } catch (error) {
      if (isAbortError(error)) {
        setJobStatus('CANCELLED');
        setJobStage('Browser render cancelled.');
        setWorkerError('Processing was cancelled cleanly before completion.');
      } else {
        setJobStatus('FAILED');
        setJobStage('Browser render failed.');
        setWorkerError(
          error instanceof Error
            ? error.message
            : 'FFmpeg.wasm failed to render the clip in your browser.'
        );
      }
      setPhase(results.length > 0 ? 'results' : 'options');
    } finally {
      if (renderAbortRef.current === controller) renderAbortRef.current = null;
      setIsCancelling(false);
    }
  }, [
    videoFile,
    uploadResult,
    shorts,
    batchMode,
    customRanges,
    videoDuration,
    enableCaptions,
    parsedCustomCues,
    reframeStrategy,
    targetAspectRatio,
    resolutionTier,
    cropCenterX,
    enable60Fps,
    captionStyle,
    corsProxy,
    subtitleThemeId,
    completedClips,
    revokeClipBlobUrls,
    buildGeneratedClip,
  ]);

  // ─── Cancel Running Browser Render ───────────────────────────────────────
  const handleCancelJob = useCallback(() => {
    setIsCancelling(true);
    renderAbortRef.current?.abort();
    terminateFfmpegWorker();
  }, []);

  // ─── Re-render a single edited clip in the browser ───────────────────────
  const handleBrowserRerender = useCallback(
    async (updatedClip: GeneratedClip, cues: CustomSubtitleCueInput[]): Promise<GeneratedClip> => {
      const source: Blob | File | string | null = videoFile || uploadResult?.urlSource || null;
      if (!source) {
        throw new Error('No source media is available for browser re-render.');
      }

      const blob = await renderClip({
        source,
        start: updatedClip.startTime,
        end: updatedClip.endTime,
        aspectRatio: updatedClip.aspectRatio || targetAspectRatio,
        resolution: resolutionTier,
        reframe: updatedClip.reframeStrategy === 'Fit + Blur' ? 'fit-blur' : 'crop',
        cropCenterX: updatedClip.cropTimeline?.[0]?.centerXPercent ?? cropCenterX,
        fps: enable60Fps ? 60 : 30,
        captions: cues.map((cue) => ({
          start: updatedClip.startTime + cue.start,
          end: updatedClip.startTime + cue.end,
          text: cue.text,
        })),
        captionStyle: updatedClip.captionStyle,
        corsProxy: corsProxy.trim() || undefined,
      });

      revokeClipBlobUrls(updatedClip);
      const mp4Url = URL.createObjectURL(blob);
      renderedBlobsRef.current.set(updatedClip.id, blob);

      const subtitleCues: SubtitleCue[] = cues.map((cue, idx) => ({
        id: `cue-${idx}`,
        startTime: cue.start,
        endTime: cue.end,
        text: cue.text,
      }));
      const srtUrl =
        subtitleCues.length > 0
          ? URL.createObjectURL(new Blob([exportToSrt(subtitleCues)], { type: 'text/plain' }))
          : undefined;
      const vttUrl =
        subtitleCues.length > 0
          ? URL.createObjectURL(new Blob([exportToVtt(subtitleCues)], { type: 'text/plain' }))
          : undefined;

      return {
        ...updatedClip,
        status: 'READY',
        previewVideoUrl: mp4Url,
        srtUrl,
        vttUrl,
        transcriptSegments: cues.map((cue, idx) => ({
          id: `seg-${updatedClip.clipIndex}-${idx}`,
          start: cue.start,
          end: cue.end,
          text: cue.text,
          words: [],
        })),
      };
    },
    [
      videoFile,
      uploadResult,
      targetAspectRatio,
      resolutionTier,
      cropCenterX,
      enable60Fps,
      corsProxy,
      revokeClipBlobUrls,
    ]
  );

  const handleDownloadAllClips = useCallback(() => {
    completedClips.forEach((clip, idx) => {
      const blob = renderedBlobsRef.current.get(clip.id);
      const filename = clip.detailedFilename || clip.cleanFilename || `clip-${idx + 1}.mp4`;
      if (blob) {
        window.setTimeout(() => triggerBlobDownload(blob, filename), idx * 150);
      } else if (clip.previewVideoUrl) {
        const anchor = document.createElement('a');
        anchor.href = clip.previewVideoUrl;
        anchor.download = filename;
        anchor.click();
      }
    });
  }, [completedClips]);

  const handleRenameShort = (idx: number, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) { setEditingFilenameIdx(null); setEditingFilenameValue(''); return; }
    const final = trimmed.endsWith('.mp4') ? trimmed : `${trimmed}.mp4`;
    setShorts((prev) => prev.map((s, i) => (i === idx ? { ...s, filename: final } : s)));
    setEditingFilenameIdx(null);
    setEditingFilenameValue('');
  };

  const handleMomentFound = (momentClip: CandidateClip) => {
    setBatchMode('custom-ranges');
    setCustomRanges((prev) => [
      { startTime: momentClip.startTime, endTime: momentClip.endTime, title: momentClip.title },
      ...prev,
    ]);
  };

  const handleDownloadSubtitles = (format: 'srt' | 'vtt') => {
    const text = format === 'srt' ? exportToSrt(previewSubtitles) : exportToVtt(previewSubtitles);
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `subtitles.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const resetStudio = () => {
    renderAbortRef.current?.abort();
    renderAbortRef.current = null;
    terminateFfmpegWorker();
    completedClips.forEach(revokeClipBlobUrls);
    renderedBlobsRef.current.clear();
    setPhase('source');
    setUploadResult(null);
    setCompletedClips([]);
    setWorkerError(null);
    setJobStatus('');
    setJobStage('');
    setJobPercent(0);
    setClipPercent(undefined);
    setVideoFile(null);
    setLocalPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setUrlImportValue('');
    setIsCancelling(false);
  };

  const activePreviewVideo = localPreviewUrl || uploadResult?.urlSource;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans overflow-x-hidden">
      {/* Browser-Only Pipeline Status Bar */}
      <div className="bg-emerald-950/50 border-b border-emerald-500/20 px-3 sm:px-4 py-2 text-xs text-emerald-200 flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5">
          <Laptop className="h-4 w-4 text-emerald-400 shrink-0" />
          <strong>100% Browser Pipeline</strong> — FFmpeg.wasm cuts, reframes, and burns captions on this device. No server, no database, no API keys.
        </span>
        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border bg-emerald-500/15 border-emerald-500/30 text-emerald-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Zero-Backend · IndexedDB EDL
        </span>
      </div>

      {/* Source Notice Banner (e.g. YouTube Terms & Timestamp Studio Offer) */}
      {sourceNotice && (
        <div
          role="region"
          aria-label="Source notice"
          className="bg-amber-950/80 border-b border-amber-500/40 px-4 py-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <div className="h-9 w-9 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
              {sourceNotice.type === 'youtube' ? <Tv className="h-5 w-5 text-red-400" /> : <AlertTriangle className="h-5 w-5" />}
            </div>
            <div>
              <p className="text-sm font-bold text-amber-200">{sourceNotice.title}</p>
              <p className="text-xs text-amber-300/90 mt-0.5 max-w-3xl leading-relaxed">{sourceNotice.message}</p>
              {sourceNotice.guidance && (
                <p className="text-[11px] text-slate-300 mt-1 italic">{sourceNotice.guidance}</p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {sourceNotice.type === 'youtube' && sourceNotice.videoId && (
              <button
                type="button"
                onClick={() => {
                  setYoutubePreviewId(sourceNotice.videoId!);
                  setYoutubeMetadata({
                    title: sourceNotice.videoTitle,
                    author: sourceNotice.author,
                    url: sourceNotice.url,
                  });
                  setSourceTab('url');
                  setSourceNotice(null);
                }}
                className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white transition-all shadow-lg"
              >
                <Tv className="h-3.5 w-3.5" />
                <span>Preview &amp; Save Timestamps</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSourceTab('upload');
                setSourceNotice(null);
              }}
              className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-300 transition-all"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Upload Original File</span>
            </button>
            <button
              type="button"
              onClick={() => setSourceNotice(null)}
              className="text-xs text-slate-300 hover:text-white px-2 py-1"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Browser Render Error Banner */}
      {workerError && (
        <div
          role="alert"
          className="bg-red-950/75 border-b border-red-500/40 px-4 py-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <ServerCrash className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-red-200">Browser Render Attention Needed</p>
              <p className="text-xs text-red-300 mt-0.5">
                {workerError} Your media never leaves this device — fix the issue above and try again.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {phase === 'options' && (
              <button
                type="button"
                onClick={startBrowserRender}
                className="flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg bg-red-500/20 border border-red-500/40 text-red-200 hover:bg-red-500/30"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Retry Browser Render
              </button>
            )}
            <button
              type="button"
              onClick={() => setWorkerError(null)}
              className="text-xs text-slate-300 hover:text-white px-2 py-1"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Studio Container */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-3 xs:px-4 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-6">
        {/* Studio Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg bg-cyan-500/10 border border-cyan-500/30 px-2.5 py-0.5 text-[11px] font-bold text-cyan-400 uppercase tracking-wider">
                PulseCut AI Studio
              </span>
              <span className="text-xs text-slate-400">100% Browser • Zero Server • Zero API Keys</span>
            </div>
            <h1 className="text-xl xs:text-2xl sm:text-3xl font-extrabold tracking-tight text-white mt-1.5">
              Multi-Duration Clipping &amp; Caption Studio
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Create 15s, 30s, 45s, 60s, and 90s clips in 9:16, 1:1, 4:5, or 16:9 with draggable captions — rendered locally in your browser with FFmpeg.wasm.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setClippingMode('ai-clipping')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all min-h-[40px] ${
                clippingMode === 'ai-clipping'
                  ? 'bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-500/20'
                  : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              <Bot className="h-4 w-4 shrink-0" />
              <span>AI Clipping</span>
            </button>

            <button
              type="button"
              onClick={() => setClippingMode('gaming-clipping')}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all min-h-[40px] ${
                clippingMode === 'gaming-clipping'
                  ? 'bg-purple-600 text-white shadow-lg shadow-purple-500/20'
                  : 'bg-slate-900 border border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              <Gamepad2 className="h-4 w-4 text-amber-300 shrink-0" />
              <span>GTA / Gaming</span>
            </button>

            <button
              type="button"
              onClick={() => setIsFindMomentsOpen(true)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-900 border border-purple-500/40 text-purple-300 hover:bg-purple-500/10 transition-all min-h-[40px]"
            >
              <Search className="h-4 w-4 text-purple-400 shrink-0" />
              <span>Find Moments</span>
            </button>
          </div>
        </div>

        {/* Phase Indicator — responsive wrap for 315px viewports */}
        <nav aria-label="Studio workflow steps" className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
          {(['source', 'options', 'processing', 'results'] as StudioPhase[]).map((p, i) => {
            const labels: Record<StudioPhase, string> = {
              source: '1. Source',
              options: '2. Clip & Caption Plan',
              processing: '3. Browser Render',
              results: '4. Phone Preview & Download',
            };
            const done = ['source', 'options', 'processing', 'results'].indexOf(phase) > i;
            const active = phase === p;
            return (
              <React.Fragment key={p}>
                <span
                  className={`px-2.5 py-1.5 rounded-lg transition-all ${
                    active
                      ? 'bg-cyan-500 text-slate-950 font-bold'
                      : done
                        ? 'bg-slate-800 text-emerald-400'
                        : 'bg-slate-900 text-slate-500'
                  }`}
                >
                  {done && <CircleCheck className="inline h-3.5 w-3.5 mr-1" />}
                  {labels[p]}
                </span>
                {i < 3 && <ChevronRight className="h-3 w-3 text-slate-700 hidden xs:inline" />}
              </React.Fragment>
            );
          })}
          {phase !== 'source' && (
            <button
              type="button"
              onClick={resetStudio}
              className="ml-auto text-slate-400 hover:text-white text-xs flex items-center gap-1 py-1 px-2"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Start over
            </button>
          )}
        </nav>

        {/* ════════════════════════════════════════════════════════════════
            PHASE 1: SOURCE INGESTION
            ════════════════════════════════════════════════════════════════ */}
        {phase === 'source' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-1">
              <button
                type="button"
                onClick={() => setSourceTab('upload')}
                className={`flex items-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-t-lg border-b-2 transition-all ${
                  sourceTab === 'upload'
                    ? 'border-cyan-400 text-cyan-300'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Upload className="h-4 w-4" />
                Upload File
              </button>
              <button
                type="button"
                onClick={() => setSourceTab('url')}
                className={`flex items-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-t-lg border-b-2 transition-all ${
                  sourceTab === 'url'
                    ? 'border-cyan-400 text-cyan-300'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                <Link2 className="h-4 w-4" />
                URL / YouTube Link
              </button>
            </div>

            {sourceTab === 'upload' ? (
              <div className="space-y-4">
                {pendingEdlClips.length > 0 && (
                  <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-cyan-200">
                    <span>
                      <strong>{pendingEdlClips.length} YouTube timestamp marker{pendingEdlClips.length === 1 ? '' : 's'} queued.</strong>{' '}
                      Upload your own downloaded MP4 below and those exact time ranges will pre-load in Custom Times.
                    </span>
                    <button
                      type="button"
                      onClick={() => setPendingEdlClips([])}
                      className="text-[11px] text-slate-300 hover:text-white underline"
                    >
                      Clear markers
                    </button>
                  </div>
                )}
                <DualSourceDropzone
                  onVideoSelected={handleFileSelected}
                  onUrlSubmitted={(url) => handleUrlImport(url)}
                  isProcessing={false}
                />
                <p className="text-[11px] text-slate-400 text-center">
                  Your selected file stays in this browser tab for FFmpeg.wasm rendering — nothing is uploaded to a server.
                </p>
              </div>
            ) : youtubePreviewId ? (
              <YouTubeTimestampStudio
                videoId={youtubePreviewId}
                initialTitle={youtubeMetadata?.title}
                author={youtubeMetadata?.author}
                url={youtubeMetadata?.url || `https://www.youtube.com/watch?v=${youtubePreviewId}`}
                onEdlChange={(clips) => {
                  setPendingEdlVideoId(youtubePreviewId);
                  setPendingEdlClips(
                    clips.map((c) => ({
                      startTime: c.startTime,
                      endTime: c.endTime,
                      title: c.title,
                      notes: c.notes,
                    }))
                  );
                }}
                onUploadOriginal={(savedClips) => {
                  setPendingEdlVideoId(youtubePreviewId);
                  if (Array.isArray(savedClips) && savedClips.length > 0) {
                    setPendingEdlClips(
                      savedClips.map((c) => ({
                        startTime: c.startTime,
                        endTime: c.endTime,
                        title: c.title,
                        notes: c.notes,
                      }))
                    );
                  }
                  setYoutubePreviewId(null);
                  setSourceTab('upload');
                }}
                onChangeUrl={() => {
                  setYoutubePreviewId(null);
                  setUrlImportValue('');
                }}
              />
            ) : (
              <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-200">
                  <Link2 className="h-5 w-5 text-cyan-400 shrink-0" />
                  <span>Import Direct Media URL or Preview YouTube Link</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Paste a direct MP4/WebM/MOV URL to clip locally in your browser, or paste a YouTube link to open the
                  official embed preview, timestamp EDL builder, and best-effort in-browser stream rendering.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="studio-url-input"
                    type="url"
                    aria-label="Direct media URL or YouTube link"
                    value={urlImportValue}
                    onChange={(e) => setUrlImportValue(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleUrlImport()}
                    placeholder="https://mycdn.example.com/video.mp4"
                    className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleUrlImport()}
                    disabled={!urlImportValue.trim()}
                    className="flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 font-bold text-sm transition-all min-h-[44px]"
                  >
                    <ArrowRight className="h-4 w-4" />
                    <span>Continue</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            PHASE 2: MULTI-DURATION OPTIONS, PHONE FRAME PREVIEW & CAPTION POSITIONING
            ════════════════════════════════════════════════════════════════ */}
        {phase === 'options' && uploadResult && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT COLUMN: Controls (5 cols on lg) */}
            <div className="lg:col-span-5 space-y-5 bg-slate-900/60 border border-slate-800/80 rounded-2xl p-4 sm:p-5">
              {/* Source Badge */}
              <div className="flex items-center gap-3 bg-slate-950/70 border border-slate-800 rounded-xl p-3">
                <Film className="h-5 w-5 text-cyan-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-xs sm:text-sm text-white truncate">
                    {uploadResult.originalName || videoFile?.name || 'Remote Video'}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {videoFile ? 'Local file (in browser memory)' : 'Remote URL (fetched in browser)'} • Duration: {Math.round(videoDuration)}s • {videoWidth}×{videoHeight}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={resetStudio}
                  aria-label="Remove video and start over"
                  className="text-slate-400 hover:text-red-400 p-1.5"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              {/* CORS proxy for remote media URLs */}
              {!videoFile && uploadResult.urlSource && (
                <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                  <label htmlFor="studio-cors-proxy" className="block text-[11px] font-semibold text-slate-300">
                    CORS Proxy URL (optional, for remote media)
                  </label>
                  <input
                    id="studio-cors-proxy"
                    type="text"
                    value={corsProxy}
                    onChange={(e) => setCorsProxy(e.target.value)}
                    placeholder="https://your-cors-proxy.example.com/?url="
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-white placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
                  />
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Remote hosts that block cross-origin fetches (CORS) may need a proxy you trust. The browser tries the
                    direct URL first, then this proxy. Local file uploads never need it. Saved locally in your browser.
                  </p>
                </div>
              )}

              {/* Template Presets */}
              <div className="space-y-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">
                  Template Preset
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {[
                    { id: 'standard', label: 'Viral Shorts' },
                    { id: 'gaming-hud', label: 'GTA / Gaming HUD' },
                    { id: 'podcast-split', label: 'Podcast 4:5' },
                    { id: 'bold-viral', label: 'Bold Yellow' },
                    { id: 'minimal-clean', label: 'Minimal Clean' },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => applyTemplatePreset(t.id as TemplatePresetId)}
                      className={`px-2.5 py-2 rounded-lg text-[11px] font-bold border transition-all ${
                        templatePreset === t.id
                          ? 'bg-indigo-600 border-indigo-400 text-white'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Generation Strategy */}
              <div className="space-y-3">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400">
                  Clip Generation Strategy
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'multi-duration', label: 'Multi-Length' },
                    { id: 'sequential', label: 'Full Split' },
                    { id: 'custom-ranges', label: 'Custom Times' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setBatchMode(m.id as BatchGenerationMode)}
                      className={`py-2 px-2 rounded-lg text-xs font-bold border transition-all ${
                        batchMode === m.id
                          ? 'bg-cyan-500 text-slate-950 border-cyan-400'
                          : 'bg-slate-950 border-slate-800 text-slate-300'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {batchMode === 'multi-duration' && (
                  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-semibold">Select Clip Durations (Batch):</span>
                      <span className="text-cyan-400 font-mono">{selectedDurations.length} selected</span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {ALL_DURATIONS.map((d) => {
                        const active = selectedDurations.includes(d);
                        return (
                          <button
                            key={d}
                            type="button"
                            onClick={() => toggleDurationChip(d)}
                            className={`py-2 rounded-lg text-xs font-bold border transition-all ${
                              active
                                ? 'bg-cyan-500 text-slate-950 border-cyan-400'
                                : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
                            }`}
                          >
                            {d}s
                          </button>
                        );
                      })}
                    </div>
                    <div className="pt-1 flex items-center justify-between gap-3 text-xs">
                      <label htmlFor="multi-start-offset" className="text-slate-400">
                        Start Offset (sec):
                      </label>
                      <input
                        id="multi-start-offset"
                        type="number"
                        min={0}
                        max={Math.max(0, Math.floor(videoDuration - 5))}
                        value={startOffsetSeconds}
                        onChange={(e) => setStartOffsetSeconds(Math.max(0, Number(e.target.value)))}
                        className="w-24 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-right font-mono text-white"
                      />
                    </div>
                  </div>
                )}

                {batchMode === 'sequential' && (
                  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    <span className="text-xs text-slate-300 font-semibold block">Segment Length:</span>
                    <div className="grid grid-cols-5 gap-1.5">
                      {ALL_DURATIONS.map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setClipDuration(d)}
                          className={`py-2 rounded-lg text-xs font-bold border transition-all ${
                            clipDuration === d
                              ? 'bg-cyan-500 text-slate-950 border-cyan-400'
                              : 'bg-slate-900 text-slate-400 border-slate-800'
                          }`}
                        >
                          {d}s
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {batchMode === 'custom-ranges' && (
                  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                    {pendingEdlVideoId && (
                      <p className="text-[11px] text-cyan-200/90 bg-cyan-950/30 border border-cyan-500/20 rounded-lg px-2.5 py-1.5 leading-snug">
                        Loaded saved YouTube EDL markers for <code className="font-mono">{pendingEdlVideoId}</code>.
                        Bounds are checked against your uploaded MP4&apos;s browser-read duration ({videoDuration.toFixed(1)}s); duration alone does not prove video identity.
                      </p>
                    )}
                    {customRanges.map((r, i) => (
                      <div key={i} className="grid grid-cols-12 gap-1.5 items-center text-xs">
                        <input
                          type="number"
                          min={0}
                          step={0.1}
                          value={r.startTime}
                          aria-label={`Custom clip ${i + 1} start seconds`}
                          onChange={(e) =>
                            setCustomRanges((prev) =>
                              prev.map((item, idx) => (idx === i ? { ...item, startTime: Number(e.target.value) } : item))
                            )
                          }
                          className="col-span-3 rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-white font-mono"
                        />
                        <input
                          type="number"
                          min={0}
                          step={0.1}
                          value={r.endTime}
                          aria-label={`Custom clip ${i + 1} end seconds`}
                          onChange={(e) =>
                            setCustomRanges((prev) =>
                              prev.map((item, idx) => (idx === i ? { ...item, endTime: Number(e.target.value) } : item))
                            )
                          }
                          className="col-span-3 rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-white font-mono"
                        />
                        <input
                          type="text"
                          value={r.title}
                          aria-label={`Custom clip ${i + 1} title`}
                          onChange={(e) =>
                            setCustomRanges((prev) =>
                              prev.map((item, idx) => (idx === i ? { ...item, title: e.target.value } : item))
                            )
                          }
                          className="col-span-5 rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-white"
                        />
                        <button
                          type="button"
                          aria-label={`Remove custom clip ${i + 1}`}
                          onClick={() => setCustomRanges((prev) => prev.filter((_, idx) => idx !== i))}
                          className="col-span-1 text-slate-400 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setCustomRanges((prev) => [
                          ...prev,
                          { startTime: 0, endTime: Math.min(30, Math.floor(videoDuration)), title: `Clip #${prev.length + 1}` },
                        ])
                      }
                      className="w-full py-1.5 rounded-lg border border-dashed border-slate-700 text-xs text-cyan-400 hover:border-cyan-400 flex items-center justify-center gap-1"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Timestamp Range
                    </button>
                    {customEdlValidation && !customEdlValidation.valid && (
                      <div
                        role="alert"
                        className="rounded-lg border border-rose-500/40 bg-rose-950/50 p-2.5 text-[11px] text-rose-200 space-y-1"
                      >
                        <p className="font-bold text-rose-300">Invalid EDL Range (exceeds {videoDuration.toFixed(1)}s MP4 or zero-length):</p>
                        {customEdlValidation.errors.map((er, errIdx) => (
                          <p key={errIdx}>• {er.reason}</p>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Aspect Ratio & Reframe */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Aspect Ratio
                  </label>
                  <div className="grid grid-cols-4 gap-1">
                    {(['9:16', '1:1', '4:5', '16:9'] as const).map((ratio) => (
                      <button
                        key={ratio}
                        type="button"
                        onClick={() => setTargetAspectRatio(ratio)}
                        className={`py-2 rounded-lg text-xs font-bold border ${
                          targetAspectRatio === ratio
                            ? 'bg-purple-600 border-purple-400 text-white'
                            : 'bg-slate-950 border-slate-800 text-slate-400'
                        }`}
                      >
                        {ratio}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="studio-reframe" className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Reframing
                  </label>
                  <select
                    id="studio-reframe"
                    value={reframeStrategy}
                    onChange={(e) => setReframeStrategy(e.target.value as ReframeStrategy)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-2 text-xs text-slate-200"
                  >
                    <option value="AI Smart">AI Smart Pan</option>
                    <option value="Gameplay">Gameplay (HUD Safe)</option>
                    <option value="Face Focus">Face Focus</option>
                    <option value="Center">Center Crop</option>
                    <option value="Fit + Blur">Fit + Blur BG</option>
                  </select>
                </div>
              </div>

              {/* Horizontal Crop Anchor */}
              <div className="space-y-1">
                <div className="flex justify-between text-xs">
                  <label htmlFor="studio-crop-pan" className="text-slate-400 font-semibold">Crop Horizontal Center</label>
                  <span className="font-mono text-cyan-400">{cropCenterX}%</span>
                </div>
                <input
                  id="studio-crop-pan"
                  type="range"
                  min={10}
                  max={90}
                  value={cropCenterX}
                  onChange={(e) => setCropCenterX(Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>

              {/* Caption Styling & Custom Text Controls */}
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Captions &amp; Burn-In Style
                  </span>
                  <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enableCaptions}
                      onChange={(e) => setEnableCaptions(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    Burn Captions
                  </label>
                </div>

                {enableCaptions && (
                  <>
                    <select
                      aria-label="Subtitle Theme Preset"
                      value={subtitleThemeId}
                      onChange={(e) => setSubtitleThemeId(e.target.value as SubtitleThemeId)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-xs text-slate-200"
                    >
                      {Object.values(SUBTITLE_THEMES).map((t) => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <select
                        aria-label="Caption Font Family"
                        value={captionStyle.fontFamily}
                        onChange={(e) => setCaptionStyle((p) => ({ ...p, fontFamily: e.target.value }))}
                        className="rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white"
                      >
                        {FONT_CHOICES.map((f) => <option key={f} value={f}>{f}</option>)}
                      </select>

                      <div className="flex items-center gap-1">
                        <span className="text-[10px] text-slate-400">Size</span>
                        <input
                          aria-label="Caption font size"
                          type="range"
                          min={28}
                          max={90}
                          value={captionStyle.fontSize || 54}
                          onChange={(e) => setCaptionStyle((p) => ({ ...p, fontSize: Number(e.target.value) }))}
                          className="w-full accent-cyan-400"
                        />
                      </div>

                      <div className="flex items-center gap-1.5">
                        <label htmlFor="studio-cap-color" className="text-[10px] text-slate-400">Text</label>
                        <input
                          id="studio-cap-color"
                          type="color"
                          value={captionStyle.textColor || '#FFFFFF'}
                          onChange={(e) => setCaptionStyle((p) => ({ ...p, textColor: e.target.value }))}
                          className="h-7 w-full rounded bg-slate-900 border border-slate-700 cursor-pointer"
                        />
                      </div>

                      <div className="flex items-center gap-1.5">
                        <label htmlFor="studio-bg-color" className="text-[10px] text-slate-400">BG</label>
                        <input
                          id="studio-bg-color"
                          type="color"
                          value={captionStyle.backgroundColor || '#000000'}
                          onChange={(e) => setCaptionStyle((p) => ({ ...p, backgroundColor: e.target.value }))}
                          className="h-7 w-full rounded bg-slate-900 border border-slate-700 cursor-pointer"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1">
                        {(['left', 'center', 'right'] as const).map((al) => {
                          const Icon = al === 'left' ? AlignLeft : al === 'right' ? AlignRight : AlignCenter;
                          return (
                            <button
                              key={al}
                              type="button"
                              aria-label={`Align captions ${al}`}
                              onClick={() => setCaptionStyle((p) => ({ ...p, textAlign: al }))}
                              className={`p-1.5 rounded border ${
                                captionStyle.textAlign === al
                                  ? 'border-cyan-500 bg-cyan-500/20 text-cyan-300'
                                  : 'border-slate-800 bg-slate-900 text-slate-400'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5" />
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => setCaptionStyle((p) => ({ ...p, uppercase: !p.uppercase }))}
                          className={`px-2 py-1 rounded border text-[11px] font-bold ${
                            captionStyle.uppercase
                              ? 'border-cyan-500 bg-cyan-500/20 text-cyan-300'
                              : 'border-slate-800 bg-slate-900 text-slate-400'
                          }`}
                        >
                          UPPER
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-slate-400">BG Alpha</span>
                        <input
                          aria-label="Caption background opacity"
                          type="range"
                          min={0}
                          max={100}
                          value={Math.round((captionStyle.backgroundOpacity ?? 0.75) * 100)}
                          onChange={(e) => setCaptionStyle((p) => ({ ...p, backgroundOpacity: Number(e.target.value) / 100 }))}
                          className="w-20 accent-cyan-400"
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="manual-captions-input" className="block text-[11px] text-slate-400 mb-1">
                        Custom / Manual Captions (optional — one line per cue, burned into the rendered MP4 in your browser):
                      </label>
                      <textarea
                        id="manual-captions-input"
                        rows={2}
                        value={manualCaptionText}
                        onChange={(e) => setManualCaptionText(e.target.value)}
                        placeholder="Optional: paste or type custom caption lines here..."
                        className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Resolution & 60 FPS */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  {(['720p', '1080p'] as const).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => setResolutionTier(tier)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                        resolutionTier === tier
                          ? 'bg-cyan-500/20 border-cyan-500 text-cyan-300'
                          : 'bg-slate-950 border-slate-800 text-slate-400'
                      }`}
                    >
                      {tier.toUpperCase()}
                    </button>
                  ))}
                  <span className="text-[10px] text-slate-500">720p is faster in-browser</span>
                </div>
                <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enable60Fps}
                    onChange={(e) => setEnable60Fps(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  <span>60 FPS CFR</span>
                </label>
              </div>
            </div>

            {/* RIGHT COLUMN: Live Phone-Frame Interactive Preview + Clip Plan (7 cols) */}
            <div className="lg:col-span-7 space-y-5">
              <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-white uppercase tracking-wider">
                      Interactive Phone-Frame Preview &amp; Caption Drag
                    </h2>
                    <p className="text-xs text-slate-400">
                      Drag the caption box inside the phone screen (or use keyboard arrow keys) before rendering in your browser.
                    </p>
                  </div>
                  <select
                    aria-label="Preview platform safe-zone overlay"
                    value={safeZonePreview}
                    onChange={(e) => setSafeZonePreview(e.target.value as PlatformId | 'none')}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200"
                  >
                    <option value="none">Safe Zones: Off</option>
                    <option value="youtube-shorts">YouTube Shorts Safe Zone</option>
                    <option value="tiktok">TikTok Safe Zone</option>
                    <option value="instagram-reels">Instagram Reels Safe Zone</option>
                    <option value="x">X Safe Zone</option>
                  </select>
                </div>

                <PhoneFramePreview
                  videoSrc={activePreviewVideo}
                  aspectRatio={targetAspectRatio}
                  reframeStrategy={reframeStrategy}
                  cropCenterX={cropCenterX}
                  captionStyle={captionStyle}
                  captions={previewSubtitles}
                  editableCaptions={enableCaptions}
                  safeZonePlatform={safeZonePreview}
                  onCaptionPositionChange={(xPercent, yPercent) =>
                    setCaptionStyle((prev) => ({ ...prev, xPercent, yPercent }))
                  }
                  clipIndexLabel={`Preview • ${shorts.length} clip(s)`}
                />
              </div>

              {/* Planned Output Clips + Primary Render CTA */}
              <div className="bg-slate-900/60 border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200">
                      Planned Browser Renders ({shorts.length})
                    </h3>
                    <p className="text-xs text-slate-400">
                      Each clip renders independently to a {targetAspectRatio} MP4 with FFmpeg.wasm in your browser.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={startBrowserRender}
                    disabled={
                      shorts.length === 0 ||
                      Boolean(customEdlValidation && !customEdlValidation.valid)
                    }
                    title={
                      customEdlValidation && !customEdlValidation.valid
                        ? 'Fix invalid EDL timestamp ranges before rendering'
                        : undefined
                    }
                    className="flex items-center gap-2 bg-gradient-to-r from-cyan-500 to-purple-600 hover:from-cyan-400 hover:to-purple-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-bold px-5 py-3 rounded-xl shadow-lg shadow-cyan-500/20 transition-all active:scale-95 min-h-[44px]"
                  >
                    <Laptop className="h-4 w-4" />
                    <span>
                      {customEdlValidation && !customEdlValidation.valid
                        ? 'Fix Invalid EDL Ranges'
                        : `Render ${shorts.length} Clip${shorts.length === 1 ? '' : 's'} in Browser`}
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
                <p className="text-[11px] text-slate-400">
                  Rendering runs entirely on this device using FFmpeg.wasm. The first run downloads a ~30 MB engine
                  core; keep this tab open until rendering finishes.
                </p>

                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {shorts.map((short, idx) => (
                    <div
                      key={short.id}
                      onClick={() => setActiveShortIndex(idx)}
                      className={`p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                        activeShortIndex === idx
                          ? 'bg-slate-900 border-cyan-500/70'
                          : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-xs text-white">#{short.index}</span>
                          <span className="text-[11px] font-mono px-1.5 py-0.5 bg-slate-800 text-cyan-300 rounded">
                            {short.duration}s
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            {short.startTime.toFixed(1)}s → {short.endTime.toFixed(1)}s
                          </span>
                          <span className="text-[11px] text-slate-300 font-medium truncate">{short.topic}</span>
                        </div>
                        {editingFilenameIdx === idx ? (
                          <input
                            autoFocus
                            value={editingFilenameValue}
                            onChange={(e) => setEditingFilenameValue(e.target.value)}
                            onBlur={() => handleRenameShort(idx, editingFilenameValue)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleRenameShort(idx, editingFilenameValue);
                              if (e.key === 'Escape') { setEditingFilenameIdx(null); setEditingFilenameValue(''); }
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className="mt-1 bg-slate-800 border border-cyan-500/40 rounded px-2 py-0.5 text-xs text-white font-mono w-full max-w-xs"
                          />
                        ) : (
                          <p
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingFilenameIdx(idx);
                              setEditingFilenameValue(short.filename);
                            }}
                            className="text-[10px] text-slate-500 font-mono truncate mt-0.5 hover:text-slate-300"
                            title="Click to rename export filename"
                          >
                            {short.filename}
                          </p>
                        )}
                      </div>
                      <span className="text-xs font-bold text-emerald-400 shrink-0 flex items-center gap-1">
                        <Flame className="h-3.5 w-3.5" />
                        {short.score || 82}/100
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            PHASE 3: IN-BROWSER RENDER MONITOR & CANCELLATION
            ════════════════════════════════════════════════════════════════ */}
        {phase === 'processing' && (
          <div className="max-w-2xl mx-auto space-y-6 py-6" aria-live="polite" role="status">
            <div className="text-center space-y-1">
              <div className="inline-flex items-center gap-2 bg-sky-500/10 border border-sky-500/30 rounded-full px-4 py-1.5 text-xs font-mono text-sky-300">
                <span className="h-2 w-2 rounded-full bg-sky-400 animate-pulse" />
                Local Browser Render • FFmpeg.wasm
              </div>
            </div>

            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Laptop className="h-5 w-5 text-sky-400 animate-pulse" />
                  <span className="font-bold text-white">Rendering in Your Browser</span>
                </div>
                <span className="text-sm font-mono font-bold text-cyan-400">{jobPercent}%</span>
              </div>

              <div className="w-full h-3 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-cyan-500 to-purple-500 transition-all duration-300 rounded-full"
                  style={{ width: `${Math.max(3, jobPercent)}%` }}
                />
              </div>

              {clipPercent !== undefined && (
                <p className="text-xs text-slate-300 font-mono">
                  Current clip FFmpeg encoding progress: <span className="text-cyan-300 font-bold">{clipPercent}%</span>
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="bg-slate-950/60 rounded-xl p-3 space-y-1">
                  <span className="text-slate-400 uppercase tracking-wider font-semibold text-[10px]">Status</span>
                  <p className="text-slate-100 font-semibold">{jobStatus || 'RENDERING'}</p>
                </div>
                <div className="bg-slate-950/60 rounded-xl p-3 space-y-1">
                  <span className="text-slate-400 uppercase tracking-wider font-semibold text-[10px]">Active Stage</span>
                  <p className="text-slate-100 font-semibold">
                    {jobStage || 'Preparing FFmpeg.wasm in your browser...'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800 text-xs">
                <span className="text-slate-400">
                  No server involved — all encoding happens on this device. Keep this tab open.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCancelJob}
                    disabled={isCancelling || jobStatus === 'CANCELLED'}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600/20 border border-rose-500/40 hover:bg-rose-600/30 disabled:opacity-50 text-rose-300 font-bold"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    {isCancelling ? 'Cancelling...' : 'Cancel Render'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ════════════════════════════════════════════════════════════════
            PHASE 4: PHONE-FRAME PREVIEWS, EDITING & EXPORTS
            ════════════════════════════════════════════════════════════════ */}
        {phase === 'results' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-emerald-950/50 border border-emerald-500/30 rounded-2xl p-4">
              <div className="flex items-start sm:items-center gap-3">
                <CheckCircle2 className="h-6 w-6 text-emerald-400 shrink-0" />
                <div>
                  <p className="font-bold text-emerald-200">Browser Render Complete</p>
                  <p className="text-xs text-emerald-300/90">
                    {completedClips.length} clip{completedClips.length === 1 ? '' : 's'} rendered locally in your browser
                    with FFmpeg.wasm
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {completedClips.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadAllClips}
                    className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-white shadow-lg"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download All ({completedClips.length})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDownloadSubtitles('srt')}
                  className="text-xs font-semibold px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  Plan .SRT
                </button>
                <button
                  type="button"
                  onClick={resetStudio}
                  className="flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  New Video
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
              {completedClips.map((clip, idx) => {
                const mp4DownloadUrl = clip.previewVideoUrl || '';
                const srtUrl = clip.srtUrl || '';
                const vttUrl = clip.vttUrl || '';

                return (
                  <article
                    key={clip.id || idx}
                    className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 flex flex-col gap-4 hover:border-slate-700 transition-colors"
                  >
                    {/* Live Mobile Phone-Frame Playback */}
                    <PhoneFramePreview
                      videoSrc={mp4DownloadUrl}
                      aspectRatio={clip.aspectRatio || targetAspectRatio}
                      captionStyle={clip.captionStyle || captionStyle}
                      isRenderedVideo={true}
                      safeZonePlatform={cardSafeZones[idx] || 'none'}
                      clipIndexLabel={`Short #${clip.clipIndex ?? idx + 1}`}
                    />

                    {/* Card Controls & Safe Zone Selector */}
                    <div className="space-y-3 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="font-bold text-sm text-white line-clamp-1">
                            Short #{clip.clipIndex ?? idx + 1} — {clip.mainTopic}
                          </h3>
                          <span className="shrink-0 bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold px-2 py-0.5 rounded-full flex items-center gap-0.5">
                            <Flame className="h-3 w-3" />
                            {clip.engagementPotential ?? 85}/100
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 font-mono mt-1">
                          {clip.startTime?.toFixed(1)}s – {clip.endTime?.toFixed(1)}s ({clip.duration?.toFixed(1)}s)
                        </p>
                        {clip.selectedHook?.text && (
                          <p className="text-xs text-cyan-300 mt-1 line-clamp-2">{clip.selectedHook.text}</p>
                        )}
                      </div>

                      <div className="space-y-2 pt-2 border-t border-slate-800">
                        <div className="flex items-center justify-between gap-2">
                          <select
                            aria-label={`Safe zone overlay for Short ${clip.clipIndex ?? idx + 1}`}
                            value={cardSafeZones[idx] || 'none'}
                            onChange={(e) =>
                              setCardSafeZones((prev) => ({
                                ...prev,
                                [idx]: e.target.value as PlatformId | 'none',
                              }))
                            }
                            className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-[11px] text-slate-300"
                          >
                            <option value="none">Safe Zones: Off</option>
                            <option value="youtube-shorts">YouTube Shorts</option>
                            <option value="tiktok">TikTok</option>
                            <option value="instagram-reels">Instagram Reels</option>
                            <option value="x">X / Twitter</option>
                          </select>

                          <button
                            type="button"
                            onClick={() => setEditingResultIdx(idx)}
                            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-cyan-300 transition-colors"
                          >
                            <Sliders className="h-3.5 w-3.5" />
                            Edit / Move Captions
                          </button>
                        </div>

                        {mp4DownloadUrl && (
                          <a
                            href={mp4DownloadUrl}
                            download={clip.detailedFilename || clip.cleanFilename || `clip-${idx + 1}.mp4`}
                            className="flex items-center justify-center gap-1.5 w-full py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-purple-600 hover:from-cyan-400 hover:to-purple-500 text-white text-xs font-bold transition-all"
                          >
                            <Download className="h-4 w-4" />
                            <span>Download MP4 ({clip.aspectRatio || targetAspectRatio})</span>
                          </a>
                        )}

                        <div className="flex gap-2">
                          {srtUrl && (
                            <a
                              href={srtUrl}
                              download={`clip-${clip.clipIndex ?? idx + 1}.srt`}
                              className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-semibold"
                            >
                              <FileText className="h-3 w-3" />
                              .SRT
                            </a>
                          )}
                          {vttUrl && (
                            <a
                              href={vttUrl}
                              download={`clip-${clip.clipIndex ?? idx + 1}.vtt`}
                              className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-semibold"
                            >
                              <FileText className="h-3 w-3" />
                              .VTT
                            </a>
                          )}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}

              {completedClips.length === 0 && (
                <div className="col-span-full flex flex-col items-center justify-center py-16 text-slate-500">
                  <Laptop className="h-10 w-10 mb-3 opacity-30" />
                  <p className="text-sm">No clips were rendered in the browser.</p>
                  <button type="button" onClick={resetStudio} className="mt-4 text-xs text-cyan-400 hover:text-cyan-300">
                    Try again
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Find Moments Modal */}
      {isFindMomentsOpen && (
        <FindMomentsModal
          isOpen={isFindMomentsOpen}
          onClose={() => setIsFindMomentsOpen(false)}
          videoDuration={videoDuration}
          subtitles={previewSubtitles}
          audioPeakTimes={[]}
          onSelectMoment={handleMomentFound}
        />
      )}

      {/* Clip Editor Modal (draggable caption coordinates + style + trim -> re-renders in the browser) */}
      {editingResultIdx !== null && completedClips[editingResultIdx] && (
        <ClipEditorModal
          clip={completedClips[editingResultIdx]}
          sourceVideoSrc={activePreviewVideo}
          maxSourceDuration={videoDuration}
          onClose={() => setEditingResultIdx(null)}
          onBrowserRerender={handleBrowserRerender}
          onSave={(updatedClip) => {
            setCompletedClips((prev) =>
              prev.map((c, i) => (i === editingResultIdx ? updatedClip : c))
            );
            setEditingResultIdx(null);
          }}
        />
      )}
    </div>
  );
}
