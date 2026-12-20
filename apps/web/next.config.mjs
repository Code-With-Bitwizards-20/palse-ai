/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  compress: true,
  poweredByHeader: false,
  transpilePackages: ['@shorts/shared', '@shorts/video-config', '@shorts/platform-presets'],
  // Keep heavy server/native packages out of the client bundle
  serverExternalPackages: ['@prisma/client', 'prisma', 'mediabunny', 'mp4-muxer', 'archiver'],
  images: {
    unoptimized: true,
  },
  // Cross-origin isolation enables SharedArrayBuffer, so FFmpeg.wasm can use
  // its multi-thread core (2-4x faster rendering).
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'credentialless' },
        ],
      },
    ];
  },
};

export default nextConfig;
