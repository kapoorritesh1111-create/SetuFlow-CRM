import { getMailOnlyHost } from '@/lib/mail/mail-only-host';
import { NextResponse } from 'next/server';
import { safeAppUrl } from '@/lib/security/url';
import { createClient } from '@/lib/supabase/server';

export async function POST(request: Request) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  const mailHost = getMailOnlyHost(request.headers.get('host'));

  return NextResponse.redirect(
    new URL(mailHost ? '/client-login?next=%2Fmail' : '/login',
      mailHost ? `https://${mailHost}` : safeAppUrl(new URL(request.url).origin)),
    { status: 303 }
  );
}
