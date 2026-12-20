'use client';

import React, { useState, useRef } from 'react';
import {
  Upload,
  ShieldCheck,
  AlertCircle,
  Loader2,
  Film,
  Sparkles,
} from 'lucide-react';
import { MediaMetadata } from '../types/source.types';

interface DualSourceDropzoneProps {
  onVideoSelected: (file: File, metadata?: Partial<MediaMetadata>) => void;
  isProcessing?: boolean;
}

export function DualSourceDropzone({ onVideoSelected, isProcessing }: DualSourceDropzoneProps) {
  const [isDragging, setIsDragging] = useState(false);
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

  return (
    <div className="w-full rounded-2xl border border-slate-800/80 bg-slate-900/60 backdrop-blur-xl shadow-2xl overflow-hidden transition-all duration-300">
      <div className="p-4 sm:p-6 space-y-4" role="tablist" aria-label="Upload video">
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
            Upload a video file from your PC. Supports MP4, MOV, WebM, MKV, and AVI (up to 500 MB). Files stay in this
            browser tab for local FFmpeg.wasm processing — nothing is uploaded to a server.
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
