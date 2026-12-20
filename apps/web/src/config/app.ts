/**
 * Central Application Configuration for PulseCut Local AI.
 * Allows brand name, tagline, URLs, and feature flags to be easily updated across the application.
 */

export const APP_CONFIG = {
  name: 'PulseCut AI — Intelligent Clipping Studio',
  shortName: 'PulseCut AI',
  tagline: 'Intelligent AI Clipping Studio for Creators & Gamers',
  description:
    'Browser-based video clipping studio. Use a YouTube link or a local file, render with FFmpeg.wasm in your browser, then download platform-ready Shorts. Zero backend, zero API keys.',
  url: 'https://palse-ai-by-code-with-bitwizards.vercel.app',
  ogImage: '/brand/og-image.png',
  version: '2.5.0',
  author: 'Code With Bitwizards',
  developerUrl: 'https://code-with-bitwizards.vercel.app/',
  privacyGuarantee: 'Private by design — your videos stay on your device and are processed in your browser with FFmpeg.wasm.',
  navigation: {
    main: [
      { label: 'Studio Editor', href: '/studio' },
      { label: 'AI Clipping', href: '/ai-clipping' },
      { label: 'AI Captions', href: '/ai-captions' },
      { label: 'Smart Reframe', href: '/smart-reframe' },
      { label: 'Features', href: '/features' },
      { label: 'Platforms', href: '/platforms' },
      { label: 'Privacy', href: '/privacy' },
      { label: 'About', href: '/about' },
    ],
  },
  social: {
    github: 'https://github.com/Code-With-Bitwizards-20/palse-ai',
    developer: 'https://code-with-bitwizards.vercel.app/',
    twitter: 'https://x.com/pulsecut_ai',
  },
} as const;

export type AppConfig = typeof APP_CONFIG;
