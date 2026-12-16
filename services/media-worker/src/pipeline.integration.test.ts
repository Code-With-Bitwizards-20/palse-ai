import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runMediaPipeline } from './pipeline.js';
import { probeVideo } from './ffprobe.js';
import { generateAssSubtitles } from './subtitles.js';

function findRepoRoot(): string {
  let cur = process.cwd();
  while (!fs.existsSync(path.join(cur, 'test_source_video.mp4'))) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return cur;
}

describe('PulseCut Media Worker — Real Video Clipping, Aspect Ratio & Caption Integration', () => {
  it('ASS subtitle generator encodes custom draggable \\pos(x,y) & hex box colors', () => {
    const ass = generateAssSubtitles(
      [{ id: 's1', start: 0, end: 4, text: 'Hello PulseCut', speaker: 'S1', words: [] }],
      {
        themeId: 'creator',
        playResX: 1080,
        playResY: 1920,
        clipStartTime: 0,
        captionStyle: {
          fontFamily: 'Impact',
          fontSize: 60,
          textColor: '#FF0000',
          backgroundColor: '#112233',
          backgroundOpacity: 0.8,
          xPercent: 40,
          yPercent: 25,
          uppercase: true,
        },
      }
    );

    // X=40% of 1080 = 432, Y=25% of 1920 = 480
    assert.ok(ass.includes('\\pos(432,480)'), `Expected \\pos(432,480) in ASS output, got:\n${ass}`);
    assert.ok(ass.includes('HELLO PULSECUT'), 'Expected uppercase transformed caption text');
    assert.ok(ass.includes(',3,'), 'Expected opaque box BorderStyle=3 when backgroundOpacity > 0.05');
  });

  it('End-to-end FFmpeg multi-duration + multi-aspect rendering on real sample MP4', async () => {
    const root = findRepoRoot();
    const samplePath = path.join(root, 'test_source_video.mp4');
    if (!fs.existsSync(samplePath)) {
      assert.fail('test_source_video.mp4 must exist at repository root for integration verification');
    }

    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsecut-e2e-'));
    const progressPercents: number[] = [];

    try {
      const result = await runMediaPipeline({
        projectId: 'test-proj-e2e',
        jobId: 'test-job-e2e',
        sourceFilePath: samplePath,
        outputDirectory: tmpOut,
        selectedDurationSeconds: 15,
        customClips: [
          {
            clipIndex: 1,
            startTime: 0,
            endTime: 5,
            aspectRatio: '9:16',
            reframeStrategy: 'Center',
            captionStyle: { xPercent: 50, yPercent: 75, textColor: '#FFFFFF', backgroundOpacity: 0.7 },
          },
          {
            clipIndex: 2,
            startTime: 5,
            endTime: 10,
            aspectRatio: '1:1',
            reframeStrategy: 'Fit + Blur',
            captionStyle: { xPercent: 50, yPercent: 25, textColor: '#FACC15', backgroundOpacity: 0.8 },
          },
        ],
        subtitlesOverride: [
          { start: 0, end: 4.5, text: 'First vertical clip test' },
          { start: 5, end: 9.5, text: 'Second square blur clip test' },
        ],
        qualityTier: '1080p',
        enable60Fps: false, // Faster CPU test execution while verifying real FFmpeg mux + validation
        enableCaptions: true,
        onProgress: (ev) => {
          progressPercents.push(ev.percent);
        },
      });

      assert.equal(result.totalClips, 2);
      assert.equal(result.transcriptionEngine, 'manual-user');
      assert.ok(progressPercents.some((p) => p === 100), 'Expected 100% completion progress event');

      // Validate Clip 1: 9:16 vertical 1080x1920, ~5s duration, audio preserved
      const clip1Path = result.clips[0].renders['1080p'].filePath;
      assert.ok(fs.existsSync(clip1Path), 'Rendered Clip 1 MP4 must exist');
      const probe1 = await probeVideo(clip1Path);
      assert.equal(probe1.width, 1080);
      assert.equal(probe1.height, 1920);
      assert.ok(Math.abs(probe1.durationSeconds - 5) < 1.5, `Expected ~5s duration, got ${probe1.durationSeconds}`);
      assert.equal(probe1.audioCodec, 'aac', 'Audio stream must be preserved as AAC');

      // Validate Clip 2: 1:1 square 1080x1080 via Fit + Blur filter_complex
      const clip2Path = result.clips[1].renders['1080p'].filePath;
      assert.ok(fs.existsSync(clip2Path), 'Rendered Clip 2 MP4 must exist');
      const probe2 = await probeVideo(clip2Path);
      assert.equal(probe2.width, 1080);
      assert.equal(probe2.height, 1080);
      assert.ok(Math.abs(probe2.durationSeconds - 5) < 1.5, `Expected ~5s duration, got ${probe2.durationSeconds}`);
      assert.equal(probe2.audioCodec, 'aac', 'Audio stream must be preserved on Fit+Blur path');
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  });

  it('AbortSignal cancels active pipeline cleanly before completion', async () => {
    const root = findRepoRoot();
    const samplePath = path.join(root, 'test_source_video.mp4');
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsecut-cancel-'));
    const controller = new AbortController();

    setTimeout(() => controller.abort(), 50);

    try {
      await assert.rejects(
        () =>
          runMediaPipeline({
            projectId: 'test-cancel',
            jobId: 'test-cancel-job',
            sourceFilePath: samplePath,
            outputDirectory: tmpOut,
            selectedDurationSeconds: 15,
            signal: controller.signal,
          }),
        /cancel/i
      );
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  });
});
