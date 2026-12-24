import {cpSync,mkdirSync,realpathSync,existsSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
/** Materialize review candidate only into a fresh local directory. This is not
 * a deployment or repository push. Existing guest project must explicitly
 * review the copied paths. */
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../../..');
const src=resolve(dirname(fileURLToPath(import.meta.url)),'guest-app');
const target=process.argv[2]?resolve(process.argv[2]):'';
if(!target||existsSync(target))throw Error('Requires a fresh local candidate directory');
mkdirSync(target,{recursive:true});cpSync(src,target,{recursive:true});
const copies=[
 'app/design-tokens.css',
 'components/workspace/multi-meet-room.tsx','components/workspace/multi-meet-capture-port.ts',
 'lib/workspace/meet-recovery/external-guest-media.ts','lib/workspace/meet-recovery/livekit-transport.ts',
 'lib/workspace/meet-recovery/organizer-transcript-capture.ts','lib/workspace/meet-recovery/organizer-capture-shapes.ts',
 'lib/workspace/meet-recovery/transcript-private-publisher.ts','lib/workspace/meet-recovery/call-controls.ts',
 'lib/workspace/meet-recovery/meet-name.ts','lib/workspace/meet-recovery/room-activity.ts','lib/workspace/meet-recovery/meeting-interactions.ts'
];
for(const path of copies){const dest=join(target,path);mkdirSync(dirname(dest),{recursive:true});cpSync(join(repo,'src',path),dest);}
console.log('Guest source candidate ready; no provider config, secrets or deployment included.');
