import { getNoIndexMetadata } from '@/lib/seo';
export const metadata = getNoIndexMetadata('Shorts Editor Redirect');
export default function Layout({ children }: { children: React.ReactNode }) { return <>{children}</>; }
