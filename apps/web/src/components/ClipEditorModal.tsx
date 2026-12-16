'use client';

import React, { useState } from 'react';
import type {
  GeneratedClip,
  AspectRatioOption,
  CaptionStyleConfig,
  CustomSubtitleCueInput,
} from '@shorts/shared';
import { SUBTITLE_THEMES, type SubtitleThemeId } from '@shorts/video-config';
import { PhoneFramePreview } from './PhoneFramePreview';
import {
  X,
  Check,
  RefreshCw,
  Sliders,
  Type,
  Crop,
  Sparkles,
  Clock,
  Film,
  Compass,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlertCircle,
} from 'lucide-react';

interface ClipEditorModalProps {
  clip: GeneratedClip | null;
  sourceVideoSrc?: string;
  maxSourceDuration?: number;
  onClose: () => void;
  onSave: (updatedClip: GeneratedClip, updatedSubtitles?: CustomSubtitleCueInput[]) => void;
}

const FONT_OPTIONS = ['Inter', 'Impact', 'Montserrat', 'Arial Black', 'Georgia', 'Rubik'];

export function ClipEditorModal({
  clip,
  sourceVideoSrc,
  maxSourceDuration = 3600,
  onClose,
  onSave,
}: ClipEditorModalProps) {
  if (!clip) return null;

  const [startTime, setStartTime] = useState(clip.startTime);
  const [endTime, setEndTime] = useState(clip.endTime);
  const [hookText, setHookText] = useState(clip.selectedHook?.text || '');
  const [subtitleTheme, setSubtitleTheme] = useState<SubtitleThemeId>(
    (clip.subtitleThemeId as SubtitleThemeId) || 'bold-creator'
  );
  const [reframeStrategy, setReframeStrategy] = useState(clip.reframeStrategy || 'AI Smart');
  const [cropCenterX, setCropCenterX] = useState(clip.cropTimeline?.[0]?.centerXPercent ?? 50);
  const [aspectRatio, setAspectRatio] = useState<AspectRatioOption>(clip.aspectRatio || '9:16');

  const [captionStyle, setCaptionStyle] = useState<CaptionStyleConfig>({
    fontFamily: clip.captionStyle?.fontFamily || 'Inter',
    fontSize: clip.captionStyle?.fontSize || 54,
    textColor: clip.captionStyle?.textColor || '#FFFFFF',
    highlightColor: clip.captionStyle?.highlightColor || '#FACC15',
    backgroundColor: clip.captionStyle?.backgroundColor || '#000000',
    backgroundOpacity: clip.captionStyle?.backgroundOpacity ?? 0.75,
    textAlign: clip.captionStyle?.textAlign || 'center',
    xPercent: clip.captionStyle?.xPercent ?? 50,
    yPercent: clip.captionStyle?.yPercent ?? 78,
    uppercase: clip.captionStyle?.uppercase ?? false,
  });

  // Editable subtitle cues text block
  const initialCues: CustomSubtitleCueInput[] = (clip.transcriptSegments || []).map((seg) => ({
    start: seg.start,
    end: seg.end,
    text: seg.text,
  }));
  const [editableCues, setEditableCues] = useState<CustomSubtitleCueInput[]>(
    initialCues.length > 0
      ? initialCues
      : [{ start: clip.startTime, end: Math.min(clip.endTime, clip.startTime + 4), text: hookText || 'Add your caption text here' }]
  );

  const [isReRendering, setIsReRendering] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);

  const duration = Math.max(1, Math.round((endTime - startTime) * 10) / 10);

  const handleStartTimeChange = (val: number) => {
    const clamped = Math.max(0, Math.min(val, endTime - 2));
    setStartTime(Math.round(clamped * 10) / 10);
  };

  const handleEndTimeChange = (val: number) => {
    const clamped = Math.min(maxSourceDuration, Math.max(val, startTime + 2));
    setEndTime(Math.round(clamped * 10) / 10);
  };

  const handleCueTextChange = (idx: number, nextText: string) => {
    setEditableCues((prev) => prev.map((c, i) => (i === idx ? { ...c, text: nextText } : c)));
  };

  const handleSave = async () => {
    setRenderError(null);

    // If this clip has a remote worker sourceFilePath (already uploaded), submit real remote re-render
    if (clip.sourceFilePath) {
      setIsReRendering(true);
      try {
        const res = await fetch('/api/clips/render', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sourceFilePath: clip.sourceFilePath,
            projectId: clip.projectId,
            clipIndex: clip.clipIndex,
            startTime,
            endTime,
            title: clip.mainTopic,
            hookText,
            targetAspectRatio: aspectRatio,
            reframeStrategy,
            cropCenterX,
            subtitleThemeId: subtitleTheme,
            captionStyle,
            subtitlesOverride: editableCues,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.clip) {
          throw new Error(data.error || `Remote re-render failed (${res.status})`);
        }
        onSave(data.clip, editableCues);
        onClose();
      } catch (err: any) {
        setRenderError(err?.message || 'Remote worker unavailable for clip re-render.');
      } finally {
        setIsReRendering(false);
      }
      return;
    }

    // Pre-submit clip plan update (no remote file yet)
    onSave(
      {
        ...clip,
        startTime,
        endTime,
        duration,
        aspectRatio,
        subtitleThemeId: subtitleTheme,
        captionStyle,
        reframeStrategy,
        cropTimeline: [
          {
            timestamp: 0,
            centerXPercent: cropCenterX,
            centerYPercent: 50,
            scale: 1.0,
          },
        ],
        selectedHook: {
          ...clip.selectedHook,
          text: hookText,
        },
      },
      editableCues
    );
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="editor-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2 sm:p-4 backdrop-blur-md"
    >
      <div className="relative w-full max-w-5xl rounded-2xl border border-slate-800 bg-slate-900/95 p-4 sm:p-6 shadow-2xl space-y-5 max-h-[94vh] overflow-y-auto">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h2 id="editor-title" className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <Sliders className="h-5 w-5 text-cyan-400 shrink-0" />
              <span>Customize Short #{clip.clipIndex}</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Drag captions directly on the phone preview, edit dialogue, pick aspect ratio, and {clip.sourceFilePath ? 're-render on the remote cloud worker' : 'save settings for batch render'}.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close clip editor modal"
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT: Interactive Phone-Frame Preview with Draggable Captions */}
          <div className="lg:col-span-5 flex flex-col items-center bg-slate-950/60 border border-slate-800 rounded-2xl p-4">
            <PhoneFramePreview
              videoSrc={clip.previewVideoUrl || sourceVideoSrc}
              aspectRatio={aspectRatio}
              reframeStrategy={reframeStrategy}
              cropCenterX={cropCenterX}
              captionStyle={captionStyle}
              captions={editableCues.map((c, idx) => ({
                id: `cue-edit-${idx}`,
                startTime: c.start,
                endTime: c.end,
                text: c.text,
              }))}
              editableCaptions={true}
              onCaptionPositionChange={(xPercent, yPercent) =>
                setCaptionStyle((prev) => ({ ...prev, xPercent, yPercent }))
              }
              clipIndexLabel={`Short #${clip.clipIndex}`}
            />
          </div>

          {/* RIGHT: Controls */}
          <div className="lg:col-span-7 space-y-5">
            {/* 1. Boundaries */}
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-cyan-400" />
                  <span>Clip Boundaries &amp; Duration</span>
                </span>
                <span className="rounded-md bg-cyan-500/10 px-2 py-0.5 text-xs font-mono font-bold text-cyan-400">
                  {duration}s
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label htmlFor="editor-start-time" className="text-slate-400 mb-1 block">
                    Start Time (sec)
                  </label>
                  <input
                    id="editor-start-time"
                    type="number"
                    step="0.5"
                    min={0}
                    max={endTime - 2}
                    value={startTime}
                    onChange={(e) => handleStartTimeChange(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white font-mono focus:border-cyan-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="editor-end-time" className="text-slate-400 mb-1 block">
                    End Time (sec)
                  </label>
                  <input
                    id="editor-end-time"
                    type="number"
                    step="0.5"
                    min={startTime + 2}
                    max={maxSourceDuration}
                    value={endTime}
                    onChange={(e) => handleEndTimeChange(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white font-mono focus:border-cyan-400 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {/* 2. Aspect Ratio & Framing */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Film className="h-3.5 w-3.5 text-purple-400" />
                  <span>Aspect Ratio</span>
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['9:16', '1:1', '4:5', '16:9'] as const).map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => setAspectRatio(ratio)}
                      className={`rounded-lg py-2 text-xs font-bold transition-all ${
                        aspectRatio === ratio
                          ? 'bg-purple-600 text-white ring-1 ring-purple-400 shadow-md'
                          : 'border border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                      }`}
                    >
                      {ratio}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="editor-reframe" className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Compass className="h-3.5 w-3.5 text-cyan-400" />
                  <span>Reframe Strategy</span>
                </label>
                <select
                  id="editor-reframe"
                  value={reframeStrategy}
                  onChange={(e) => setReframeStrategy(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
                >
                  <option value="AI Smart">AI Smart Dynamic Pan</option>
                  <option value="Center">Center Crop</option>
                  <option value="Gameplay">Gameplay / HUD Focus</option>
                  <option value="Face Focus">Face / Speaker Focus</option>
                  <option value="Fit + Blur">Fit + Blurred Letterbox</option>
                  <option value="Manual">Manual Pan</option>
                </select>
              </div>
            </div>

            {/* Horizontal Crop Center */}
            <div className="space-y-1.5">
              <div className="flex justify-between items-center text-xs">
                <label htmlFor="editor-crop-pan" className="font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Crop className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Horizontal Crop Center</span>
                </label>
                <span className="text-slate-400 font-mono">{cropCenterX}%</span>
              </div>
              <input
                id="editor-crop-pan"
                type="range"
                min={10}
                max={90}
                value={cropCenterX}
                onChange={(e) => setCropCenterX(Number(e.target.value))}
                className="w-full accent-cyan-400 cursor-pointer"
              />
            </div>

            {/* 3. Caption Typography & Box Styling */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Type className="h-3.5 w-3.5 text-cyan-400" />
                <span>Caption Style &amp; Positioning</span>
              </span>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div>
                  <label htmlFor="editor-font" className="text-[11px] text-slate-400 block mb-1">Font</label>
                  <select
                    id="editor-font"
                    value={captionStyle.fontFamily}
                    onChange={(e) => setCaptionStyle((p) => ({ ...p, fontFamily: e.target.value }))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white"
                  >
                    {FONT_OPTIONS.map((f) => (
                      <option key={f} value={f}>{f}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="editor-size" className="text-[11px] text-slate-400 block mb-1">
                    Size ({captionStyle.fontSize}px)
                  </label>
                  <input
                    id="editor-size"
                    type="range"
                    min={28}
                    max={90}
                    value={captionStyle.fontSize || 54}
                    onChange={(e) => setCaptionStyle((p) => ({ ...p, fontSize: Number(e.target.value) }))}
                    className="w-full accent-cyan-400 mt-1"
                  />
                </div>

                <div>
                  <label htmlFor="editor-text-color" className="text-[11px] text-slate-400 block mb-1">Text Color</label>
                  <input
                    id="editor-text-color"
                    type="color"
                    value={captionStyle.textColor || '#FFFFFF'}
                    onChange={(e) => setCaptionStyle((p) => ({ ...p, textColor: e.target.value }))}
                    className="h-8 w-full rounded border border-slate-700 bg-slate-900 cursor-pointer"
                  />
                </div>

                <div>
                  <label htmlFor="editor-bg-color" className="text-[11px] text-slate-400 block mb-1">Box BG</label>
                  <input
                    id="editor-bg-color"
                    type="color"
                    value={captionStyle.backgroundColor || '#000000'}
                    onChange={(e) => setCaptionStyle((p) => ({ ...p, backgroundColor: e.target.value }))}
                    className="h-8 w-full rounded border border-slate-700 bg-slate-900 cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs pt-1">
                <div className="flex items-center gap-2">
                  <label htmlFor="editor-bg-opacity" className="text-[11px] text-slate-400">
                    BG Opacity ({Math.round((captionStyle.backgroundOpacity ?? 0.75) * 100)}%)
                  </label>
                  <input
                    id="editor-bg-opacity"
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round((captionStyle.backgroundOpacity ?? 0.75) * 100)}
                    onChange={(e) => setCaptionStyle((p) => ({ ...p, backgroundOpacity: Number(e.target.value) / 100 }))}
                    className="w-24 accent-cyan-400"
                  />
                </div>

                <div className="flex items-center gap-1">
                  {(['left', 'center', 'right'] as const).map((al) => {
                    const Icon = al === 'left' ? AlignLeft : al === 'right' ? AlignRight : AlignCenter;
                    return (
                      <button
                        key={al}
                        type="button"
                        aria-label={`Align captions ${al}`}
                        onClick={() => setCaptionStyle((p) => ({ ...p, textAlign: al }))}
                        className={`p-1.5 rounded-lg border ${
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
                    className={`px-2 py-1 rounded-lg border text-[11px] font-bold ${
                      captionStyle.uppercase
                        ? 'border-cyan-500 bg-cyan-500/20 text-cyan-300'
                        : 'border-slate-800 bg-slate-900 text-slate-400'
                    }`}
                  >
                    AA
                  </button>
                </div>
              </div>
            </div>

            {/* 4. Editable Subtitle Cues */}
            <div className="space-y-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-purple-400" />
                <span>Editable Subtitle Cues (Burned Into MP4)</span>
              </span>
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {editableCues.map((cue, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-xs">
                    <span className="text-[10px] font-mono text-slate-400 w-20 shrink-0">
                      {cue.start.toFixed(1)}–{cue.end.toFixed(1)}s
                    </span>
                    <input
                      type="text"
                      value={cue.text}
                      aria-label={`Edit subtitle text from ${cue.start.toFixed(1)}s to ${cue.end.toFixed(1)}s`}
                      onChange={(e) => handleCueTextChange(idx, e.target.value)}
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:border-cyan-400 focus:outline-none"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Theme Selector compact */}
            <div className="space-y-1.5">
              <label htmlFor="editor-subtitle-theme" className="text-xs font-semibold uppercase tracking-wider text-slate-300 block">
                Preset Theme Base
              </label>
              <select
                id="editor-subtitle-theme"
                value={subtitleTheme}
                onChange={(e) => setSubtitleTheme(e.target.value as SubtitleThemeId)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                {Object.values(SUBTITLE_THEMES).map((t) => (
                  <option key={t.id} value={t.id}>{t.name} — {t.description}</option>
                ))}
              </select>
            </div>

            {renderError && (
              <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{renderError}</span>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-800 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-700 px-4 py-2.5 text-xs font-semibold text-slate-300 hover:bg-slate-800 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isReRendering}
            className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-purple-600 px-5 py-2.5 text-xs font-bold text-white shadow-lg shadow-cyan-500/25 hover:from-cyan-400 hover:to-purple-500 disabled:opacity-50 transition-all"
          >
            {isReRendering ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span>Rendering on Cloud Worker...</span>
              </>
            ) : (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>{clip.sourceFilePath ? 'Save & Re-Render on Cloud Worker' : 'Apply Settings to Plan'}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
