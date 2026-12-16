import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkFfmpegAvailable } from './ffmpeg.js';

describe('Media Worker — Live FFmpeg Health Check', () => {
  it('checkFfmpegAvailable verifies live ffmpeg binary on PATH', async () => {
    const result = await checkFfmpegAvailable(5000);
    assert.equal(result.ok, true, `Expected FFmpeg to be available, got: ${JSON.stringify(result)}`);
    assert.ok(result.version && result.version !== 'missing', 'Expected non-empty FFmpeg version');
  });
});
