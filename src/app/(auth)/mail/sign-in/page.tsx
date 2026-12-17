import Image from 'next/image';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { LoginForm } from '@/features/auth/components/login-form';
import { hasSupabaseEnv } from '@/lib/env';
import { mailLoginDestination, previewSignInEntry } from '@/lib/workspace/transcript/preview-sign-in.mjs';

export const dynamic='force-dynamic';
export const metadata={title:'Sign in to SETU Mail',robots:{index:false,follow:false}};
export default function MailPreviewSignIn(){
  if(!previewSignInEntry(process.env,headers().get('host')))notFound();
  return (
    <main className="grid min-h-screen place-items-center bg-surface-app px-5 py-10">
      <section className="w-full max-w-md rounded-panel border border-line bg-surface-1 p-6 shadow-card sm:p-8" aria-labelledby="mail-preview-sign-in-title">
        <Image src="/icons/setu-mail.svg" alt="" width={42} height={42}/>
        <h1 id="mail-preview-sign-in-title" className="mb-2 mt-4 text-2xl font-bold text-content-primary">Sign in to SETU Mail</h1>
        <p className="mb-6 text-sm text-content-secondary">Use your existing SETU account to open your mailbox.</p>
        {hasSupabaseEnv ? <LoginForm next={mailLoginDestination}/> : <p role="status">Mail sign-in is not configured.</p>}
      </section>
    </main>
  );
}
