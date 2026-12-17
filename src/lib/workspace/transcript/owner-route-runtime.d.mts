import type { getCurrentWorkspace } from '../auth';
import type { createAdminSupabaseClient } from '../../supabase/admin';
import type { getAiProvider } from '../../ai/provider';

export function makeWorkspaceTranscriptOwnerPost(dependencies: {
  getCurrentWorkspace: typeof getCurrentWorkspace;
  createAdminSupabaseClient: typeof createAdminSupabaseClient;
  getAiProvider: typeof getAiProvider;
  verifyPilotSession: (userId: string) => Promise<boolean>;
  env: NodeJS.ProcessEnv;
  clock?: () => number;
}): (request: Request) => Promise<Response>;

export function verifyPreview(env: NodeJS.ProcessEnv, url: URL, now: number): boolean;
