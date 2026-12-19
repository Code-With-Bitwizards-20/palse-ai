import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  calculateClips,
  calculateMultiDurationClips,
  validateEdlClips,
  generateSmartFilename,
  type JobProgressEvent,
  type JobStage,
  type GeneratedClip,
  type RenderVariant,
  type AspectRatioOption,
  type CaptionStyleConfig,
  type CustomClipSpec,
  type CustomSubtitleCueInput,
  type TranscriptSegment,
  type TranscriptionEngine,
} from '@shorts/shared';
import { getResolutionDimensions, type ResolutionTier } from '@shorts/video-config';
import { probeVideo, validateRenderOutput } from './ffprobe.js';
import { runFfmpeg, detectedEncoder } from './ffmpeg.js';
import { buildReframeFilter } from './reframe.js';
import {
  generateAssSubtitles,
  generateSrtSubtitles,
  generateVttSubtitles,
} from './subtitles.js';
import { StructuredAIProvider } from './aiProvider.js';

export interface PipelineOptions {
  projectId: string;
  jobId: string;
  sourceFilePath: string;
  outputDirectory: string;
  selectedDurationSeconds: number;
  clipDurations?: number[]; // Multi-duration batch e.g. [15, 30, 60, 90]
  startOffsetSeconds?: number;
  customClips?: CustomClipSpec[]; // User-defined clip boundaries + styles
  remainderStrategy?: 'ignore' | 'shorter-final' | 'redistribute' | 'controlled-overlap';
  targetAspectRatio?: AspectRatioOption;
  qualityTier?: ResolutionTier;
  enable60Fps?: boolean;
  subtitleThemeId?: string;
  captionStyle?: CaptionStyleConfig;
  subtitlesOverride?: CustomSubtitleCueInput[];
  reframeStrategy?: string;
  cropCenterX?: number;
  cropCenterY?: number;
  editingIntensity?: string;
  enableCaptions?: boolean;
  signal?: AbortSignal;
  onProgress?: (event: JobProgressEvent) => void;
}

export interface PipelineResult {
  sourceMetadata: any;
  clips: GeneratedClip[];
  totalClips: number;
  transcriptionEngine: TranscriptionEngine;
  transcriptSegments: TranscriptSegment[];
}

function mapCustomSubtitlesToSegments(
  cues: CustomSubtitleCueInput[]
): TranscriptSegment[] {
  return cues
    .filter((c) => c.text && c.text.trim())
    .map((c, i) => {
      const start = Math.max(0, Number(c.start) || 0);
      const end = Math.max(start + 0.2, Number(c.end) || start + 2);
      const rawWords = c.text.trim().split(/\s+/);
      const wordDur = (end - start) / Math.max(1, rawWords.length);
      return {
        id: `custom-seg-${i + 1}`,
        start,
        end,
        text: c.text.trim(),
        speaker: 'Speaker 1',
        words: rawWords.map((w, wIdx) => ({
          word: w,
          start: Math.round((start + wIdx * wordDur) * 100) / 100,
          end: Math.round((start + (wIdx + 1) * wordDur) * 100) / 100,
          confidence: 1,
          speaker: 'Speaker 1',
        })),
      };
    });
}

function getEncoderArgs(): string[] {
  const encoderName = detectedEncoder.encoderName;
  switch (encoderName) {
    case 'h264_nvenc': return ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr'];
    case 'h264_qsv':   return ['-c:v', 'h264_qsv',   '-preset', 'faster'];
    case 'h264_amf':   return ['-c:v', 'h264_amf',   '-preset', 'fast'];
    default:           return ['-c:v', 'libx264',    '-preset', 'veryfast'];
  }
}

/**
 * End-to-end remote media processing pipeline supporting multi-duration batches,
 * multiple aspect ratios (9:16, 1:1, 4:5, 16:9), custom crop/caption coordinates,
 * real FFmpeg progress reporting, and cancellation via AbortSignal.
 */
export async function runMediaPipeline(options: PipelineOptions): Promise<PipelineResult> {
  const {
    projectId,
    jobId,
    sourceFilePath,
    outputDirectory,
    selectedDurationSeconds,
    clipDurations,
    startOffsetSeconds = 0,
    customClips,
    remainderStrategy = 'ignore',
    targetAspectRatio = '9:16',
    qualityTier = '1080p',
    enable60Fps = true,
    subtitleThemeId = 'bold-creator',
    captionStyle,
    subtitlesOverride,
    reframeStrategy = 'ai-smart-crop',
    cropCenterX,
    cropCenterY,
    enableCaptions = true,
    signal,
    onProgress,
  } = options;

  if (!fs.existsSync(outputDirectory)) {
    fs.mkdirSync(outputDirectory, { recursive: true });
  }

  const aiProvider = new StructuredAIProvider();

  const emitProgress = (
    stage: JobStage,
    label: string,
    percent: number,
    clipIdx?: number,
    totalClips?: number,
    clipPercent?: number,
    engine?: TranscriptionEngine
  ) => {
    if (signal?.aborted) return;
    if (onProgress) {
      onProgress({
        jobId,
        projectId,
        stage,
        stageLabel: label,
        percent: Math.min(100, Math.max(0, Math.round(percent))),
        clipPercent,
        currentClipIndex: clipIdx,
        totalClips,
        transcriptionEngine: engine,
        timestamp: new Date().toISOString(),
      });
    }
  };

  const checkAborted = () => {
    if (signal?.aborted) {
      throw new Error('Job cancelled by user');
    }
  };

  // STAGE 1: Confirm source exists
  checkAborted();
  emitProgress('UPLOADING', 'Confirming media ingestion', 5);
  if (!fs.existsSync(sourceFilePath)) {
    throw new Error(`Source video file does not exist: ${sourceFilePath}`);
  }

  // STAGE 2: Inspect media with ffprobe
  checkAborted();
  emitProgress('INSPECTING_MEDIA', 'Inspecting media streams & metadata via ffprobe', 10);
  const sourceMetadata = await probeVideo(sourceFilePath);

  // STAGE 3: Extract 16kHz mono PCM audio for acoustic & Whisper analysis
  checkAborted();
  emitProgress('EXTRACTING_AUDIO', 'Extracting 16kHz audio master', 15);
  const audioExtractPath = path.join(outputDirectory, `${jobId}_master_audio.wav`);
  try {
  if (!subtitlesOverride || subtitlesOverride.length === 0) {
    try {
      await runFfmpeg(
        [
          '-y',
          '-i', sourceFilePath,
          '-vn',
          '-acodec', 'pcm_s16le',
          '-ar', '16000',
          '-ac', '1',
          audioExtractPath,
        ],
        undefined,
        sourceMetadata.durationSeconds,
        { signal }
      );
    } catch (err: any) {
      if (signal?.aborted) throw err;
      console.warn(`Audio extraction warning: ${err.message}. Continuing with pipeline.`);
    }
  }

  // STAGE 4: Transcribe or load user-edited subtitles
  checkAborted();
  let transcriptSegments: TranscriptSegment[];
  let transcriptionEngine: TranscriptionEngine;

  if (subtitlesOverride && subtitlesOverride.length > 0) {
    transcriptionEngine = 'manual-user';
    transcriptSegments = mapCustomSubtitlesToSegments(subtitlesOverride);
    emitProgress('TRANSCRIBING', 'Using user-edited caption cues', 28, undefined, undefined, undefined, transcriptionEngine);
  } else {
    emitProgress('TRANSCRIBING', 'Analyzing speech & word timestamps', 25);
    const transcript = await aiProvider.transcribeAudio(
      audioExtractPath,
      sourceMetadata.durationSeconds
    );
    transcriptSegments = transcript.segments;
    transcriptionEngine = aiProvider.lastEngine;
  }

  // STAGE 5: Content understanding & scene analysis
  checkAborted();
  emitProgress('ANALYZING_SCENES', 'Analyzing visual cadence & audio peaks', 38, undefined, undefined, undefined, transcriptionEngine);

  // STAGE 6: Resolve clip plan (Custom Clips > Multi-Duration Batch > Sequential Math)
  emitProgress('CREATING_SHORTS', 'Planning clip boundaries', 44, undefined, undefined, undefined, transcriptionEngine);

  let plannedSpecs: CustomClipSpec[];
  if (customClips && customClips.length > 0) {
    const edlCheck = validateEdlClips(customClips, sourceMetadata.durationSeconds);
    if (!edlCheck.valid) {
      throw new Error(
        `Invalid EDL timestamp range: ${edlCheck.errors.map((e) => e.reason).join(' ')}`
      );
    }
    plannedSpecs = edlCheck.normalizedClips.map((norm, idx) => ({
      ...customClips[idx],
      clipIndex: norm.clipIndex,
      startTime: norm.startTime,
      endTime: norm.endTime,
      title: norm.title,
      notes: norm.notes,
    }));
  } else if (clipDurations && clipDurations.length > 0) {
    const multi = calculateMultiDurationClips(
      sourceMetadata.durationSeconds,
      clipDurations,
      startOffsetSeconds
    );
    plannedSpecs = multi.map((b) => ({
      clipIndex: b.index,
      startTime: b.startTime,
      endTime: b.endTime,
      title: `${b.label} (#${b.index})`,
    }));
  } else {
    const clipMathResult = calculateClips(
      sourceMetadata.durationSeconds,
      selectedDurationSeconds,
      remainderStrategy
    );
    plannedSpecs = clipMathResult.clips.map((b) => ({
      clipIndex: b.index,
      startTime: b.startTime,
      endTime: b.endTime,
    }));
  }

  if (plannedSpecs.length === 0) {
    throw new Error('No valid clip boundaries could be computed for this video duration.');
  }

  const generatedClips: GeneratedClip[] = [];
  const totalClips = plannedSpecs.length;
  const encoderArgs = getEncoderArgs();
  const hasAudioStream = Boolean(sourceMetadata.audioCodec);

  for (let idx = 0; idx < plannedSpecs.length; idx++) {
    checkAborted();
    const spec = plannedSpecs[idx];
    const clipIndex = spec.clipIndex;
    const clipDuration = Math.max(1, Math.round((spec.endTime - spec.startTime) * 100) / 100);
    const clipAspect: AspectRatioOption = spec.aspectRatio || targetAspectRatio || '9:16';
    const clipReframe = spec.reframeStrategy || reframeStrategy;
    const clipTheme = spec.subtitleThemeId || subtitleThemeId;
    const clipCaptionStyle = spec.captionStyle || captionStyle;
    const clipTargetDims = getResolutionDimensions(qualityTier, clipAspect);
    const targetWidth = clipTargetDims.width;
    const targetHeight = clipTargetDims.height;

    const clipRangeStart = 45 + (idx / totalClips) * 50;
    const clipRangeSpan = 50 / totalClips;

    const clipSegmentsSource =
      spec.subtitlesOverride && spec.subtitlesOverride.length > 0
        ? mapCustomSubtitlesToSegments(spec.subtitlesOverride)
        : transcriptSegments;

    const clipSegments = clipSegmentsSource.filter(
      (s) => s.end > spec.startTime && s.start < spec.endTime
    );
    const clipTranscriptText = clipSegments.map((s) => s.text).join(' ');

    emitProgress(
      'GENERATING_HOOKS',
      `Preparing Short ${clipIndex}/${totalClips} (${clipAspect}, ${Math.round(clipDuration)}s)`,
      clipRangeStart,
      clipIndex,
      totalClips,
      5,
      transcriptionEngine
    );

    const analysis = await aiProvider.analyzeClipContent(
      clipIndex,
      spec.startTime,
      spec.endTime,
      clipTranscriptText
    );
    const effectiveTopic = spec.title || analysis.mainTopic;
    if (spec.hookText) {
      analysis.selectedHook = { ...analysis.selectedHook, text: spec.hookText };
    }

    // Generate ASS, SRT, VTT with user-repositionable coordinates & styling
    emitProgress(
      'GENERATING_CAPTIONS',
      `Generating captions for Short ${clipIndex}/${totalClips}`,
      clipRangeStart + clipRangeSpan * 0.12,
      clipIndex,
      totalClips,
      12,
      transcriptionEngine
    );

    const assContent = generateAssSubtitles(clipSegments, {
      themeId: clipTheme,
      playResX: targetWidth,
      playResY: targetHeight,
      clipStartTime: spec.startTime,
      captionStyle: clipCaptionStyle,
    });
    const srtContent = generateSrtSubtitles(clipSegments, spec.startTime);
    const vttContent = generateVttSubtitles(clipSegments, spec.startTime);

    const assFilePath = path.join(outputDirectory, `clip_${clipIndex}_subs.ass`);
    const srtFilePath = path.join(outputDirectory, `clip_${clipIndex}_subs.srt`);
    const vttFilePath = path.join(outputDirectory, `clip_${clipIndex}_subs.vtt`);

    fs.writeFileSync(assFilePath, assContent, 'utf-8');
    fs.writeFileSync(srtFilePath, srtContent, 'utf-8');
    fs.writeFileSync(vttFilePath, vttContent, 'utf-8');

    // Build reframe filter for selected aspect ratio
    emitProgress(
      'SMART_REFRAMING',
      `Reframing Short ${clipIndex}/${totalClips} to ${clipAspect}`,
      clipRangeStart + clipRangeSpan * 0.2,
      clipIndex,
      totalClips,
      20,
      transcriptionEngine
    );

    const reframe = buildReframeFilter({
      strategy: clipReframe,
      sourceWidth: sourceMetadata.width,
      sourceHeight: sourceMetadata.height,
      targetWidth,
      targetHeight,
      defaultCenterX: spec.cropCenterX ?? cropCenterX,
      defaultCenterY: spec.cropCenterY ?? cropCenterY,
    });

    const targetFps = enable60Fps ? 60 : Math.min(30, Math.round(sourceMetadata.frameRate || 30));

    const cleanFilename = generateSmartFilename({
      topicOrHook: effectiveTopic,
      clipIndex,
      durationSeconds: clipDuration,
      resolutionTier: qualityTier,
      mode: 'clean',
    });

    const detailedFilename = generateSmartFilename({
      topicOrHook: effectiveTopic,
      clipIndex,
      durationSeconds: clipDuration,
      resolutionTier: qualityTier,
      targetFps,
      mode: 'detailed',
    });

    const outputClipPath = path.join(outputDirectory, detailedFilename);
    const safeAssPath = assFilePath.replace(/\\/g, '/').replace(/:/g, '\\:');

    const audioArgs = hasAudioStream
      ? ['-af', 'loudnorm=I=-14:LRA=7:tp=-1.5', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000']
      : ['-an'];

    const postFilters: string[] = [];
    if (enableCaptions && clipSegments.length > 0) {
      postFilters.push(`subtitles='${safeAssPath}'`);
    }
    if (enable60Fps) {
      postFilters.push('fps=fps=60:round=near');
    }

    const filterArgs: string[] = reframe.isComplexFilter
      ? [
          '-filter_complex',
          postFilters.length > 0
            ? `${reframe.filterComplex},${postFilters.join(',')}`
            : reframe.filterComplex,
        ]
      : [
          '-vf',
          [reframe.filterComplex, ...postFilters].join(','),
        ];

    const ffmpegRenderArgs = [
      '-y',
      '-ss', spec.startTime.toString(),
      '-t', clipDuration.toString(),
      '-i', sourceFilePath,
      ...filterArgs,
      ...encoderArgs,
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      ...audioArgs,
      outputClipPath,
    ];

    let lastClipEmit = 0;
    const onClipFfmpegProgress = (prog: { progressPercent?: number }) => {
      if (prog.progressPercent === undefined || signal?.aborted) return;
      const now = Date.now();
      if (now - lastClipEmit < 400 && prog.progressPercent < 99) return;
      lastClipEmit = now;

      const mappedOverall = clipRangeStart + clipRangeSpan * (0.25 + 0.65 * (prog.progressPercent / 100));
      emitProgress(
        'RENDERING',
        `Rendering Short ${clipIndex}/${totalClips} (${Math.round(prog.progressPercent)}%)`,
        mappedOverall,
        clipIndex,
        totalClips,
        Math.round(prog.progressPercent),
        transcriptionEngine
      );
    };

    try {
      await runFfmpeg(ffmpegRenderArgs, onClipFfmpegProgress, clipDuration, { signal });
    } catch (renderErr: any) {
      if (signal?.aborted) throw renderErr;
      console.warn(`Render error on clip ${clipIndex}: ${renderErr.message}. Trying safe filter fallback.`);
      const safeFilterArgs = reframe.isComplexFilter
        ? [
            '-filter_complex',
            enable60Fps ? `${reframe.filterComplex},fps=fps=60:round=near` : reframe.filterComplex,
          ]
        : [
            '-vf',
            enable60Fps ? `${reframe.filterComplex},fps=fps=60:round=near` : reframe.filterComplex,
          ];
      const fallbackArgs = [
        '-y',
        '-ss', spec.startTime.toString(),
        '-t', clipDuration.toString(),
        '-i', sourceFilePath,
        ...safeFilterArgs,
        ...encoderArgs,
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        ...(hasAudioStream ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']),
        outputClipPath,
      ];
      await runFfmpeg(fallbackArgs, onClipFfmpegProgress, clipDuration, { signal });
    }

    // Post-render Quality Validation
    checkAborted();
    emitProgress(
      'QUALITY_CHECKS',
      `Validating Short ${clipIndex}/${totalClips} with ffprobe`,
      clipRangeStart + clipRangeSpan * 0.94,
      clipIndex,
      totalClips,
      95,
      transcriptionEngine
    );

    const validation = await validateRenderOutput(
      outputClipPath,
      targetWidth,
      targetHeight,
      clipDuration,
      3.0
    );

    const stat = fs.statSync(outputClipPath);
    const mp4Filename = path.basename(outputClipPath);
    const srtFilename = path.basename(srtFilePath);
    const vttFilename = path.basename(vttFilePath);

    const renderVariant: RenderVariant = {
      resolutionTier: qualityTier,
      targetFps,
      filePath: outputClipPath,
      downloadUrl: `/api/downloads/${encodeURIComponent(mp4Filename)}`,
      fileSizeBytes: stat.size,
      width: targetWidth,
      height: targetHeight,
      validated: validation.isValid,
      createdAt: new Date().toISOString(),
    };

    generatedClips.push({
      id: `clip-${projectId}-${clipIndex}`,
      projectId,
      clipIndex,
      startTime: spec.startTime,
      endTime: spec.endTime,
      duration: clipDuration,
      aspectRatio: clipAspect,
      status: validation.isValid ? 'READY' : 'FAILED',
      mainTopic: effectiveTopic,
      summary: analysis.summary,
      engagementPotential: analysis.engagementPotential,
      engagementRationale: analysis.engagementRationale,
      selectedHook: analysis.selectedHook,
      alternativeHooks: analysis.alternativeHooks,
      transcriptSegments: clipSegments,
      subtitleThemeId: clipTheme,
      captionStyle: clipCaptionStyle,
      reframeStrategy: clipReframe,
      cropTimeline: reframe.keyframes,
      socialMetadata: analysis.socialMetadata,
      cleanFilename,
      detailedFilename: mp4Filename,
      mp4File: mp4Filename,
      srtFile: srtFilename,
      vttFile: vttFilename,
      sourceFilePath,
      renders: {
        [qualityTier]: renderVariant,
      },
      previewVideoUrl: renderVariant.downloadUrl,
      srtUrl: `/api/downloads/${encodeURIComponent(srtFilename)}`,
      vttUrl: `/api/downloads/${encodeURIComponent(vttFilename)}`,
    });
  }

  emitProgress('PREPARING_DOWNLOADS', 'Packaging all Shorts and metadata', 98, totalClips, totalClips, 100, transcriptionEngine);
  emitProgress('COMPLETED', 'Processing complete!', 100, totalClips, totalClips, 100, transcriptionEngine);

  return {
    sourceMetadata,
    clips: generatedClips,
    totalClips: generatedClips.length,
    transcriptionEngine,
    transcriptSegments,
  };
  } finally {
    // Cleanup extracted temp master audio WAV on completion, failure, or cancellation
    try {
      if (fs.existsSync(audioExtractPath)) fs.unlinkSync(audioExtractPath);
    } catch { /* ignore */ }
  }
}
