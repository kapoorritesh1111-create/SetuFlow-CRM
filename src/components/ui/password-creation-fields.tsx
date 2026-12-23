'use client';

import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH, passwordChecks } from '@/lib/security/password-policy';

type Props = {
  prefix: string;
  password: string;
  confirm: string;
  onPassword: (value: string) => void;
  onConfirm: (value: string) => void;
  passwordName?: string;
  confirmName?: string;
  disabled?: boolean;
};

export function PasswordCreationFields({ prefix, password, confirm, onPassword, onConfirm, passwordName = 'password', confirmName = 'confirm', disabled }: Props) {
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const checks = passwordChecks(password, confirm);
  const requirementsId = prefix + '-requirements';
  const confirmationId = prefix + '-match';
  const inputClass = 'mt-1 w-full rounded-ctl border border-slate-300 bg-white py-3 pl-4 pr-14 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500';
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={prefix + '-password'} className="text-sm font-semibold text-slate-800">New password</label>
        <div className="relative">
          <input id={prefix + '-password'} name={passwordName} className={inputClass} type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} maxLength={PASSWORD_MAX_LENGTH} required disabled={disabled} value={password} onChange={e => onPassword(e.target.value)} aria-describedby={requirementsId} />
          <button type="button" className="absolute right-1 top-1/2 -translate-y-1/2 rounded-lg p-3 text-slate-600" aria-label={showPassword ? 'Hide new password' : 'Show new password'} aria-pressed={showPassword} onClick={() => setShowPassword(v => !v)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
        </div>
      </div>
      <div id={requirementsId} className="rounded-ctl bg-slate-50 p-3 text-xs text-slate-700" aria-live="polite">
        <p className="font-semibold">Password requirements</p>
        <ul className="mt-2 space-y-1">
          <li className={checks.minLength ? 'text-emerald-700' : ''}>{checks.minLength ? '✓' : '○'} At least {PASSWORD_MIN_LENGTH} characters</li>
          <li className={checks.maxLength ? 'text-emerald-700' : ''}>{checks.maxLength ? '✓' : '○'} No more than {PASSWORD_MAX_LENGTH} characters</li>
        </ul>
        <p className="mt-2 text-slate-600">Use a unique password or passphrase. We recommend 16+ characters. Weak or compromised passwords may be rejected at submission.</p>
      </div>
      <div>
        <label htmlFor={prefix + '-confirm'} className="text-sm font-semibold text-slate-800">Confirm new password</label>
        <div className="relative">
          <input id={prefix + '-confirm'} name={confirmName} className={inputClass} type={showConfirm ? 'text' : 'password'} autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} maxLength={PASSWORD_MAX_LENGTH} required disabled={disabled} value={confirm} onChange={e => onConfirm(e.target.value)} aria-describedby={confirmationId} aria-invalid={Boolean(confirm) && !checks.matches} />
          <button type="button" className="absolute right-1 top-1/2 -translate-y-1/2 rounded-lg p-3 text-slate-600" aria-label={showConfirm ? 'Hide confirmation password' : 'Show confirmation password'} aria-pressed={showConfirm} onClick={() => setShowConfirm(v => !v)}>{showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}</button>
        </div>
        <p id={confirmationId} aria-live="polite" className={'mt-1 text-xs ' + (checks.matches ? 'text-emerald-700' : confirm ? 'text-red-600' : 'text-slate-600')}>{checks.matches ? '✓ Passwords match' : confirm ? 'Passwords do not match' : 'Enter the same password again.'}</p>
      </div>
    </div>
  );
}
