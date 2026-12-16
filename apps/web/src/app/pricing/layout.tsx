import { getNoIndexMetadata } from '@/lib/seo';
export const metadata = getNoIndexMetadata('Free Access');
export default function Layout({ children }: { children: React.ReactNode }) { return <>{children}</>; }
