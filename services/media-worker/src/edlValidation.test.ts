import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runMediaPipeline } from './pipeline.js';

function findSampleVideo(): string {
  let cur = process.cwd();
  while (!fs.existsSync(path.join(cur, 'test_source_video.mp4'))) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return path.join(cur, 'test_source_video.mp4');
}

describe('PulseCut Media Worker — Strict EDL & FFprobe Bounds Validation', () => {
  it('rejects EDL customClip extending past uploaded source video FFprobe duration without silent truncation', async () => {
    const samplePath = findSampleVideo();
    assert.ok(fs.existsSync(samplePath), 'test_source_video.mp4 must exist');
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsecut-edl-exceed-'));

    try {
      await assert.rejects(
        () =>
          runMediaPipeline({
            projectId: 'edl-exceed',
            jobId: 'edl-exceed-job',
            sourceFilePath: samplePath, // 60s
            outputDirectory: tmpOut,
            selectedDurationSeconds: 30,
            customClips: [
              { clipIndex: 1, startTime: 0, endTime: 30, title: 'Valid Clip' },
              { clipIndex: 2, startTime: 45, endTime: 105, title: 'Exceeds 60s Source' },
            ],
            enableCaptions: false,
            enable60Fps: false,
          }),
        /exceeds uploaded video duration/i
      );
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  });

  it('rejects zero-length and reversed EDL customClip ranges', async () => {
    const samplePath = findSampleVideo();
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsecut-edl-zero-'));

    try {
      await assert.rejects(
        () =>
          runMediaPipeline({
            projectId: 'edl-zero',
            jobId: 'edl-zero-job',
            sourceFilePath: samplePath,
            outputDirectory: tmpOut,
            selectedDurationSeconds: 30,
            customClips: [{ clipIndex: 1, startTime: 15, endTime: 15, title: 'Zero Range' }],
            enableCaptions: false,
            enable60Fps: false,
          }),
        /Zero-length or reversed ranges are rejected/i
      );
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  });
});
