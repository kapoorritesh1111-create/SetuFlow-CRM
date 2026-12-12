import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import { getMailOnlyHost } from '@/lib/mail/mail-only-host';
import { SETU_MAIL_APP_METADATA } from '@/lib/setu-mail-app-metadata';

export function generateMetadata() {
  return getMailOnlyHost(headers().get('host'))
    ? { ...SETU_MAIL_APP_METADATA, manifest: '/setu-mail-only-manifest.webmanifest', robots: { index: false, follow: false } }
    : SETU_MAIL_APP_METADATA;
}

export default function MailRouteLayout({ children }: { children: ReactNode }) {
  return children;
}
