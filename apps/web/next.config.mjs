import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// Path to the browser entry so webpack does not pick the Node entry, which
// expects a dist folder that webpack cannot bundle.
const ytDlpBrowserEntry = path.join(
  path.dirname(require.resolve('@project516/yt-dlp-wasm/package.json')),
  'src/browser.mjs'
);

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
  webpack: (config) => {
    config.resolve.alias = {
      ...(config.resolve.alias || {}),
      '@project516/yt-dlp-wasm$': ytDlpBrowserEntry,
    };
    return config;
  },
};

export default nextConfig;
