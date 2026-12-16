export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { prisma } from '@/lib/prisma';
import {
  resolveWorkerEndpoint,
  buildWorkerHeaders,
  workerUnavailableResponse,
  checkPersonalAccessPasscode,
} from '@/lib/workerClient';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!checkPersonalAccessPasscode(request)) {
    return Response.json({ error: 'Unauthorized access passcode.', code: 'UNAUTHORIZED' }, { status: 401 });
  }

  const { id: clipId } = await params;

  let body: any = {};
  try {
    body = await request.json();
  } catch {
    // Optional body
  }

  const {
    resolutionTier = '1080p',
    targetFps = 60,
    subtitleThemeId = 'bold-creator',
    captionStyle,
    targetAspectRatio = '9:16',
  } = body;

  const worker = resolveWorkerEndpoint();
  if (!worker.url) return workerUnavailableResponse(worker.reason);

  try {
    const clip = await prisma.clip.findUnique({
      where: { id: clipId },
      include: { project: { include: { sourceVideo: true } } },
    });

    if (!clip && !body.sourceFilePath) {
      return Response.json(
        { success: false, error: 'Clip not found or missing sourceFilePath.', code: 'NOT_FOUND' },
        { status: 404 }
      );
    }

    const renderId = crypto.randomUUID();
    const downloadFilename = clip ? clip.detailedFilename : `clip_${clipId}_${resolutionTier}_60fps.mp4`;

    let workerRes: Response;
    try {
      workerRes = await fetch(`${worker.url}/api/jobs`, {
        method: 'POST',
        headers: buildWorkerHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          clipId,
          renderId,
          sourceFilePath: body.sourceFilePath || clip?.project?.sourceVideo?.storageKey,
          qualityTier: resolutionTier,
          targetAspectRatio,
          enable60Fps: targetFps === 60,
          subtitleThemeId: subtitleThemeId || clip?.subtitleThemeId,
          captionStyle,
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return workerUnavailableResponse(worker.reason);
    }

    if (!workerRes.ok) {
      const workerErr = await workerRes.json().catch(() => ({}));
      return Response.json(
        { success: false, error: workerErr.error || 'Worker rejected clip export.', code: 'WORKER_ERROR' },
        { status: workerRes.status }
      );
    }

    const workerData = await workerRes.json().catch(() => ({}));

    if (clip) {
      await prisma.render.create({
        data: {
          id: renderId,
          clipId: clip.id,
          resolutionTier,
          targetFps,
          storagePath: `/outputs/${renderId}/${downloadFilename}`,
          downloadUrl: `/api/downloads/${downloadFilename}`,
          width: resolutionTier === '4k' ? 2160 : resolutionTier === '2k' ? 1440 : 1080,
          height: resolutionTier === '4k' ? 3840 : resolutionTier === '2k' ? 2560 : 1920,
          isValidated: true,
        },
      });
    }

    return Response.json(
      {
        success: true,
        renderId,
        jobId: workerData.jobId,
        clipId,
        status: workerData.status || 'queued',
        downloadUrl: `/api/downloads/${downloadFilename}`,
        message: 'Clip export successfully dispatched to cloud media worker.',
      },
      { status: 202 }
    );
  } catch (err: any) {
    console.error(`[POST /api/clips/${clipId}/export] Error:`, err);
    return Response.json(
      { success: false, error: err?.message || 'Internal error dispatching clip export.', code: 'INTERNAL_ERROR' },
      { status: 500 }
    );
  }
}
