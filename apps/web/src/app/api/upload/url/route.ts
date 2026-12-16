export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { resolveAndValidateSource } from '@/lib/sourceAdapters';
import { prisma } from '@/lib/prisma';
import {
  resolveWorkerEndpoint,
  buildWorkerHeaders,
  workerUnavailableResponse,
  checkRateLimit,
  checkPersonalAccessPasscode,
} from '@/lib/workerClient';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const url = (searchParams.get('url') || '').trim();
  const mode = (searchParams.get('mode') || 'validate').trim();

  if (mode !== 'validate') {
    return Response.json(
      { success: false, error: 'GET only supports mode=validate. Use POST for mode=enqueue.', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }
  if (!url) {
    return Response.json(
      { success: false, error: 'Missing query parameter: url', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  const validation = await resolveAndValidateSource(url, 'validate');
  return Response.json(
    {
      success: validation.allowed,
      allowed: validation.allowed,
      valid: validation.valid,
      validatedOnly: true,
      provider: validation.provider,
      code: validation.code,
      urlSource: validation.allowed ? validation.url : undefined,
      originalName: validation.allowed
        ? new URL(validation.url).pathname.split('/').pop() || 'remote-video.mp4'
        : undefined,
      sizeBytes: validation.sizeBytes ?? undefined,
      contentType: validation.contentType,
      message: validation.message,
      guidance: validation.guidance,
      videoId: validation.videoId,
      title: validation.title,
      author: validation.author,
      thumbnailUrl: validation.thumbnailUrl,
      directUploadRecommended: validation.directUploadRecommended ?? false,
    },
    { status: 200 }
  );
}

export async function POST(request: Request) {
  if (!checkPersonalAccessPasscode(request)) {
    return Response.json({ success: false, error: 'Unauthorized access passcode.', code: 'UNAUTHORIZED' }, { status: 401 });
  }

  const rl = checkRateLimit(request, 'url-import', 30, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { success: false, error: 'Rate limit exceeded. Try again shortly.', code: 'RATE_LIMITED' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds ?? 60) } }
    );
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { success: false, error: 'Invalid JSON body.', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  const {
    url,
    mode = 'enqueue', // 'validate' (Studio options preview) | 'enqueue' (direct job submission)
    projectId,
    selectedDurationSeconds = 30,
    clipDurations,
    targetAspectRatio = '9:16',
    subtitleThemeId = 'creator',
    remainderStrategy = 'ignore',
    reframeStrategy = 'ai-smart-crop',
    qualityTier = '1080p',
    enable60Fps = true,
  } = body;

  if (mode !== 'validate' && mode !== 'enqueue') {
    return Response.json(
      { success: false, error: 'Invalid mode. Expected "validate" or "enqueue".', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  if (!url || typeof url !== 'string' || !url.trim()) {
    return Response.json(
      { success: false, error: 'Missing or empty field: url', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  // Modular source adapter resolution & SSRF validation (never calls worker for rejected URLs)
  const validation = await resolveAndValidateSource(url.trim(), mode);

  if (!validation.allowed) {
    // In validate mode, return HTTP 200 with allowed: false so clients can branch
    // cleanly into the official YouTube Timestamp Studio without a console 422 error.
    if (mode === 'validate') {
      return Response.json(
        {
          success: false,
          allowed: false,
          valid: validation.valid,
          validatedOnly: true,
          provider: validation.provider,
          code: validation.code,
          message: validation.message,
          guidance: validation.guidance,
          videoId: validation.videoId,
          title: validation.title,
          author: validation.author,
          thumbnailUrl: validation.thumbnailUrl,
          directUploadRecommended: validation.directUploadRecommended ?? false,
        },
        { status: 200 }
      );
    }

    const statusCode = validation.code === 'SSRF_BLOCKED' || validation.code === 'INVALID_URL' ? 400 : 422;
    return Response.json(
      {
        success: false,
        allowed: false,
        valid: validation.valid,
        provider: validation.provider,
        code: validation.code,
        message: validation.message,
        guidance: validation.guidance,
        videoId: validation.videoId,
        title: validation.title,
        author: validation.author,
        thumbnailUrl: validation.thumbnailUrl,
        directUploadRecommended: validation.directUploadRecommended ?? false,
      },
      { status: statusCode }
    );
  }

  const resolvedUrl = validation.url || url.trim();

  // Validate-only mode lets Studio collect multi-duration / aspect / caption settings before queuing
  if (mode === 'validate') {
    return Response.json(
      {
        success: true,
        valid: true,
        validatedOnly: true,
        urlSource: resolvedUrl,
        originalName: new URL(resolvedUrl).pathname.split('/').pop() || 'remote-video.mp4',
        sizeBytes: validation.sizeBytes ?? undefined,
        contentType: validation.contentType,
        provider: validation.provider,
      },
      { status: 200 }
    );
  }

  const worker = resolveWorkerEndpoint();
  if (!worker.url) {
    return workerUnavailableResponse(worker.reason);
  }

  // Verify worker health before creating DB project or enqueueing a remote job
  try {
    const healthRes = await fetch(`${worker.url}/health`, {
      method: 'GET',
      headers: buildWorkerHeaders(),
      signal: AbortSignal.timeout(4000),
    });
    if (!healthRes.ok) {
      return workerUnavailableResponse(
        healthRes.status === 401 || healthRes.status === 403
          ? 'WORKER_SECRET mismatch between Next.js and media worker.'
          : 'Remote media worker failed its health check.'
      );
    }
  } catch {
    return workerUnavailableResponse(worker.reason || 'Remote media worker is offline.');
  }

  // Direct media is verified. Persist project record in DB if available.
  let targetProjectId = projectId;
  if (!targetProjectId) {
    try {
      let user = await prisma.user.findFirst();
      if (!user) {
        user = await prisma.user.create({
          data: {
            email: 'creator@pulsecut.ai',
            name: 'PulseCut Creator',
            planTier: 'PRO_CREATOR',
          },
        });
      }

      const project = await prisma.project.create({
        data: {
          userId: user.id,
          title: `Imported: ${new URL(url.trim()).pathname.split('/').pop() || 'Remote Video'}`,
          selectedDuration: Number(selectedDurationSeconds) || 30,
          targetAspectRatio,
          subtitleThemeId,
          remainderStrategy,
          reframeStrategy,
          qualityTier,
          enable60Fps: Boolean(enable60Fps),
          status: 'PROCESSING',
        },
      });
      targetProjectId = project.id;
    } catch (dbErr) {
      console.warn('[Upload URL] Database persist warning:', dbErr);
      targetProjectId = crypto.randomUUID();
    }
  }

  let workerRes: Response;
  try {
    workerRes = await fetch(`${worker.url}/api/jobs`, {
      method: 'POST',
      headers: buildWorkerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        urlSource: resolvedUrl,
        projectId: targetProjectId,
        selectedDurationSeconds: Number(selectedDurationSeconds) || 30,
        clipDurations: Array.isArray(clipDurations) ? clipDurations : undefined,
        targetAspectRatio,
        subtitleThemeId,
        remainderStrategy,
        reframeStrategy,
        qualityTier,
        enable60Fps,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err: any) {
    return workerUnavailableResponse(worker.reason || err?.message);
  }

  if (!workerRes.ok) {
    const errorText = await workerRes.text().catch(() => '');
    const isAuth = workerRes.status === 401 || workerRes.status === 403;
    return Response.json(
      {
        success: false,
        error: isAuth
          ? 'Worker authentication failed (check WORKER_SECRET).'
          : 'Worker rejected the URL processing job.',
        code: isAuth ? 'UNAUTHORIZED' : 'WORKER_ERROR',
        detail: errorText,
      },
      { status: workerRes.status }
    );
  }

  const workerData = await workerRes.json().catch(() => ({}));

  return Response.json(
    {
      success: true,
      jobId: workerData.jobId,
      projectId: targetProjectId,
      status: workerData.status || 'queued',
      message: 'Video import job queued successfully on cloud worker.',
      metadata: {
        url: url.trim(),
        provider: validation.provider,
        contentType: validation.contentType,
        sizeBytes: validation.sizeBytes,
      },
    },
    { status: 202 }
  );
}
