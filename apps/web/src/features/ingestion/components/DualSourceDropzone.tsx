'use client';

import React, { useState, useRef } from 'react';
import {
  Upload,
  Link2,
  ShieldCheck,
  AlertCircle,
  Loader2,
  Info,
  Youtube,
  Tv,
  Film,
  DownloadCloud,
  X,
  Sparkles,
} from 'lucide-react';
import { validateVideoUrl, UrlValidationResult } from '../services/url-validator';
import { MediaMetadata } from '../types/source.types';

interface DualSourceDropzoneProps {
  onVideoSelected: (file: File, metadata?: Partial<MediaMetadata>) => void;
  onUrlSubmitted?: (url: string) => void;
  isProcessing?: boolean;
}

export function DualSourceDropzone({
  onVideoSelected,
  onUrlSubmitted,
  isProcessing,
}: DualSourceDropzoneProps) {
  const [activeTab, setActiveTab] = useState<'upload' | 'url' | 'platforms'>('upload');
  const [isDragging, setIsDragging] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlValidation, setUrlValidation] = useState<UrlValidationResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [ownershipConfirmed, setOwnershipConfirmed] = useState(true);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      validateAndDeliverFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      validateAndDeliverFile(e.target.files[0]);
    }
  };

  const validateAndDeliverFile = (file: File) => {
    if (!ownershipConfirmed) {
      setImportError('Please confirm that you own or have permission to edit this video.');
      return;
    }
    if (!file.type.startsWith('video/') && !file.name.match(/\.(mp4|mov|webm|mkv|m4v|avi)$/i)) {
      setImportError('Please provide a valid video file (.mp4, .mov, .webm, .mkv).');
      return;
    }
    if (file.size > 500 * 1024 * 1024) {
      setImportError('File exceeds the 500 MB in-browser processing limit. Trim or compress large files first.');
      return;
    }
    setImportError(null);
    onVideoSelected(file);
  };

  const handleUrlChange = (value: string) => {
    setUrlInput(value);
    setImportError(null);
    if (!value.trim()) {
      setUrlValidation(null);
      return;
    }
    setUrlValidation(validateVideoUrl(value));
  };

  const handleImportUrl = () => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    if (!ownershipConfirmed) {
      setImportError('Please confirm that you are authorized to process this media URL.');
      return;
    }
    const validation = validateVideoUrl(trimmed);
    setUrlValidation(validation);
    if (!validation.isValid) {
      setImportError(validation.errorMessage || 'Please enter a valid HTTPS direct video URL.');
      return;
    }
    setImportError(null);
    if (onUrlSubmitted) {
      onUrlSubmitted(trimmed);
      return;
    }
    if (!validation.isDirectMedia && validation.platform !== 'unknown') {
      setActiveTab('platforms');
    }
  };

  return (
    <div className="w-full rounded-2xl border border-slate-800/80 bg-slate-900/60 backdrop-blur-xl shadow-2xl overflow-hidden transition-all duration-300">
      {/* Tab Switcher — wraps cleanly on 315px mobile screens */}
      <div className="flex flex-wrap border-b border-slate-800/80 bg-slate-950/40" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'upload'}
          onClick={() => setActiveTab('upload')}
          className={`flex items-center gap-1.5 px-3 sm:px-5 py-3 text-xs font-semibold transition-all min-h-[44px] ${
            activeTab === 'upload'
              ? 'border-b-2 border-cyan-400 text-cyan-400 bg-cyan-500/5'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Upload className="h-4 w-4 shrink-0" />
          <span>Upload Video</span>
          <span className="rounded-full bg-cyan-500/10 px-2 py-0.5 text-[10px] text-cyan-400 font-mono">
            Local
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'url'}
          onClick={() => setActiveTab('url')}
          className={`flex items-center gap-1.5 px-3 sm:px-5 py-3 text-xs font-semibold transition-all min-h-[44px] ${
            activeTab === 'url'
              ? 'border-b-2 border-purple-400 text-purple-400 bg-purple-500/5'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Link2 className="h-4 w-4 shrink-0" />
          <span>URL / YouTube</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'platforms'}
          onClick={() => setActiveTab('platforms')}
          className={`flex items-center gap-1.5 px-3 sm:px-5 py-3 text-xs font-semibold transition-all min-h-[44px] ${
            activeTab === 'platforms'
              ? 'border-b-2 border-indigo-400 text-indigo-400 bg-indigo-500/5'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Youtube className="h-4 w-4 shrink-0" />
          <span>Export Guide</span>
        </button>
      </div>

      <div className="p-4 sm:p-6 space-y-4">
        {/* Ownership Confirmation Checkbox */}
        <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={ownershipConfirmed}
            onChange={(e) => setOwnershipConfirmed(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-700 bg-slate-900 accent-cyan-400 shrink-0"
          />
          <span className="leading-snug">
            I confirm I own or have legal permission to load and clip this video for local in-browser processing.
          </span>
        </label>

        {/* TAB 1: LOCAL FILE SELECTION (PROCESSED IN-BROWSER) */}
        {activeTab === 'upload' && (
          <div
            role="button"
            tabIndex={0}
            aria-label="Select or drop a video file to process locally in your browser"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={() => !isProcessing && fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !isProcessing) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`group relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 sm:p-10 text-center cursor-pointer transition-all focus:outline-none focus:ring-2 focus:ring-cyan-400 ${
              isDragging
                ? 'border-cyan-400 bg-cyan-950/20 scale-[0.99]'
                : 'border-slate-800 hover:border-cyan-500/50 hover:bg-slate-800/30'
            }`}
          >
            <input
              id="studio-video-file-input"
              ref={fileInputRef}
              type="file"
              accept="video/*"
              className="sr-only"
              onChange={handleFileInputChange}
              aria-label="Choose video file"
            />

            <div className="mb-4 flex h-14 w-14 sm:h-16 sm:w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500/20 to-purple-500/20 text-cyan-400 group-hover:scale-105 transition-transform shadow-lg shadow-cyan-500/10">
              {isProcessing ? <Loader2 className="h-7 w-7 animate-spin" /> : <Upload className="h-7 w-7 sm:h-8 sm:w-8" />}
            </div>

            <h2 className="text-sm sm:text-base font-bold text-white mb-1">
              Drop your video here or{' '}
              <span className="text-cyan-400 underline underline-offset-4">browse files</span>
            </h2>
            <p className="text-xs text-slate-400 max-w-md">
              Supports MP4, MOV, WebM, MKV, and AVI (up to 500 MB). Files stay in this browser tab for local FFmpeg.wasm processing — nothing is uploaded to a server.
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-300">
              <span className="flex items-center gap-1.5 rounded-md bg-slate-800/80 px-2.5 py-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                Local Browser Processing
              </span>
              <span className="flex items-center gap-1.5 rounded-md bg-slate-800/80 px-2.5 py-1">
                <Sparkles className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                15s • 30s • 60s • 90s Auto-Clip
              </span>
              <span className="flex items-center gap-1.5 rounded-md bg-slate-800/80 px-2.5 py-1">
                <Film className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                9:16 • 1:1 • 4:5 • 16:9
              </span>
            </div>
          </div>
        )}

        {/* TAB 2: AUTHORIZED URL / YOUTUBE PREVIEW IMPORT */}
        {activeTab === 'url' && (
          <div className="space-y-4">
            <div>
              <label
                htmlFor="dropzone-url-input"
                className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-2"
              >
                Direct Video URL (MP4/WebM) or YouTube Link (Preview &amp; Timestamps)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    id="dropzone-url-input"
                    type="url"
                    value={urlInput}
                    onChange={(e) => handleUrlChange(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleImportUrl()}
                    placeholder="https://mycdn.example.com/video.mp4"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950/70 px-4 py-3 pr-9 text-sm text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400 transition-colors"
                  />
                  {urlInput && (
                    <button
                      type="button"
                      aria-label="Clear URL input"
                      onClick={() => handleUrlChange('')}
                      className="absolute right-3 top-3.5 text-slate-400 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleImportUrl}
                  disabled={!urlInput.trim() || isProcessing}
                  className="flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-purple-600 hover:from-cyan-400 hover:to-purple-500 disabled:opacity-40 disabled:cursor-not-allowed px-5 py-3 text-xs font-bold text-white shadow-lg shadow-cyan-500/20 transition-all min-h-[44px] shrink-0"
                >
                  <DownloadCloud className="h-4 w-4" />
                  <span>
                    {urlValidation?.platform === 'youtube' ? 'Open Timestamp Preview' : 'Load Video URL'}
                  </span>
                </button>
              </div>
              <p className="text-[11px] text-slate-400 mt-1.5">
                YouTube links open the official embed preview and timestamp EDL studio. Best-effort in-browser stream rendering may need a CORS proxy; for the most reliable result, upload your own downloaded MP4 or paste a direct HTTPS video file URL and clip locally in your browser.
              </p>
            </div>

            {urlValidation && !urlValidation.isDirectMedia && urlValidation.platform !== 'unknown' && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-2">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <p className="font-semibold text-amber-200">
                      {urlValidation.platform.toUpperCase()} Link Detected (Terms-Compliant Mode)
                    </p>
                    <p className="text-slate-300 mt-1">
                      YouTube and platform watch links open the official embed preview. Click{' '}
                      <strong>Open Timestamp Preview</strong> to mark clips, save timestamp markers, and attempt best-effort in-browser stream rendering (may require a CORS proxy). Uploading your own downloaded MP4 is the most reliable way to render clips locally.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: PLATFORM EXPORT GUIDANCE */}
        {activeTab === 'platforms' && (
          <div className="space-y-4">
            <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-4">
              <div className="flex items-center gap-2 text-indigo-300 font-bold text-xs uppercase tracking-wider mb-1">
                <Info className="h-4 w-4 shrink-0" />
                <span>Authorized Media Workflow</span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                PulseCut AI respects YouTube and Twitch Terms of Service and does not use scraping bots or bypass DRM. For reliable in-browser MP4 rendering, export your own original recording from Creator Studio and upload it here — files are processed locally on your device.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
                <div className="flex items-center gap-2 font-bold text-white">
                  <Youtube className="h-4 w-4 text-red-400 shrink-0" />
                  <span>YouTube Studio (Your Own Videos)</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-slate-400 text-[11px] leading-relaxed">
                  <li>Open <strong>studio.youtube.com</strong> &rarr; Content.</li>
                  <li>Select Options (⋮) &rarr; <strong>Download</strong> MP4.</li>
                  <li>Upload that MP4 in the <strong>Upload Video</strong> tab.</li>
                </ol>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-2">
                <div className="flex items-center gap-2 font-bold text-white">
                  <Tv className="h-4 w-4 text-purple-400 shrink-0" />
                  <span>Twitch Video Producer</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-slate-400 text-[11px] leading-relaxed">
                  <li>Open <strong>dashboard.twitch.tv</strong> &rarr; Video Producer.</li>
                  <li>Select More (⋮) &rarr; <strong>Download</strong> VOD.</li>
                  <li>Drop the downloaded MP4 into PulseCut AI.</li>
                </ol>
              </div>
            </div>
          </div>
        )}

        {importError && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-start gap-2"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{importError}</span>
          </div>
        )}
      </div>
    </div>
  );
}
