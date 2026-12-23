import {createHmac,timingSafeEqual} from 'node:crypto';
import {Buffer} from 'node:buffer';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const room=/^setu-xcv-[a-f0-9]{40}$/;
const sid=/^RM_[A-Za-z0-9]{3,96}$/;
const compact=/^[A-Za-z0-9_-]{1,1500}\.[A-Za-z0-9_-]{43}$/;
const purpose='setu-managed-transcript-preview-v1';
export type PreviewDispatchCapability=Readonly<{
  eventId:string;
  organizationId:string;
  attemptId:string;
  epoch:number;
  roomName:string;
  roomSid:string;
  expiresAt:number;
}>;
const fields=['eventId','organizationId','attemptId','epoch','roomName','roomSid','expiresAt'];
function valid(value:unknown,now:number):value is PreviewDispatchCapability{
  if(!value||typeof value!=='object'||Array.isArray(value)||
    Object.keys(value).length!==fields.length||!fields.every(k=>Object.hasOwn(value,k)))return false;
  const x=value as PreviewDispatchCapability;
  return [x.eventId,x.organizationId,x.attemptId].every(i=>typeof i==='string'&&uuid.test(i))&&
    typeof x.roomName==='string'&&room.test(x.roomName)&&typeof x.roomSid==='string'&&sid.test(x.roomSid)&&
    Number.isSafeInteger(x.epoch)&&x.epoch>=1&&Number.isSafeInteger(x.expiresAt)&&
    x.expiresAt>now&&x.expiresAt-now<=90_000;
}
/** Domain-separated HMAC using the existing server-only provider secret.
 * The worker receives an opaque short-lived capability, never the signing secret.
 * A valid signature is NOT an authorization to capture: the callback must
 * atomically claim the corresponding durable reservation and recheck the room. */
export function previewDispatchCapabilities(secret:string,now=Date.now){
  if(typeof secret!=='string'||secret.length<20)return null;
  const sign=(encoded:string)=>createHmac('sha256',secret).update(purpose+'\0'+encoded).digest();
  return {
    issue(scope:PreviewDispatchCapability){
      if(!valid(scope,now()))return null;
      const encoded=Buffer.from(JSON.stringify(scope),'utf8').toString('base64url');
      return encoded.length<=1500?encoded+'.'+sign(encoded).toString('base64url'):null;
    },
    verify(token:unknown,finishOnly=false):PreviewDispatchCapability|null{
      if(typeof token!=='string'||!compact.test(token))return null;
      try{
        const [encoded,signature]=token.split('.');
        const bytes=Buffer.from(signature,'base64url'),expected=sign(encoded);
        if(bytes.length!==expected.length||bytes.toString('base64url')!==signature||!timingSafeEqual(bytes,expected))return null;
        const raw=Buffer.from(encoded,'base64url');
        if(raw.toString('base64url')!==encoded)return null;
        const value=JSON.parse(raw.toString('utf8'));
        const at=now();
        // Finalization only; caller must additionally verify stopped run + revision
        // and the durable finish deadline. Never use this grace for media access.
        const grace=finishOnly&&Number.isSafeInteger(value?.expiresAt)&&value.expiresAt<=at&&at-value.expiresAt<30_000;
        return valid(value,grace?value.expiresAt-1:at)?value:null;
      }catch{return null;}
    },
  };
}
