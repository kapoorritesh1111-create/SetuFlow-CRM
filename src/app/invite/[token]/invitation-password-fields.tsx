'use client';

import { useState } from 'react';
import { PasswordCreationFields } from '@/components/ui/password-creation-fields';
import { passwordValidationError } from '@/lib/security/password-policy';

export default function InvitationPasswordFields() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  return (
    <>
      <PasswordCreationFields prefix="invite" password={password} confirm={confirm} onPassword={setPassword} onConfirm={setConfirm} />
      <button type="submit" disabled={Boolean(passwordValidationError(password, confirm))} className="inline-flex min-h-11 rounded-2xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
        Create password and enter workspace
      </button>
    </>
  );
}
