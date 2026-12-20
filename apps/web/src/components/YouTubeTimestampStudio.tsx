'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Youtube,
  Plus,
  Trash2,
  ExternalLink,
  Download,
  Copy,
  Check,
  Upload,
  Info,
  Film,
  Sparkles,
  Bookmark,
  Pencil,
  Save,
  X,
  Database,
  Loader2,
  Play,
  AlertTriangle,
  Link2,
  FileText,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { clientProjectStore, SavedYouTubeEdlRecord } from '@/lib/indexedDBStore';
import {
  normalizeYouTubeProxyUrl,
  resolveYouTubeStream,
  YouTubeExtractionError,
  YOUTUBE_PROXY_REQUIRED_MESSAGE,
  type ResolvedYouTubeStream,
} from '@/lib/youtubeProxyClient';
import {
  clearRemoteMediaCache,
  renderClip,
  terminateFfmpegWorker,
  type AspectRatio,
  type BrowserResolution,
} from '@/lib/ffmpegClient';
import { isAbortError } from '@/lib/corsProxy';

export interface YouTubeTimestampClip {
  id: string;
  index: number;
  title: string;
  startTime: number; // in seconds
  endTime: number; // in seconds
  duration: number; // in seconds
  notes?: string;
}

interface YouTubeTimestampStudioProps {
  videoId: string;
  initialTitle?: string;
  author?: string;
  url: string;
  onUploadOriginal: (savedClips?: YouTubeTimestampClip[]) => void;
  onChangeUrl: () => void;
  onEdlChange?: (clips: YouTubeTimestampClip[]) => void;
}

interface RenderedClipResult {
  url: string;
  filename: string;
  sizeBytes: number;
}

const CORS_PROXY_STORAGE_KEY = 'pulsecut:corsProxy';
const ASPECT_RATIOS: AspectRatio[] = ['9:16', '1:1', '4:5', '16:9'];
const RESOLUTIONS: BrowserResolution[] = ['720p', '1080p'];

function formatTime(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function parseTime(input: string): number | null {
  const clean = input.trim();
  if (/^\d+(\.\d+)?$/.test(clean)) {
    return parseFloat(clean);
  }
  const parts = clean.split(':');
  if (parts.length === 2) {
    const mins = parseInt(parts[0], 10);
    const secs = parseFloat(parts[1]);
    if (!isNaN(mins) && !isNaN(secs)) {
      return mins * 60 + secs;
    }
  } else if (parts.length === 3) {
    const hours = parseInt(parts[0], 10);
    const mins = parseInt(parts[1], 10);
    const secs = parseFloat(parts[2]);
    if (!isNaN(hours) && !isNaN(mins) && !isNaN(secs)) {
      return hours * 3600 + mins * 60 + secs;
    }
  }
  return null;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function sanitizeFilenamePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'clip';
}

function defaultStarterClips(videoId: string): YouTubeTimestampClip[] {
  return [
    {
      id: `clip-${videoId}-1`,
      index: 1,
      title: 'Opening Hook & Teaser',
      startTime: 0,
      endTime: 30,
      duration: 30,
      notes: 'Key introductory statement',
    },
    {
      id: `clip-${videoId}-2`,
      index: 2,
      title: 'Core Highlight Moment',
      startTime: 45,
      endTime: 105,
      duration: 60,
      notes: 'Peak highlight range',
    },
  ];
}

export function YouTubeTimestampStudio({
  videoId,
  initialTitle,
  author,
  url,
  onUploadOriginal,
  onChangeUrl,
  onEdlChange,
}: YouTubeTimestampStudioProps) {
  const [clips, setClips] = useState<YouTubeTimestampClip[]>([]);
  const [edlLoaded, setEdlLoaded] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [markerError, setMarkerError] = useState<string | null>(null);

  const [startInput, setStartInput] = useState('00:00');
  const [endInput, setEndInput] = useState('00:30');
  const [titleInput, setTitleInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [copiedFormat, setCopiedFormat] = useState<string | null>(null);

  // Inline edit state per clip
  const [editingClipId, setEditingClipId] = useState<string | null>(null);
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editNotes, setEditNotes] = useState('');

  // Stream resolution / CORS proxy state
  const [corsProxy, setCorsProxy] = useState('');
  const [streamInfo, setStreamInfo] = useState<ResolvedYouTubeStream | null>(null);
  const [isLoadingStream, setIsLoadingStream] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [streamStatus, setStreamStatus] = useState<string>('');
  const [importedMeta, setImportedMeta] = useState<{ title?: string; author?: string }>({});

  // Local file fallback + in-browser render state
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16');
  const [resolution, setResolution] = useState<BrowserResolution>('720p');
  const [processingClipId, setProcessingClipId] = useState<string | null>(null);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderStage, setRenderStage] = useState('');
  const [renderError, setRenderError] = useState<string | null>(null);
  const [renderedClips, setRenderedClips] = useState<Record<string, RenderedClipResult>>({});

  const localFileInputRef = useRef<HTMLInputElement>(null);
  const importEdlInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const resolutionControllerRef = useRef<AbortController | null>(null);
  const renderedBlobsRef = useRef<Map<string, Blob>>(new Map());
  const renderedUrlsRef = useRef<Map<string, string>>(new Map());

  const resolvedTitle = streamInfo?.title || importedMeta.title || initialTitle;
  const resolvedAuthor = streamInfo?.author || importedMeta.author || author;

  // Hydrate optional CORS proxy from localStorage.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CORS_PROXY_STORAGE_KEY);
      if (saved) setCorsProxy(saved);
    } catch {
      // localStorage unavailable (private mode) — proxy stays session-only.
    }
  }, []);

  // Persist CORS proxy for convenience.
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

  // Revoke any blob URLs on unmount.
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      resolutionControllerRef.current?.abort();
      renderedUrlsRef.current.forEach((blobUrl) => URL.revokeObjectURL(blobUrl));
      renderedUrlsRef.current.clear();
      renderedBlobsRef.current.clear();
      clearRemoteMediaCache();
    };
  }, []);

  // Load persisted EDL from IndexedDB using pulsecut:<videoId>:edl (with legacy migration)
  useEffect(() => {
    let active = true;
    setEdlLoaded(false);
    setEditingClipId(null);

    clientProjectStore.getYouTubeEdl(videoId).then((saved) => {
      if (!active) return;
      if (saved && Array.isArray(saved.clips)) {
        const ordered = saved.clips.map((c, idx) => ({ ...c, index: idx + 1 }));
        setClips(ordered);
        setLastSavedAt(saved.updatedAt);
        setImportedMeta({ title: saved.title, author: saved.author });
        onEdlChange?.(ordered);
      } else {
        const starter = defaultStarterClips(videoId);
        setClips(starter);
        clientProjectStore.saveYouTubeEdl({
          videoId,
          videoUrl: url,
          title: initialTitle,
          author,
          updatedAt: new Date().toISOString(),
          clips: starter,
        });
        setLastSavedAt(new Date().toISOString());
        onEdlChange?.(starter);
      }
      setEdlLoaded(true);
    });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  const persistClips = (nextClips: YouTubeTimestampClip[]) => {
    const ordered = nextClips.map((c, i) => ({ ...c, index: i + 1 }));
    setClips(ordered);
    const nowIso = new Date().toISOString();
    setLastSavedAt(nowIso);
    onEdlChange?.(ordered);
    clientProjectStore.saveYouTubeEdl({
      videoId,
      videoUrl: streamInfo?.videoUrl ? `https://www.youtube.com/watch?v=${videoId}` : url,
      title: resolvedTitle,
      author: resolvedAuthor,
      updatedAt: nowIso,
      clips: ordered,
    });
  };

  const handleAddClip = (e: React.FormEvent) => {
    e.preventDefault();
    setMarkerError(null);
    const startSec = parseTime(startInput);
    const endSec = parseTime(endInput);

    if (startSec === null || endSec === null || startSec < 0 || endSec <= startSec) {
      setMarkerError('Please enter valid Start and End times (MM:SS or seconds) where End > Start.');
      return;
    }

    const duration = Math.round((endSec - startSec) * 100) / 100;
    const newClip: YouTubeTimestampClip = {
      id: `clip-${Date.now()}`,
      index: clips.length + 1,
      title: titleInput.trim() || `Highlight Moment #${clips.length + 1}`,
      startTime: startSec,
      endTime: endSec,
      duration,
      notes: notesInput.trim() || undefined,
    };

    persistClips([...clips, newClip]);
    setTitleInput('');
    setNotesInput('');
  };

  const handleStartEdit = (clip: YouTubeTimestampClip) => {
    setMarkerError(null);
    setEditingClipId(clip.id);
    setEditStart(formatTime(clip.startTime));
    setEditEnd(formatTime(clip.endTime));
    setEditTitle(clip.title);
    setEditNotes(clip.notes || '');
  };

  const handleSaveEdit = (id: string) => {
    setMarkerError(null);
    const startSec = parseTime(editStart);
    const endSec = parseTime(editEnd);
    if (startSec === null || endSec === null || startSec < 0 || endSec <= startSec) {
      setMarkerError('Invalid edit times: Start must be >= 0 and strictly less than End.');
      return;
    }
    const duration = Math.round((endSec - startSec) * 100) / 100;
    const updated = clips.map((c) =>
      c.id === id
        ? {
            ...c,
            title: editTitle.trim() || c.title,
            startTime: startSec,
            endTime: endSec,
            duration,
            notes: editNotes.trim() || undefined,
          }
        : c
    );
    persistClips(updated);
    setEditingClipId(null);
  };

  const handleDeleteClip = (id: string) => {
    persistClips(clips.filter((c) => c.id !== id));
    if (editingClipId === id) setEditingClipId(null);
    renderedBlobsRef.current.delete(id);
    const prevUrl = renderedUrlsRef.current.get(id);
    if (prevUrl) {
      URL.revokeObjectURL(prevUrl);
      renderedUrlsRef.current.delete(id);
    }
    setRenderedClips((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const getChaptersText = (): string => {
    return clips
      .map((c) => `${formatTime(c.startTime)} - ${c.title}`)
      .join('\n');
  };

  const copyToClipboard = async (text: string, formatName: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFormat(formatName);
      setTimeout(() => setCopiedFormat(null), 2500);
    } catch {
      // Fallback
    }
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);
  };

  const downloadJson = async () => {
    const exported = await clientProjectStore.exportYouTubeEdl(videoId);
    const fallbackRecord: SavedYouTubeEdlRecord = {
      videoId,
      videoUrl: url,
      title: resolvedTitle,
      author: resolvedAuthor,
      updatedAt: new Date().toISOString(),
      clips,
    };
    const text =
      exported ||
      JSON.stringify(
        {
          format: 'pulsecut-edl',
          version: 1,
          exportedAt: new Date().toISOString(),
          record: fallbackRecord,
        },
        null,
        2
      );
    const blob = new Blob([text], { type: 'application/json' });
    downloadBlob(blob, `pulsecut_${videoId}_edl.json`);
  };

  const handleImportEdlFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setMarkerError(null);
    setRenderError(null);
    try {
      const text = await file.text();
      const record = await clientProjectStore.importYouTubeEdl(text, videoId);
      const ordered = record.clips.map((c, idx) => ({ ...c, index: idx + 1 }));
      // Keep the current video's storage key authoritative for this session.
      if (record.videoId !== videoId) {
        await clientProjectStore.saveYouTubeEdl({
          ...record,
          videoId,
          videoUrl: url,
          clips: ordered,
        });
        setMarkerError(
          `Imported ${ordered.length} clip(s) from video ID ${record.videoId}; timestamps are now stored for ${videoId}.`
        );
      }
      setClips(ordered);
      setImportedMeta({ title: record.title, author: record.author });
      setLastSavedAt(record.updatedAt);
      onEdlChange?.(ordered);
    } catch (error) {
      setMarkerError(error instanceof Error ? error.message : 'Failed to import EDL JSON.');
    }
  };

  const downloadCsv = () => {
    const headers = 'Index,Title,StartTimeSeconds,EndTimeSeconds,DurationSeconds,FormattedRange,Notes,YouTubeLink\n';
    const rows = clips
      .map(
        (c) =>
          `${c.index},"${c.title.replace(/"/g, '""')}",${c.startTime},${c.endTime},${c.duration},"${formatTime(c.startTime)} - ${formatTime(c.endTime)}","${(c.notes || '').replace(/"/g, '""')}","https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(c.startTime)}s"`
      )
      .join('\n');

    const blob = new Blob([headers + rows], { type: 'text/csv' });
    downloadBlob(blob, `pulsecut_${videoId}_timestamps.csv`);
  };

  const describeStreamReady = (info: ResolvedYouTubeStream): string => {
    return `Stream ready${info.qualityLabel ? ` • ${info.qualityLabel}` : ''} • via ${info.source} through CORS proxy${info.hasAudio ? '' : ' • video-only'}`;
  };

  const handleLoadStream = async () => {
    setStreamError(null);
    const proxy = corsProxy.trim();
    if (!proxy) {
      setStreamError(YOUTUBE_PROXY_REQUIRED_MESSAGE);
      setStreamStatus('');
      return;
    }

    let normalizedProxy: string;
    try {
      normalizedProxy = normalizeYouTubeProxyUrl(proxy);
    } catch (error) {
      setStreamError(error instanceof Error ? error.message : YOUTUBE_PROXY_REQUIRED_MESSAGE);
      setStreamStatus('');
      return;
    }

    resolutionControllerRef.current?.abort();
    const controller = new AbortController();
    resolutionControllerRef.current = controller;
    setIsLoadingStream(true);
    setStreamStatus('Loading yt-dlp-wasm in your browser...');

    try {
      const info = await resolveYouTubeStream(
        url || `https://www.youtube.com/watch?v=${videoId}`,
        normalizedProxy,
        {
          signal: controller.signal,
          onStage: (stage) => {
            if (!controller.signal.aborted) setStreamStatus(stage);
          },
        }
      );
      if (controller.signal.aborted) return;
      setStreamInfo(info);
      setStreamStatus(describeStreamReady(info));
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        setStreamStatus('Stream lookup cancelled.');
        return;
      }
      const message =
        error instanceof YouTubeExtractionError
          ? error.message
          : error instanceof Error
            ? error.message
            : 'Failed to resolve YouTube stream.';
      setStreamError(message);
      setStreamStatus('');
    } finally {
      if (resolutionControllerRef.current === controller) {
        resolutionControllerRef.current = null;
        setIsLoadingStream(false);
      }
    }
  };

  const handleLocalFileSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    resolutionControllerRef.current?.abort();
    clearRemoteMediaCache();
    setLocalFile(file);
    setRenderError(null);
    setStreamError(null);
  };

  const abortActiveRender = () => {
    const resolutionController = resolutionControllerRef.current;
    resolutionControllerRef.current = null;
    resolutionController?.abort();
    if (resolutionController) setIsLoadingStream(false);
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    terminateFfmpegWorker();
  };

  const processClipsInBrowser = async (targetClips: YouTubeTimestampClip[]) => {
    if (targetClips.length === 0) return;
    setRenderError(null);

    const proxy = corsProxy.trim();
    if (!localFile && !proxy) {
      setStreamError(YOUTUBE_PROXY_REQUIRED_MESSAGE);
      setRenderError(YOUTUBE_PROXY_REQUIRED_MESSAGE);
      return;
    }

    let normalizedProxy: string | undefined;
    if (!localFile) {
      try {
        normalizedProxy = normalizeYouTubeProxyUrl(proxy);
      } catch (error) {
        const message = error instanceof Error ? error.message : YOUTUBE_PROXY_REQUIRED_MESSAGE;
        setStreamError(message);
        setRenderError(message);
        return;
      }
    }

    abortActiveRender();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const jobKey = targetClips.length === 1 ? targetClips[0].id : '__all__';
    setProcessingClipId(jobKey);
    setRenderProgress(0);
    setRenderStage(
      localFile ? 'Preparing browser FFmpeg...' : 'Resolving YouTube stream through your CORS proxy...'
    );
    let startedStreamLookup = false;

    try {
      let activeStream = streamInfo;
      if (!localFile && !activeStream) {
        startedStreamLookup = true;
        setIsLoadingStream(true);
        setStreamError(null);
        activeStream = await resolveYouTubeStream(
          url || `https://www.youtube.com/watch?v=${videoId}`,
          normalizedProxy as string,
          {
            signal: controller.signal,
            onStage: (stage) => {
              if (!controller.signal.aborted) setRenderStage(stage);
            },
          }
        );
        if (controller.signal.aborted) throw new DOMException('Render cancelled.', 'AbortError');
        setStreamInfo(activeStream);
        setStreamStatus(describeStreamReady(activeStream));
      }

      const source = localFile || activeStream?.videoUrl;
      if (!source) {
        setRenderError(
          'No source media available. Click "Load YouTube Stream" with your CORS proxy or choose a local video file.'
        );
        return;
      }

      for (let i = 0; i < targetClips.length; i += 1) {
        const clip = targetClips[i];
        if (controller.signal.aborted) throw new DOMException('Render cancelled.', 'AbortError');

        const blob = await renderClip({
          source,
          audioSource: localFile ? undefined : activeStream?.audioUrl,
          start: clip.startTime,
          end: clip.endTime,
          aspectRatio,
          resolution,
          reframe: 'crop',
          fps: 30,
          corsProxy: localFile ? undefined : normalizedProxy,
          signal: controller.signal,
          onProgress: (clipProgress, stage) => {
            const overall = ((i + Math.max(0, Math.min(1, clipProgress))) / targetClips.length) * 100;
            setRenderProgress(Math.round(overall));
            if (stage) setRenderStage(stage);
          },
        });

        const previousUrl = renderedUrlsRef.current.get(clip.id);
        if (previousUrl) URL.revokeObjectURL(previousUrl);
        const blobUrl = URL.createObjectURL(blob);
        renderedUrlsRef.current.set(clip.id, blobUrl);
        renderedBlobsRef.current.set(clip.id, blob);

        const filename = `youtube-${videoId}-${sanitizeFilenamePart(clip.title)}-${Math.round(clip.duration)}s-${aspectRatio.replace(':', 'x')}-${resolution}.mp4`;
        setRenderedClips((prev) => ({
          ...prev,
          [clip.id]: { url: blobUrl, filename, sizeBytes: blob.size },
        }));
      }
      setRenderStage('All clips rendered in your browser. Ready to download.');
      setRenderProgress(100);
    } catch (error) {
      if (isAbortError(error)) {
        setRenderStage('Browser render cancelled.');
      } else {
        const message =
          error instanceof Error
            ? error.message
            : 'Failed to render clip in the browser. Try a local video file upload instead.';
        setRenderError(message);
        if (startedStreamLookup) setStreamError(message);
      }
    } finally {
      if (startedStreamLookup) setIsLoadingStream(false);
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setProcessingClipId(null);
    }
  };

  const handleDownloadAllRendered = () => {
    clips.forEach((clip) => {
      const blob = renderedBlobsRef.current.get(clip.id);
      const result = renderedClips[clip.id];
      if (blob && result) {
        downloadBlob(blob, result.filename);
      }
    });
  };

  const isBusy = Boolean(processingClipId);
  const hasRequiredProxy = Boolean(corsProxy.trim());
  const canProcessAll = clips.length > 0 && !isBusy && !isLoadingStream && (Boolean(localFile) || hasRequiredProxy);

  return (
    <div className="space-y-8 animate-fadeIn">
      {/* Header & Browser Processing */}
      <div className="rounded-2xl border border-red-500/20 bg-gradient-to-r from-red-950/30 via-slate-900/80 to-slate-900 p-6 backdrop-blur-md space-y-4">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-red-600/20 border border-red-500/30 flex items-center justify-center text-red-400 shrink-0">
              <Youtube className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-white">YouTube Timestamp Studio</h2>
                <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  100% In-Browser
                </span>
              </div>
              <p className="text-xs text-slate-300">
                {resolvedTitle || `Video ID: ${videoId}`} {resolvedAuthor && `• by ${resolvedAuthor}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => processClipsInBrowser(clips)}
              disabled={!canProcessAll}
              title={
                localFile || hasRequiredProxy
                  ? undefined
                  : YOUTUBE_PROXY_REQUIRED_MESSAGE
              }
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 disabled:opacity-50 text-white text-xs font-bold transition-all shadow-lg shadow-cyan-500/20 flex items-center gap-1.5"
            >
              <Play className="h-3.5 w-3.5" />
              <span>
                Process {clips.length > 1 ? `All ${clips.length} Clips` : 'Clip'} in Browser
              </span>
            </button>
            <button
              type="button"
              onClick={() => onUploadOriginal(clips)}
              disabled={isBusy}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-semibold border border-slate-700 transition-all flex items-center gap-1.5"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Open Full Studio (EDL)</span>
            </button>
            <button
              onClick={onChangeUrl}
              disabled={isBusy}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-300 text-xs font-semibold border border-slate-700 transition-all"
            >
              Change URL
            </button>
          </div>
        </div>

        {/* Policy & privacy disclaimer */}
        <div className="flex items-start gap-2.5 rounded-xl bg-slate-950/60 border border-slate-800 p-3 text-xs text-slate-300">
          <Info className="h-4 w-4 text-cyan-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Zero-Backend Browser Mode:</strong> Timestamp markers (EDL) are stored locally in IndexedDB under{' '}
            <code className="font-mono text-[11px] text-cyan-300">pulsecut:{videoId}:edl</code> and clips are rendered
            with FFmpeg.wasm on your device — nothing is uploaded to a server. YouTube blocks direct browser reads, so
            the free Cloudflare Worker CORS proxy below is required for YouTube extraction; the local video file
            fallback always works without a proxy. Only process content you own or are authorized to edit.
          </p>
        </div>
      </div>

      {/* Stream Resolution + In-Browser Render Panel */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-cyan-400" />
            <span>Load Stream &amp; Render in Browser</span>
          </h3>
          {streamStatus && (
            <span className="text-[11px] font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-full px-2.5 py-1">
              {streamStatus}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Stream + proxy */}
          <div className="lg:col-span-7 space-y-3">
            <div>
              <label htmlFor="yt-cors-proxy" className="block text-[11px] font-semibold text-slate-400 mb-1">
                CORS Proxy URL <span className="text-rose-300">(required for YouTube, saved locally in your browser)</span>
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="yt-cors-proxy"
                  type="url"
                  required
                  aria-required="true"
                  aria-describedby="yt-cors-proxy-help"
                  value={corsProxy}
                  onChange={(e) => setCorsProxy(e.target.value)}
                  placeholder="https://your-worker.workers.dev"
                  className="flex-1 min-w-0 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleLoadStream}
                  disabled={isLoadingStream || isBusy || !hasRequiredProxy}
                  title={!hasRequiredProxy ? YOUTUBE_PROXY_REQUIRED_MESSAGE : undefined}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 px-4 py-2 text-xs font-bold text-slate-950 transition-all shrink-0"
                >
                  {isLoadingStream ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                  <span>{isLoadingStream ? 'Resolving...' : 'Load YouTube Stream'}</span>
                </button>
              </div>
              <div id="yt-cors-proxy-help" className="text-[11px] text-slate-400 mt-1.5 leading-relaxed space-y-1">
                <p className="text-amber-200">
                  YouTube blocks direct browser reads. A free Cloudflare Worker proxy is required—see README for the 10-line deployment.
                </p>
                <p>
                  Deploy <code className="font-mono">workers/cors-proxy</code>, paste the resulting{' '}
                  <code className="font-mono">https://*.workers.dev</code> URL here, then load the stream or process clips
                  directly. Downloads use yt-dlp-wasm (with ytdl-browser fallback) entirely in your browser. The local
                  video file fallback below always works without a proxy.
                </p>
              </div>
            </div>

            {streamError && (
              <div
                role="alert"
                className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200 flex items-start gap-2 leading-relaxed"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{streamError}</span>
              </div>
            )}

            {streamInfo && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3 text-[11px] text-emerald-200 space-y-1">
                <p className="font-bold">
                  Stream loaded{streamInfo.qualityLabel ? ` (${streamInfo.qualityLabel})` : ''}
                  {streamInfo.duration ? ` • ${Math.round(streamInfo.duration)}s` : ''}
                </p>
                <p className="text-emerald-300/80 break-all">
                  Source: {streamInfo.source} via CORS proxy
                  {streamInfo.audioUrl ? ' • separate audio track attached' : streamInfo.hasAudio ? ' • muxed audio' : ' • video only'}
                </p>
              </div>
            )}

            {/* Local file fallback */}
            <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-[11px] text-slate-300">
                <span className="font-bold text-slate-200">Local file fallback (always works):</span>{' '}
                {localFile ? (
                  <span className="font-mono text-cyan-300">
                    {localFile.name} ({formatBytes(localFile.size)})
                  </span>
                ) : (
                  <span>choose your own downloaded MP4/WebM/MOV — no proxy needed.</span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={localFileInputRef}
                  type="file"
                  accept="video/*"
                  className="sr-only"
                  onChange={handleLocalFileSelected}
                  aria-label="Choose local video file fallback"
                />
                <button
                  type="button"
                  onClick={() => localFileInputRef.current?.click()}
                  disabled={isBusy}
                  className="flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 disabled:opacity-50 px-3 py-1.5 text-[11px] font-bold text-cyan-300"
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  <span>{localFile ? 'Replace File' : 'Choose Local Video'}</span>
                </button>
                {localFile && (
                  <button
                    type="button"
                    onClick={() => setLocalFile(null)}
                    disabled={isBusy}
                    className="rounded-lg border border-slate-700 px-2 py-1.5 text-[11px] text-slate-300 hover:text-white disabled:opacity-50"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Output settings + render status */}
          <div className="lg:col-span-5 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="block text-[11px] font-semibold text-slate-400 mb-1">Aspect Ratio</span>
                <div className="grid grid-cols-4 gap-1">
                  {ASPECT_RATIOS.map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => setAspectRatio(ratio)}
                      disabled={isBusy}
                      className={`rounded-lg py-1.5 text-[11px] font-bold border disabled:opacity-50 ${
                        aspectRatio === ratio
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
                <span className="block text-[11px] font-semibold text-slate-400 mb-1">Resolution</span>
                <div className="grid grid-cols-2 gap-1">
                  {RESOLUTIONS.map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => setResolution(tier)}
                      disabled={isBusy}
                      className={`rounded-lg py-1.5 text-[11px] font-bold border disabled:opacity-50 ${
                        resolution === tier
                          ? 'bg-cyan-500/20 border-cyan-500 text-cyan-300'
                          : 'bg-slate-950 border-slate-800 text-slate-400'
                      }`}
                    >
                      {tier.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {isBusy && (
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-3 space-y-2" role="status" aria-live="polite">
                <div className="flex items-center justify-between text-[11px] text-cyan-200">
                  <span className="font-semibold flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {renderStage || 'Rendering in your browser...'}
                  </span>
                  <span className="font-mono font-bold">{renderProgress}%</span>
                </div>
                <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-500 to-purple-500 transition-all duration-300"
                    style={{ width: `${Math.max(3, renderProgress)}%` }}
                  />
                </div>
                <button
                  type="button"
                  onClick={abortActiveRender}
                  className="flex items-center gap-1 text-[11px] font-bold text-rose-300 hover:text-rose-200"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Cancel Browser Render
                </button>
              </div>
            )}

            {renderError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-[11px] text-rose-200 flex items-start gap-2 leading-relaxed"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{renderError}</span>
              </div>
            )}

            {!isBusy && (streamInfo || localFile) && (
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Ready. Use <strong>Process Clip in Browser</strong> on any saved timestamp below, or{' '}
                <strong>Process All Clips in Browser</strong> above. Rendering happens entirely on this device via
                FFmpeg.wasm (first run downloads ~30 MB core from a CDN).
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Main Grid: Player + Timestamp Marker */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Official YouTube Embedded Player */}
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden shadow-2xl">
            <div className="aspect-video w-full bg-black">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${videoId}?rel=0&enablejsapi=1`}
                title="YouTube video player"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className="w-full h-full border-0"
              />
            </div>
            <div className="p-4 flex items-center justify-between text-xs text-slate-400 border-t border-slate-800">
              <span className="flex items-center gap-1.5">
                <Youtube className="h-4 w-4 text-red-400" />
                Official YouTube Embed Player
              </span>
              <a
                href={`https://www.youtube.com/watch?v=${videoId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-cyan-400 flex items-center gap-1"
              >
                Open in YouTube <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </div>

        {/* Right: Clip Marker Tool */}
        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Bookmark className="h-4 w-4 text-cyan-400" />
              <span>Mark Highlight Timestamp</span>
            </h3>

            <form onSubmit={handleAddClip} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-semibold text-slate-400 block mb-1">
                    Start (MM:SS or Sec)
                  </label>
                  <input
                    type="text"
                    value={startInput}
                    onChange={(e) => setStartInput(e.target.value)}
                    placeholder="00:00"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm font-mono text-white focus:outline-none focus:border-cyan-500"
                    required
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-400 block mb-1">
                    End (MM:SS or Sec)
                  </label>
                  <input
                    type="text"
                    value={endInput}
                    onChange={(e) => setEndInput(e.target.value)}
                    placeholder="00:30"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm font-mono text-white focus:outline-none focus:border-cyan-500"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-400 block mb-1">
                  Clip Title / Hook Idea
                </label>
                <input
                  type="text"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  placeholder="e.g. Insane Chase Sequence"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-slate-400 block mb-1">
                  Editing Notes (Optional)
                </label>
                <input
                  type="text"
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  placeholder="e.g. 9:16 vertical, bold captions"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition-all shadow-lg shadow-cyan-500/20 flex items-center justify-center gap-1.5"
              >
                <Plus className="h-4 w-4" />
                <span>Save Timestamp to EDL</span>
              </button>
              {markerError && (
                <p role="alert" className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
                  {markerError}
                </p>
              )}
            </form>
          </div>

          {/* Quick Creator Guidance */}
          <div className="rounded-2xl border border-indigo-500/20 bg-indigo-950/20 p-4 space-y-2 text-xs">
            <span className="font-bold text-indigo-300 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
              Browser-Only Workflow
            </span>
            <p className="text-slate-300 text-[11px] leading-relaxed">
              Mark timestamps with the embedded player, load the stream (or pick a local file), and render exact
              ranges to {aspectRatio} MP4 right in this tab. No uploads, no worker servers, no API keys.
            </p>
          </div>
        </div>
      </div>

      {/* Saved Timestamp Clips (EDL) */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Film className="h-4 w-4 text-cyan-400" />
                <span>Saved Timestamp Clips ({clips.length})</span>
              </h3>
              {edlLoaded && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <Database className="h-3 w-3" />
                  Saved locally (IndexedDB)
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              Exportable Edit Decision List (EDL) persisted per video ID at <code className="font-mono text-[11px]">pulsecut:{videoId}:edl</code> — survives page reloads. Import/export JSON to back up or move between devices.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => copyToClipboard(getChaptersText(), 'chapters')}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 flex items-center gap-1.5 transition-all"
            >
              {copiedFormat === 'chapters' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedFormat === 'chapters' ? 'Chapters Copied!' : 'Copy Chapters'}</span>
            </button>
            <button
              onClick={downloadJson}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 flex items-center gap-1.5 transition-all"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export JSON</span>
            </button>
            <input
              ref={importEdlInputRef}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={handleImportEdlFile}
              aria-label="Import EDL JSON file"
            />
            <button
              onClick={() => importEdlInputRef.current?.click()}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 flex items-center gap-1.5 transition-all"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import JSON</span>
            </button>
            <button
              onClick={downloadCsv}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 flex items-center gap-1.5 transition-all"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
            {Object.keys(renderedClips).length > 0 && (
              <button
                onClick={handleDownloadAllRendered}
                className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 transition-all"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download Rendered ({Object.keys(renderedClips).length})</span>
              </button>
            )}
          </div>
        </div>

        {clips.length === 0 ? (
          <div className="text-center py-8 text-slate-500 text-xs">
            No timestamp clips saved yet. Use the marker above to save interesting moments.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {clips.map((clip) => {
              const rendered = renderedClips[clip.id];
              const isThisRendering =
                processingClipId === clip.id || processingClipId === '__all__';
              return (
                <div
                  key={clip.id}
                  className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2 hover:border-slate-700 transition-all"
                >
                  {editingClipId === clip.id ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-cyan-400">Edit Clip #{clip.index}</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(clip.id)}
                            aria-label={`Save clip ${clip.index}`}
                            className="px-2 py-1 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-semibold flex items-center gap-1"
                          >
                            <Save className="h-3 w-3" /> Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingClipId(null)}
                            aria-label="Cancel edit"
                            className="px-2 py-1 rounded bg-slate-800 text-slate-300 text-[11px] flex items-center gap-1"
                          >
                            <X className="h-3 w-3" /> Cancel
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          aria-label={`Edit start time for clip ${clip.index}`}
                          value={editStart}
                          onChange={(e) => setEditStart(e.target.value)}
                          placeholder="00:00"
                          className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-white"
                        />
                        <input
                          type="text"
                          aria-label={`Edit end time for clip ${clip.index}`}
                          value={editEnd}
                          onChange={(e) => setEditEnd(e.target.value)}
                          placeholder="00:30"
                          className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-white"
                        />
                      </div>
                      <input
                        type="text"
                        aria-label={`Edit title for clip ${clip.index}`}
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="Clip title"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                      <input
                        type="text"
                        aria-label={`Edit notes for clip ${clip.index}`}
                        value={editNotes}
                        onChange={(e) => setEditNotes(e.target.value)}
                        placeholder="Notes (optional)"
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="h-6 w-6 rounded-lg bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 font-bold text-xs flex items-center justify-center shrink-0">
                            #{clip.index}
                          </span>
                          <h4 className="text-sm font-bold text-white truncate max-w-[200px]">
                            {clip.title}
                          </h4>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleStartEdit(clip)}
                            disabled={isBusy}
                            className="text-slate-400 hover:text-cyan-400 disabled:opacity-40 transition-colors p-1"
                            title="Edit timestamp"
                            aria-label={`Edit timestamp ${clip.index}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteClip(clip.id)}
                            disabled={isBusy}
                            className="text-slate-500 hover:text-red-400 disabled:opacity-40 transition-colors p-1"
                            title="Delete timestamp"
                            aria-label={`Delete timestamp ${clip.index}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs text-slate-400 pt-1">
                        <span className="font-mono text-cyan-300">
                          {formatTime(clip.startTime)} → {formatTime(clip.endTime)} ({clip.duration}s)
                        </span>
                        <a
                          href={`https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(clip.startTime)}s`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:text-white flex items-center gap-1 text-[11px] text-slate-400"
                        >
                          Jump <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>

                      {clip.notes && (
                        <p className="text-[11px] text-slate-400 bg-slate-900/60 rounded-lg px-2.5 py-1.5 border border-slate-800/80">
                          {clip.notes}
                        </p>
                      )}

                      {/* Browser render actions for this clip */}
                      <div className="pt-2 border-t border-slate-800/80 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => processClipsInBrowser([clip])}
                            disabled={isBusy || isLoadingStream || (!localFile && !hasRequiredProxy)}
                            title={
                              !localFile && !hasRequiredProxy
                                ? YOUTUBE_PROXY_REQUIRED_MESSAGE
                                : !streamInfo && !localFile
                                  ? 'Click Load YouTube Stream with your CORS proxy, or choose a local file first'
                                  : undefined
                            }
                            className="flex-1 min-w-[160px] flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-indigo-600 hover:from-cyan-400 hover:to-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-[11px] font-bold px-3 py-2 transition-all"
                          >
                            {isThisRendering ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Play className="h-3.5 w-3.5" />
                            )}
                            <span>{isThisRendering ? 'Rendering in Browser...' : 'Process Clip in Browser'}</span>
                          </button>
                          {rendered && (
                            <a
                              href={rendered.url}
                              download={rendered.filename}
                              className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500/20 border border-emerald-500/40 hover:bg-emerald-500/30 text-emerald-200 text-[11px] font-bold px-3 py-2 transition-all"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>Download MP4{rendered.sizeBytes ? ` (${formatBytes(rendered.sizeBytes)})` : ''}</span>
                            </a>
                          )}
                        </div>
                        {rendered && (
                          <div className="space-y-1.5">
                            <video
                              src={rendered.url}
                              controls
                              playsInline
                              className="w-full rounded-lg border border-slate-800 bg-black max-h-56"
                            />
                            <p className="text-[10px] font-mono text-slate-500 truncate" title={rendered.filename}>
                              <FileText className="inline h-3 w-3 mr-1" />
                              {rendered.filename}
                            </p>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
