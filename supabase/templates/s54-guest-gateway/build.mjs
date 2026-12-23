import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
const root=dirname(fileURLToPath(import.meta.url)),[source,out]=process.argv.slice(2);
if(!source||!out)throw Error('Usage: node build.mjs exact-binding.json output.mjs');
const b=JSON.parse(readFileSync(source,'utf8'));
const ids=['eventId','organizationId','ownerId','attemptId','rehearsalId'];
const required=[...ids,'revision','epoch','until','providerOrigin','workspaceProject','workspaceOrigin','workspaceDeployment','workspaceCommit',
 'guestOrigin','guestDeployment','guestCommit','guestEnvironment','guestCustomEnvironmentId','transcriptEnabled','workerSlotPurpose'];
if(!b||Object.keys(b).length!==required.length||!required.every(k=>Object.hasOwn(b,k))||
 !ids.every(k=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(b[k]))||
 b.revision!==1||b.epoch!==1||!Number.isSafeInteger(b.until)||b.until<=Date.now()||b.until-Date.now()>48*3600000||
 b.workspaceProject!=='prj_j3kkTnBcjXKyLLEw9IEMXBfVzfFG'||!/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(b.workspaceOrigin)||
 !/^https:\/\/setu-meet-guest-[a-z0-9-]+\.vercel\.app$/.test(b.guestOrigin)||b.workspaceOrigin===b.guestOrigin||
 !/^dpl_[A-Za-z0-9]{15,40}$/.test(b.workspaceDeployment)||!/^dpl_[A-Za-z0-9]{15,40}$/.test(b.guestDeployment)||
 b.workspaceDeployment===b.guestDeployment||!/^([a-f0-9]{40})$/.test(b.workspaceCommit)||!/^([a-f0-9]{40})$/.test(b.guestCommit)||
 !/^wss:\/\/[a-z0-9][a-z0-9-]*\.livekit\.cloud$/.test(b.providerOrigin)||
 b.guestEnvironment!=='guest-rehearsal'||b.guestCustomEnvironmentId!=='env_v1nfqe9Y8oGso9mzCD9HL4aJDhzb'||
 typeof b.transcriptEnabled!=='boolean'||b.workerSlotPurpose!=='build-default-preview-v1')throw Error('Binding does not match exact preview policy.');
const r=await build({entryPoints:[resolve(root,'edge-entry.mjs')],bundle:true,platform:'neutral',format:'esm',write:false,
 define:{__SETU_CRM_BINDING__:JSON.stringify(b)},external:['npm:*','node:*'],
 plugins:[{name:'deno-livekit-import',setup(build){build.onResolve({filter:/^livekit-server-sdk$/},()=>({path:'npm:livekit-server-sdk@2.20.2',external:true}));}}]});
writeFileSync(out,r.outputFiles[0].text,{mode:0o600});
