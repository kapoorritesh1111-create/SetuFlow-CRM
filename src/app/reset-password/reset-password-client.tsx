"use client";

import { FormEvent, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { PasswordCreationFields } from "@/components/ui/password-creation-fields";
import { passwordValidationError } from "@/lib/security/password-policy";

function safeNextPath(value: string | null) {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/login';
  return value;
}

export default function ResetPasswordClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);

  const [newSecret, setNewSecret] = useState("");
  const [confirmSecret, setConfirmSecret] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const next = safeNextPath(searchParams.get("next"));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);

    const validationError = passwordValidationError(newSecret, confirmSecret);
    if (validationError) {
      setError(validationError);
      return;
    }

    setSubmitting(true);

    try {
      const { error: updateError } = await supabase.auth.updateUser({
        password: newSecret,
      });

      if (updateError) {
        setError(updateError.message);
        return;
      }

      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token ?? null;
      const completeResponse = await fetch('/api/auth/reset-password/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
      });

      if (!completeResponse.ok) {
        const payload = await completeResponse.json().catch(() => null) as { error?: string } | null;
        setError(payload?.error ?? 'Your credential was updated, but the recovery session could not be closed. Please sign out before continuing.');
        return;
      }

      await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
      setNewSecret("");
      setConfirmSecret("");
      setMessage("Your account credential has been updated. Please sign in again.");

      setTimeout(() => {
        router.replace(next);
      }, 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to complete account recovery.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-neutral-50 px-4">
      <div className="w-full max-w-md rounded-2xl border bg-white p-6 shadow-sm">
        <div className="mb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-blue-700">
            SETU FLOW
          </p>
          <h1 className="mt-3 text-3xl font-semibold text-neutral-900">
            Set account access
          </h1>
          <p className="mt-2 text-sm text-neutral-600">
            For your security, enter and confirm a new account credential before continuing to the workspace.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" autoComplete="off">
          <PasswordCreationFields prefix="setup" password={newSecret} confirm={confirmSecret}
            onPassword={setNewSecret} onConfirm={setConfirmSecret} disabled={submitting}
            passwordName="newSecret" confirmName="confirmSecret" />

          {error ? (
            <p className="text-sm text-red-600">{error}</p>
          ) : null}

          {message ? (
            <p className="text-sm text-green-600">{message}</p>
          ) : null}

          <button
            type="submit"
            disabled={submitting || Boolean(passwordValidationError(newSecret, confirmSecret))}
            className="w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white disabled:opacity-60"
          >
            {submitting ? "Updating access..." : "Set account access"}
          </button>
        </form>
      </div>
    </main>
  );
}
