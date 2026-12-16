import { MetadataRoute } from 'next';
import { PLATFORM_PRESETS } from '@shorts/platform-presets';
import { APP_CONFIG } from '@/config/app';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = APP_CONFIG.url || 'https://palse-ai-by-code-with-bitwizards.vercel.app';
  const lastModified = new Date();

  const staticPages = [
    '',
    '/studio',
    '/video-to-shorts',
    '/ai-clipping',
    '/ai-captions',
    '/captions',
    '/smart-reframe',
    '/features',
    '/platforms',
    '/privacy',
    '/about',
    '/contact',
    '/terms',
  ].map((route) => ({
    url: `${baseUrl}${route}`,
    lastModified,
    changeFrequency: 'weekly' as const,
    priority: route === '' || route === '/studio' ? 1.0 : 0.8,
  }));

  const platformPages = Object.keys(PLATFORM_PRESETS).map((slug) => ({
    url: `${baseUrl}/platforms/${slug}`,
    lastModified,
    changeFrequency: 'weekly' as const,
    priority: 0.85,
  }));

  return [...staticPages, ...platformPages];
}
