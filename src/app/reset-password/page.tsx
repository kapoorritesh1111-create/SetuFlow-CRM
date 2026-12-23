import { Suspense } from "react";
import ResetPasswordClient from "./reset-password-client";
import RecoveryCodeForm from "./recovery-code-form";

export const dynamic = 'force-dynamic';

export default function ResetPasswordPage({ searchParams }: { searchParams?: { mode?: string; reason?: string } }) {
  if (searchParams?.mode === "recovery") return <RecoveryCodeForm invalidLink={searchParams.reason === "invalid_link"} />;
  return (
    <Suspense fallback={<ResetPasswordLoading />}>
      <ResetPasswordClient />
    </Suspense>
  );
}

function ResetPasswordLoading() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-neutral-50 px-4">
      <div className="w-full max-w-md rounded-2xl border bg-white p-6 shadow-sm">
        <p className="text-sm text-neutral-600">Loading reset password page...</p>
      </div>
    </main>
  );
}
