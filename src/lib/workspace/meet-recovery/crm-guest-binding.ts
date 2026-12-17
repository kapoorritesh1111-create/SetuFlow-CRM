const deploy=/^dpl_[A-Za-z0-9]{15,40}$/;
const sha=/^[a-f0-9]{40}$/;
type Scope={workspaceOrigin:string;guestOrigin:string};

// Compare the receipt from the signed same-room gateway with the local
// immutable CRM preview and exact guest-only preview; never accept a host alias.
export function verifiedCrmGuestBinding(room:unknown,scope:Scope,env:NodeJS.ProcessEnv) {
  if(!room||typeof room!=='object'||!('crmBinding' in room)||!room.crmBinding||typeof room.crmBinding!=='object')return false;
  const r=room.crmBinding as Record<string,unknown>;
  const d=env.VERCEL_DEPLOYMENT_ID??'',c=env.VERCEL_GIT_COMMIT_SHA??'';
  const gd=env.SETU_WORKSPACE_GUEST_DEPLOYMENT_ID??'',gc=env.SETU_WORKSPACE_GUEST_COMMIT_SHA??'';
  return deploy.test(d)&&deploy.test(gd)&&d!==gd&&sha.test(c)&&sha.test(gc)&&
    r.workspaceProject==='prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG'&&r.workspaceOrigin===scope.workspaceOrigin&&
    r.guestOrigin===scope.guestOrigin&&r.workspaceDeployment===d&&r.workspaceCommit===c&&r.guestDeployment===gd&&r.guestCommit===gc;
}
