'use client';

import Link from 'next/link';
import { useState } from 'react';
import { requestPasswordReset } from '@/features/auth/server/actions';
import { resetPasswordWithCode } from '@/features/auth/server/password-recovery-action';

export default function RecoveryCodeForm({ invalidLink = false }: { invalidLink?: boolean }) {
  const [email, setEmail] = useState('');
  const [notice, setNotice] = useState(invalidLink ? 'This link could not be verified. If you are resetting your password, request a fresh code. If this was a new-account invitation, ask your administrator to resend it.' : '');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const inputClass = 'mt-1 w-full rounded-ctl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500';
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 px-4 py-10">
      <section className="w-full max-w-md rounded-panel border border-slate-200 bg-white p-6 shadow-sm sm:p-8" aria-labelledby="recovery-title">
        <p className="text-xs font-semibold uppercase text-brand-700">SETU Flow</p>
        <h1 id="recovery-title" className="mt-2 text-2xl font-semibold text-slate-900">Reset your password</h1>
        {done ? <div role="status" className="mt-5 space-y-4">
          <p className="text-sm text-success-fg">{notice}</p>
          <Link className="block rounded-ctl bg-brand-700 py-3 text-center text-sm font-semibold text-white" href="/client-login">Back to sign in</Link>
        </div> : <>
          <p className="mt-2 text-sm leading-6 text-slate-600">Use the security code sent to your registered email. You can finish on any device or browser.</p>
          {notice && <p role="status" className="mt-4 rounded-ctl bg-slate-100 p-3 text-sm text-slate-700">{notice}</p>}
          {error && <p role="alert" className="mt-4 text-sm text-danger-fg">{error}</p>}
          <form className="mt-5 space-y-4" onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            setError('');
            setNotice('');
            setPending(true);
            void (async () => {
              try {
                const result = await resetPasswordWithCode({
                  email, code: String(form.get('code') ?? ''),
                  password: String(form.get('password') ?? ''), confirm: String(form.get('confirm') ?? ''),
                });
                if ('error' in result) setError(result.error);
                else { setNotice(result.success); setDone(true); }
              } catch { setError('Unable to complete recovery. Please try again.'); }
              finally { setPending(false); }
            })();
          }}>
            <div><label htmlFor="recovery-email" className="text-sm font-semibold text-slate-800">Registered email</label>
              <input id="recovery-email" className={inputClass} type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} />
            </div>
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="recovery-code" className="text-sm font-semibold text-slate-800">Security code</label>
              <button type="button" className="text-sm font-semibold text-brand-700 disabled:opacity-50" disabled={pending || !email.trim()} onClick={() => {
                setError(''); setNotice('');
                setPending(true);
            void (async () => {
                  try {
                    const result = await requestPasswordReset(email);
                    if (result?.error) setError(result.error);
                    else setNotice('If your email is registered, reset instructions will arrive shortly. Use the newest email.');
                  } catch { setError('Unable to request reset instructions. Please try again.'); }
                  finally { setPending(false); }
                })();
              }}>Request new code</button>
            </div>
            <input id="recovery-code" name="code" className={inputClass} type="text" inputMode="numeric" pattern="[0-9]{6,10}" maxLength={10} autoComplete="one-time-code" required />
            <div><label htmlFor="recovery-password" className="text-sm font-semibold text-slate-800">New password</label>
              <input id="recovery-password" name="password" className={inputClass} type="password" minLength={8} maxLength={128} autoComplete="new-password" required />
            </div>
            <div><label htmlFor="recovery-confirm" className="text-sm font-semibold text-slate-800">Confirm new password</label>
              <input id="recovery-confirm" name="confirm" className={inputClass} type="password" minLength={8} maxLength={128} autoComplete="new-password" required />
            </div>
            <button disabled={pending} type="submit" className="w-full rounded-ctl bg-brand-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">{pending ? 'Please wait…' : 'Reset password'}</button>
          </form>
          <Link href="/client-login" className="mt-5 block text-center text-sm font-semibold text-brand-700">Back to sign in</Link>
        </>}
      </section>
    </main>
  );
}
