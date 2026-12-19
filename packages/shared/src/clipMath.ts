export type RemainderStrategy =
  | 'ignore' // 1. Ignore remainder
  | 'shorter-final' // 2. Generate one shorter final clip
  | 'redistribute' // 3. Smartly redistribute boundaries
  | 'controlled-overlap'; // 4. Create an additional target-length clip using controlled overlap

export interface ClipBoundary {
  index: number; // 1-based index
  startTime: number; // in seconds
  endTime: number; // in seconds
  duration: number; // in seconds
  isRemainder: boolean;
  isOverlapping: boolean;
}

export interface ClipCalculationResult {
  sourceDuration: number;
  selectedDuration: number;
  fullClipCount: number;
  remainder: number;
  estimatedOutputs: number;
  strategy: RemainderStrategy;
  clips: ClipBoundary[];
}

/**
 * Accurately calculate clip count and boundaries according to project specifications.
 * Ensures strict mathematical correctness:
 * fullClipCount = floor(sourceDuration / selectedDuration)
 * remainder = sourceDuration % selectedDuration
 */
export function calculateClips(
  sourceDuration: number,
  selectedDuration: number,
  strategy: RemainderStrategy = 'ignore'
): ClipCalculationResult {
  if (sourceDuration <= 0) {
    throw new Error('Source duration must be greater than 0');
  }
  if (selectedDuration <= 0) {
    throw new Error('Selected duration must be greater than 0');
  }

  // Standard calculation
  const fullClipCount = Math.floor(sourceDuration / selectedDuration);
  // Round to 3 decimal places to avoid floating point math anomalies
  const remainder = Math.round((sourceDuration % selectedDuration) * 1000) / 1000;

  const clips: ClipBoundary[] = [];

  if (fullClipCount === 0) {
    // Source is shorter than selected target duration
    clips.push({
      index: 1,
      startTime: 0,
      endTime: sourceDuration,
      duration: sourceDuration,
      isRemainder: true,
      isOverlapping: false,
    });
    return {
      sourceDuration,
      selectedDuration,
      fullClipCount: 0,
      remainder,
      estimatedOutputs: 1,
      strategy,
      clips,
    };
  }

  if (remainder === 0 || strategy === 'ignore') {
    // Exactly full clips only
    for (let i = 0; i < fullClipCount; i++) {
      const start = Math.round(i * selectedDuration * 1000) / 1000;
      const end = Math.round((i + 1) * selectedDuration * 1000) / 1000;
      clips.push({
        index: i + 1,
        startTime: start,
        endTime: end,
        duration: Math.round((end - start) * 1000) / 1000,
        isRemainder: false,
        isOverlapping: false,
      });
    }
  } else if (strategy === 'shorter-final') {
    // Full clips + 1 shorter final clip
    for (let i = 0; i < fullClipCount; i++) {
      const start = Math.round(i * selectedDuration * 1000) / 1000;
      const end = Math.round((i + 1) * selectedDuration * 1000) / 1000;
      clips.push({
        index: i + 1,
        startTime: start,
        endTime: end,
        duration: Math.round((end - start) * 1000) / 1000,
        isRemainder: false,
        isOverlapping: false,
      });
    }
    const remStart = Math.round(fullClipCount * selectedDuration * 1000) / 1000;
    clips.push({
      index: fullClipCount + 1,
      startTime: remStart,
      endTime: sourceDuration,
      duration: remainder,
      isRemainder: true,
      isOverlapping: false,
    });
  } else if (strategy === 'redistribute') {
    // Smartly redistribute boundaries so each clip absorbs a fraction of remainder
    // e.g., if remainder > 50% of selected duration, create (fullClipCount + 1) clips of equal length;
    // otherwise divide across fullClipCount clips.
    const targetCount = remainder >= selectedDuration * 0.5 ? fullClipCount + 1 : fullClipCount;
    const adjustedDuration = Math.round((sourceDuration / targetCount) * 1000) / 1000;

    for (let i = 0; i < targetCount; i++) {
      const start = Math.round(i * adjustedDuration * 1000) / 1000;
      const end = i === targetCount - 1 ? sourceDuration : Math.round((i + 1) * adjustedDuration * 1000) / 1000;
      clips.push({
        index: i + 1,
        startTime: start,
        endTime: end,
        duration: Math.round((end - start) * 1000) / 1000,
        isRemainder: false,
        isOverlapping: false,
      });
    }
  } else if (strategy === 'controlled-overlap') {
    // Full clips + an additional full target-length clip anchored at the end of the video
    for (let i = 0; i < fullClipCount; i++) {
      const start = Math.round(i * selectedDuration * 1000) / 1000;
      const end = Math.round((i + 1) * selectedDuration * 1000) / 1000;
      clips.push({
        index: i + 1,
        startTime: start,
        endTime: end,
        duration: Math.round((end - start) * 1000) / 1000,
        isRemainder: false,
        isOverlapping: false,
      });
    }
    // Overlapping clip of length selectedDuration ending at sourceDuration
    const overlapStart = Math.max(0, Math.round((sourceDuration - selectedDuration) * 1000) / 1000);
    clips.push({
      index: fullClipCount + 1,
      startTime: overlapStart,
      endTime: sourceDuration,
      duration: selectedDuration,
      isRemainder: false,
      isOverlapping: true,
    });
  }

  return {
    sourceDuration,
    selectedDuration,
    fullClipCount,
    remainder,
    estimatedOutputs: clips.length,
    strategy,
    clips,
  };
}

/**
 * Format seconds to standard mm:ss or hh:mm:ss format
 */
export function formatDuration(seconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  if (hrs > 0) {
    return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export interface MultiDurationClipBoundary {
  index: number;
  targetDuration: number;
  startTime: number;
  endTime: number;
  duration: number;
  label: string;
}

/**
 * Mani Clips-style multi-duration generator: creates short clips for each selected
 * duration (e.g. 15s, 30s, 60s, 90s) starting from `startOffsetSeconds` (default 0),
 * clamped safely to `sourceDuration`. Deduplicates identical clamped windows.
 */
export function calculateMultiDurationClips(
  sourceDuration: number,
  durations: number[],
  startOffsetSeconds: number = 0
): MultiDurationClipBoundary[] {
  if (sourceDuration <= 0 || !durations.length) return [];

  const safeOffset = Math.max(0, Math.min(sourceDuration - 1, startOffsetSeconds));
  const uniqueSorted = [...new Set(durations.filter((d) => Number.isFinite(d) && d > 0))].sort(
    (a, b) => a - b
  );

  const results: MultiDurationClipBoundary[] = [];
  const seenEnds = new Set<string>();

  for (const targetDur of uniqueSorted) {
    const end = Math.round(Math.min(sourceDuration, safeOffset + targetDur) * 1000) / 1000;
    const actualDuration = Math.round((end - safeOffset) * 1000) / 1000;
    if (actualDuration < 1) continue;

    const key = `${safeOffset.toFixed(2)}-${end.toFixed(2)}`;
    if (seenEnds.has(key)) continue;
    seenEnds.add(key);

    results.push({
      index: results.length + 1,
      targetDuration: targetDur,
      startTime: Math.round(safeOffset * 1000) / 1000,
      endTime: end,
      duration: actualDuration,
      label: `${Math.round(targetDur)}s Cut`,
    });
  }

  return results;
}

export interface EdlClipRangeInput {
  clipIndex?: number;
  startTime: number;
  endTime: number;
  title?: string;
  notes?: string;
}

export interface EdlValidationErrorItem {
  clipIndex: number;
  title?: string;
  reason: string;
}

export interface ValidatedEdlClip {
  clipIndex: number;
  startTime: number;
  endTime: number;
  duration: number;
  title?: string;
  notes?: string;
}

export interface EdlValidationResult {
  valid: boolean;
  errors: EdlValidationErrorItem[];
  normalizedClips: ValidatedEdlClip[];
}

/**
 * Strictly validate Edit Decision List (EDL) / custom clip ranges against the
 * source video's actual FFprobe duration without silently moving or truncating ranges.
 */
export function validateEdlClips(
  clips: EdlClipRangeInput[],
  sourceDurationSeconds: number,
  toleranceSeconds: number = 0.05
): EdlValidationResult {
  const errors: EdlValidationErrorItem[] = [];
  const normalizedClips: ValidatedEdlClip[] = [];

  if (!Array.isArray(clips) || clips.length === 0) {
    return {
      valid: false,
      errors: [{ clipIndex: 0, reason: 'At least one EDL clip range is required.' }],
      normalizedClips: [],
    };
  }

  if (!Number.isFinite(sourceDurationSeconds) || sourceDurationSeconds <= 0) {
    return {
      valid: false,
      errors: [{ clipIndex: 0, reason: `Invalid source video duration (${sourceDurationSeconds}s).` }],
      normalizedClips: [],
    };
  }

  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const clipIndex = c.clipIndex ?? i + 1;
    const startTime = Number(c.startTime);
    const endTime = Number(c.endTime);
    const label = c.title ? `"${c.title}"` : `Clip #${clipIndex}`;

    if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) {
      errors.push({ clipIndex, title: c.title, reason: `${label} has non-numeric timestamps.` });
      continue;
    }

    if (startTime < 0) {
      errors.push({ clipIndex, title: c.title, reason: `${label} start time (${startTime}s) cannot be negative.` });
      continue;
    }

    if (endTime <= startTime) {
      errors.push({
        clipIndex,
        title: c.title,
        reason: `${label} end time (${endTime}s) must be greater than start time (${startTime}s). Zero-length or reversed ranges are rejected.`,
      });
      continue;
    }

    const duration = Math.round((endTime - startTime) * 1000) / 1000;
    if (duration < 0.5) {
      errors.push({
        clipIndex,
        title: c.title,
        reason: `${label} duration (${duration}s) is too short; minimum clip length is 0.5s.`,
      });
      continue;
    }

    if (endTime > sourceDurationSeconds + toleranceSeconds) {
      errors.push({
        clipIndex,
        title: c.title,
        reason: `${label} end time (${endTime.toFixed(2)}s) exceeds uploaded video duration (${sourceDurationSeconds.toFixed(2)}s).`,
      });
      continue;
    }

    normalizedClips.push({
      clipIndex,
      startTime,
      endTime,
      duration,
      title: c.title,
      notes: c.notes,
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    normalizedClips,
  };
}
