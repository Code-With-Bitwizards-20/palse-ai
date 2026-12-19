export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import {
  resolveWorkerEndpoint,
  buildWorkerHeaders,
  workerUnavailableResponse,
  checkPersonalAccessPasscode,
} from '@/lib/workerClient';

export async function POST(request: Request) {
  if (!checkPersonalAccessPasscode(request)) {
    return Response.json({ success: false, error: 'Unauthorized.', code: 'UNAUTHORIZED' }, { status: 401 });
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { success: false, error: 'Invalid JSON payload.', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  const {
    uploadId,
    filename,
    sourceFilePath,
    projectId,
    selectedDurationSeconds = 30,
    clipDurations,
    customClips,
    targetAspectRatio,
    reframeStrategy,
    subtitleThemeId,
    captionStyle,
    qualityTier,
    enable60Fps,
    enableCaptions,
  } = body;

  if (!uploadId || typeof uploadId !== 'string' || !sourceFilePath || typeof sourceFilePath !== 'string') {
    return Response.json(
      { success: false, error: 'Missing required uploadId or sourceFilePath.', code: 'BAD_REQUEST' },
      { status: 400 }
    );
  }

  const worker = resolveWorkerEndpoint();
  if (!worker.url) return workerUnavailableResponse(worker.reason);

  let workerRes: Response;
  try {
    workerRes = await fetch(`${worker.url}/api/jobs`, {
      method: 'POST',
      headers: buildWorkerHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        uploadId,
        sourceFilePath,
        projectId: projectId || uploadId,
        filename,
        selectedDurationSeconds: Number(selectedDurationSeconds) || 30,
        clipDurations,
        customClips,
        targetAspectRatio,
        reframeStrategy,
        subtitleThemeId,
        captionStyle,
        qualityTier,
        enable60Fps,
        enableCaptions,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err: any) {
    return Response.json(
      {
        success: false,
        error: worker.reason || 'Remote worker unavailable for job dispatch.',
        code: 'WORKER_UNAVAILABLE',
        detail: err.message,
      },
      { status: 503 }
    );
  }

  const workerData = await workerRes.json().catch(() => ({}));

  if (!workerRes.ok) {
    return Response.json(
      {
        success: false,
        error: workerData.error || 'Worker rejected the completed upload job.',
        code: workerData.code || 'WORKER_ERROR',
      },
      { status: workerRes.status }
    );
  }

  return Response.json(
    {
      success: true,
      jobId: workerData.jobId || uploadId,
      projectId: projectId || uploadId,
      status: workerData.status || 'queued',
      message: 'Multipart upload completed and processing job queued.',
    },
    { status: 202 }
  );
}
