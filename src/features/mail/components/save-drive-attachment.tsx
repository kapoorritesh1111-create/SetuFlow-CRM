'use client';
import { useState } from 'react';
import { HardDrive } from 'lucide-react';
import type { MailAttachment } from '../lib/organizer-client';

const supported = new Set(['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/csv','text/plain','image/png','image/jpeg','image/webp']);
export function SaveDriveAttachment({attachment,mailboxId,enabled,onNotice}:{attachment:MailAttachment;mailboxId?:string;enabled:boolean;onNotice:(message:string)=>void}){
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<{message:string;ok:boolean}|null>(null);
  // List previews don't contain scan provenance. Only verified details get the button.
  if(!enabled||!mailboxId||attachment.security_status!=='clean'||attachment.scan_provider!=='cloudmersive'||
    !supported.has(attachment.content_type??'')||!attachment.size_bytes||attachment.size_bytes>20*1024*1024)return null;
  async function save(){
    setBusy(true);setResult(null);try{
      const res=await fetch('/api/workspace/drive/library',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'copy-mail',attachmentId:attachment.id,mailboxId})});
      const value=await res.json().catch(()=>({}));if(!res.ok)throw Error(value.error||'Unable to save this attachment.');
      const message=value.status==='existing'?'Already saved in Drive.':'Saved to My Drive.';setResult({message,ok:true});onNotice(message);
    }catch(e){const message=e instanceof Error?e.message:'Unable to save this attachment.';setResult({message,ok:false});onNotice(message);}finally{setBusy(false);}
  }
  return <div className="flex flex-wrap items-center gap-2"><button type="button" onClick={()=>void save()} disabled={busy} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-ctl border border-line bg-surface-2 px-3 text-xs font-semibold text-content-primary disabled:opacity-50"><HardDrive size={16}/>{busy?'Saving…':'Save to Drive'}</button>{result&&<span role={result.ok?'status':'alert'} className={result.ok?'text-xs text-content-secondary':'text-xs text-danger-fg'}>{result.message} {result.ok&&<a className="font-semibold text-content-accent underline" href="/mail/workspace/drive">View Drive</a>}</span>}</div>;
}
