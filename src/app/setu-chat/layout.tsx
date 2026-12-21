import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: { absolute: 'SETU Chat' },
  description: 'Private conversations for the Stark Packmate team.',
  manifest: '/setu-chat/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'SETU Chat', statusBarStyle: 'default' },
  icons: { icon: '/setu-chat/icon-192.png', apple: '/setu-chat/icon-180.png' },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: '#0b2e4a', viewportFit: 'cover' };

export default function SetuChatLayout({ children }: { children: React.ReactNode }) {
  return children;
}
