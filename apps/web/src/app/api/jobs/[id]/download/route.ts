export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import archiver from 'archiver';
import { PassThrough } from 'node:stream';
import {
  resolveWorkerEndpoint,
  buildWorkerHeaders,
  workerUnavailableResponse,
} from '@/lib/workerClient';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const worker = resolveWorkerEndpoint();
  if (!worker.url) return workerUnavailableResponse(worker.reason);

  let jobRes: Response;
  try {
    jobRes = await fetch(`${worker.url}/api/jobs/${encodeURIComponent(id)}`, {
      headers: buildWorkerHeaders(),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return workerUnavailableResponse(worker.reason);
  }

  if (!jobRes.ok) {
    return Response.json({ error: 'Job not found.', code: 'NOT_FOUND' }, { status: jobRes.status });
  }

  const jobData: any = await jobRes.json();
  const clips: any[] = Array.isArray(jobData.clips) ? jobData.clips : [];

  if (clips.length === 0) {
    return Response.json({ error: 'No rendered clips available for download.', code: 'EMPTY' }, { status: 404 });
  }

  const archive = archiver('zip', { zlib: { level: 1 } }); // Fast zip since MP4s are already compressed
  const passThrough = new PassThrough();
  archive.pipe(passThrough);

  // Append all MP4 and SRT files sequentially in an async IIFE
  (async () => {
    try {
      for (const clip of clips) {
        const filesToInclude = [clip.mp4File || clip.detailedFilename, clip.srtFile].filter(Boolean);
        for (const fname of filesToInclude) {
          try {
            const fileRes = await fetch(`${worker.url}/api/downloads/${encodeURIComponent(fname)}`, {
              headers: buildWorkerHeaders(),
            });
            if (fileRes.ok && fileRes.body) {
              const arrayBuf = await fileRes.arrayBuffer();
              archive.append(Buffer.from(arrayBuf), { name: fname });
            }
          } catch {
            // Skip unreachable individual artifact cleanly
          }
        }
      }
      await archive.finalize();
    } catch (err) {
      archive.abort();
      passThrough.destroy(err as Error);
    }
  })();

  const webStream = new ReadableStream({
    start(controller) {
      passThrough.on('data', (chunk) => controller.enqueue(chunk));
      passThrough.on('end', () => controller.close());
      passThrough.on('error', (err) => controller.error(err));
    },
    cancel() {
      archive.abort();
      passThrough.destroy();
    },
  });

  return new Response(webStream, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="pulsecut-clips-${id.slice(0, 8)}.zip"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
