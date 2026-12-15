import { NextResponse } from 'next/server';
import { readWorkspaceModuleSnapshot } from '@/lib/modules/workspace-module-snapshot.server';
import { getWorkspaceAccess } from '@/lib/workspace/auth';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET() {
  const workspace = await getWorkspaceAccess();
  if (workspace.missingEnv) {
    return NextResponse.json({ enabledModules: [], grants: [], error: 'workspace_unavailable' }, { status: 403, headers });
  }
  if (!workspace.user) {
    return NextResponse.json({ enabledModules: [], grants: [], error: 'sign_in_required' }, { status: 401, headers });
  }
  if (!workspace.organization || !workspace.membership) {
    return NextResponse.json({ enabledModules: [], grants: [], error: 'workspace_unavailable' }, { status: 403, headers });
  }

  const snapshot = await readWorkspaceModuleSnapshot(workspace, 5000);
  if (!snapshot) {
    return NextResponse.json({ enabledModules: [], grants: [], error: 'module_grants_unavailable' }, { status: 503, headers });
  }

  const enabledModules = snapshot.grants.filter((grant) => grant.enabled).map((grant) => grant.module_key);
  return NextResponse.json({ ...snapshot, enabledModules }, { headers });
}
