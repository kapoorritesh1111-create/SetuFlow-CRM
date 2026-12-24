'use client';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowDownToLine, File, Folder, FolderPlus, HardDrive, Search, Share2, Trash2, UsersRound, Video } from 'lucide-react';
import type { DriveRequest } from '@/lib/workspace/drive/library-http';

type FolderRow={id:string;name:string};
type FileRow={id:string;filename:string;size_bytes:number;folder_id:string|null;created_at:string};
type Personal={files:FileRow[];folders:FolderRow[];hasMore:boolean;sharedOrganizationPool?:boolean;quota:{used_bytes:number;reserved_bytes:number;limit_bytes:number}};
type Incoming={grantId:string;fileId:string;filename:string;sizeBytes:number;folderName:string|null;expiresAt:string};
type Outgoing={grantId:string;name:string;target:'file'|'folder';recipientEmail:string;expiresAt:string;revokedAt:string|null};
type Tab='personal'|'shared'|'outgoing'|'trash'|'meetings';
type Dialog={kind:'folder'}|{kind:'share';target:'file'|'folder';id:string;name:string}|{kind:'rename';file:FileRow}|{kind:'move';file:FileRow};
const ctl='min-h-11 rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm font-medium text-content-primary hover:bg-surface-2 disabled:opacity-50';
const primary='min-h-11 rounded-ctl bg-brand-800 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50';
const field='min-h-11 w-full rounded-ctl border border-line bg-surface-1 px-3 text-sm text-content-primary';
const size=(n:number)=>n<=0?'0 B':n>=1e9?`${(n/1e9).toFixed(1)} GB`:n>=1e6?`${(n/1e6).toFixed(1)} MB`:`${Math.max(1,Math.ceil(n/1e3))} KB`;
async function call<T>(body:DriveRequest,signal?:AbortSignal):Promise<T>{
  const res=await fetch('/api/workspace/drive/library',{method:'POST',cache:'no-store',credentials:'same-origin',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal});
  const payload=await res.json().catch(()=>({}));if(!res.ok)throw Error(payload.error||'Drive is unavailable.');
  return payload;
}
async function fetchDownload(body:DriveRequest,name:string){
  const res=await fetch('/api/workspace/drive/library',{method:'POST',cache:'no-store',credentials:'same-origin',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!res.ok)throw Error((await res.json().catch(()=>({}))).error||'Download unavailable.');
  const url=URL.createObjectURL(await res.blob());const a=document.createElement('a');
  a.href=url;a.download=name.replace(/[\x00-\x1f/\\]/g,'_');a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export function WorkspaceDriveLibrary({canOwn,sharingEnabled,meetings}:{canOwn:boolean;sharingEnabled:boolean;meetings?:ReactNode}){
  const [tab,setTab]=useState<Tab>(canOwn?'personal':sharingEnabled?'shared':meetings?'meetings':'personal');
  const [folder,setFolder]=useState<string|null>(null);const [q,setQ]=useState('');const [search,setSearch]=useState('');
  const [sort,setSort]=useState<'newest'|'oldest'|'name'>('newest');const [page,setPage]=useState(1);
  const [data,setData]=useState<Personal|null>(null);
  const [shared,setShared]=useState<{items:Incoming[];hasMore:boolean}|null>(null);
  const [outgoing,setOutgoing]=useState<{items:Outgoing[];hasMore:boolean}|null>(null);
  const [dialog,setDialog]=useState<Dialog|null>(null);const [value,setValue]=useState('');const [days,setDays]=useState(7);
  const [message,setMessage]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);const [nonce,setNonce]=useState(0);const version=useRef(0);
  useEffect(()=>{
    const token=++version.current;const ctrl=new AbortController();
    setLoading(true);setError('');setData(null);setShared(null);setOutgoing(null);
    let req:Promise<unknown>|null=null;
    if(canOwn&&(tab==='personal'||tab==='trash')) req=call<Personal>({action:'list',query:{query:search,sort,page,...(tab==='trash'?{trash:true}:{folderId:folder})}},ctrl.signal).then(v=>{if(token===version.current)setData(v);});
    if(tab==='shared'&&sharingEnabled)req=call<{items:Incoming[];hasMore:boolean}>({action:'shared-list',page},ctrl.signal).then(v=>{if(token===version.current)setShared(v);});
    if(tab==='outgoing'&&sharingEnabled&&canOwn)req=call<{items:Outgoing[];hasMore:boolean}>({action:'outgoing-list',page},ctrl.signal).then(v=>{if(token===version.current)setOutgoing(v);});
    if(!req)setLoading(false);else req.catch(e=>{if(!ctrl.signal.aborted&&token===version.current)setError(e.message);}).finally(()=>{if(!ctrl.signal.aborted&&token===version.current)setLoading(false);});
    return()=>ctrl.abort();
  },[canOwn,sharingEnabled,tab,folder,search,sort,page,nonce]);
  function select(next:Tab){setTab(next);setPage(1);setFolder(null);setQ('');setSearch('');setMessage('');setDialog(null);}
  function openFolder(id:string|null){setFolder(id);setPage(1);setQ('');setSearch('');}
  function open(d:Dialog){setDialog(d);setValue(d.kind==='rename'?d.file.filename:d.kind==='move'?d.file.folder_id??'':'');setDays(7);setError('');setMessage('');}
  async function act(action:DriveRequest,notice:string,downloadName?:string){
    setBusy(true);setError('');setMessage('');try{
      if(downloadName)await fetchDownload(action,downloadName);else{
        const result=await call<{files?:number}>(action);setDialog(null);setNonce(n=>n+1);
        if(result.files!==undefined)notice=`Shared ${result.files} current file(s) with the named member.`;
      }
      setMessage(notice);
    }catch(e){setError(e instanceof Error?e.message:'Unable to complete action.');}finally{setBusy(false);}
  }
  function submit(e:FormEvent){e.preventDefault();if(!dialog)return;
    if(dialog.kind==='folder')void act({action:'create-folder',name:value},'Folder created.');
    if(dialog.kind==='rename')void act({action:'rename',fileId:dialog.file.id,name:value},'File renamed.');
    if(dialog.kind==='move')void act({action:'move',fileId:dialog.file.id,folderId:value||null},'File moved.');
    if(dialog.kind==='share')void act({action:'share',target:dialog.target,targetId:dialog.id,email:value,days},'Item shared.');
  }
  const nav:{id:Tab;label:string;icon:typeof HardDrive;enabled:boolean}[]=[
    {id:'personal',label:'My Drive',icon:HardDrive,enabled:canOwn},{id:'shared',label:'Shared with me',icon:UsersRound,enabled:sharingEnabled},
    {id:'outgoing',label:'Manage sharing',icon:Share2,enabled:sharingEnabled&&canOwn},{id:'trash',label:'Trash',icon:Trash2,enabled:canOwn},
    {id:'meetings',label:'Meetings',icon:Video,enabled:!!meetings},
  ];
  const hasMore=data?.hasMore||shared?.hasMore||outgoing?.hasMore;
  const status=(value:string)=>new Date(value).toLocaleDateString();
  return <div className="grid gap-4 text-content-primary lg:grid-cols-4">
    <aside className="space-y-3 lg:col-span-1">
      {canOwn&&<button type="button" onClick={()=>open({kind:'folder'})} disabled={busy} className={primary+' flex w-full items-center justify-center gap-2'}><FolderPlus size={20}/> New folder</button>}
      <nav aria-label="Drive navigation" className="flex flex-wrap gap-2 lg:flex-col">
        {nav.filter(n=>n.enabled).map(({id,label,icon:Icon})=><button key={id} type="button" aria-current={tab===id?'page':undefined} onClick={()=>select(id)}
          className={ctl+' flex items-center gap-2 '+(tab===id?'border-accent-500 bg-info-bg text-content-accent':'')}><Icon size={18}/>{label}</button>)}
      </nav>
      {data?.quota&&<div className="rounded-card border border-line bg-surface-1 p-3 text-sm"><p className="font-semibold">Storage</p>
        <progress className="my-2 h-2 w-full overflow-hidden rounded-full accent-teal-500" max={data.quota.limit_bytes} value={Math.min(data.quota.limit_bytes,data.quota.used_bytes+data.quota.reserved_bytes)} />
        <p className="text-content-secondary">{size(data.quota.used_bytes)} used of {size(data.quota.limit_bytes)}</p>{data.sharedOrganizationPool&&<p className="mt-1 text-xs text-content-secondary">Your private usage is part of the shared 1 GB organization Drive pool. Saving additional files depends on available pool capacity.</p>}</div>}
      <div className="rounded-card border border-line bg-surface-2 p-3 text-xs text-content-secondary">
        You can save verified Mail attachments to Drive. Direct file upload and external sharing are not available yet.
      </div>
    </aside>
    <section className="min-w-0 space-y-4 lg:col-span-3">
      <h2 className="text-xl font-semibold">{nav.find(n=>n.id===tab)?.label||'My Drive'}</h2>
      {error&&<p role="alert" className="rounded-card border border-danger-border bg-danger-bg p-3 text-sm text-danger-fg">{error}</p>}
      {message&&<p role="status" className="rounded-card border border-line bg-surface-2 p-3 text-sm">{message}</p>}
      {dialog&&<form className="space-y-3 rounded-panel border border-line bg-surface-1 p-4" onSubmit={submit}>
        <h3 className="font-semibold">{dialog.kind==='folder'?'New folder':dialog.kind==='share'?`Share ${dialog.name}`:dialog.kind==='move'?`Move ${dialog.file.filename}`:`Rename ${dialog.file.filename}`}</h3>
        {dialog.kind==='move'?<label className="block text-sm">Destination<select className={field} value={value} onChange={e=>setValue(e.target.value)}><option value="">My Drive</option>{data?.folders.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>:
          <label className="block text-sm">{dialog.kind==='share'?'Organization member’s verified email':'Name'}<input autoFocus type={dialog.kind==='share'?'email':'text'} className={field} required maxLength={dialog.kind==='folder'?80:dialog.kind==='share'?254:160} value={value} onChange={e=>setValue(e.target.value)} /></label>}
        {dialog.kind==='share'&&<>
          <p className="text-sm text-content-secondary">Read-only access to {dialog.target==='folder'?'the current files in this folder only. New files are not shared automatically.':'this file only.'} No public link is created. Revoke access in Manage sharing.</p>
          <label className="block text-sm">Expires after<select className={field} value={days} onChange={e=>setDays(Number(e.target.value))}><option value={1}>1 day</option><option value={7}>7 days</option><option value={30}>30 days</option></select></label>
        </>}
        <div className="flex flex-wrap gap-2"><button className={primary} disabled={busy} type="submit">{dialog.kind==='share'?'Share read-only':'Save'}</button><button className={ctl} disabled={busy} type="button" onClick={()=>setDialog(null)}>Cancel</button></div>
      </form>}
      {tab==='meetings'?meetings:null}
      {canOwn&&(tab==='personal'||tab==='trash')&&<>
        {tab==='personal'&&<div className="flex items-center gap-2 text-sm"><button className={ctl} onClick={()=>openFolder(null)}>My Drive</button>{folder&&<><span>/</span><span className="truncate font-semibold">{data?.folders.find(f=>f.id===folder)?.name||'Folder'}</span></>}</div>}
        {tab==='personal'&&!folder&&!!data?.folders.length&&<div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{data.folders.map(f=><div key={f.id} className="flex items-center gap-1 rounded-card border border-line bg-surface-1 p-2">
          <button className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left" onClick={()=>openFolder(f.id)}><Folder size={21} className="shrink-0 text-content-accent"/><span className="truncate font-semibold">{f.name}</span></button>
          {sharingEnabled&&<button type="button" aria-label={`Share folder ${f.name}`} title="Share folder" className={ctl+' shrink-0'} onClick={()=>open({kind:'share',target:'folder',id:f.id,name:f.name})}><Share2 size={17}/></button>}
        </div>)}</div>}
        <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();setPage(1);setSearch(q);}}>
          <input className={field+' flex-1'} aria-label="Search files" placeholder="Search files" maxLength={100} value={q} onChange={e=>setQ(e.target.value)}/><button type="submit" className={ctl} aria-label="Search"><Search size={18}/></button>
          <select className={ctl} aria-label="Sort files" value={sort} onChange={e=>{setSort(e.target.value as typeof sort);setPage(1);}}><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="name">Name</option></select>
        </form>
        {data&&!data.files.length&&<div className="rounded-panel border border-line bg-surface-1 p-8 text-center text-content-secondary">{tab==='trash'?'Trash is empty.':'No files here yet. Save a verified Mail attachment or choose another folder.'}</div>}
        {data?.files.map(f=><article key={f.id} className="rounded-card border border-line bg-surface-1 p-3 sm:flex sm:items-center sm:justify-between sm:gap-3">
          <div className="flex min-w-0 items-center gap-3"><File size={22} className="shrink-0 text-content-accent"/><div className="min-w-0"><p className="break-words font-semibold">{f.filename}</p><p className="text-xs text-content-secondary">{size(f.size_bytes)} · {status(f.created_at)}</p></div></div>
          <div className="mt-3 flex flex-wrap gap-1 sm:mt-0">
            {tab==='trash'?<button className={ctl} disabled={busy} onClick={()=>void act({action:'restore',fileId:f.id},'Restored.')}>Restore</button>:<>
              <button className={ctl} disabled={busy} aria-label={`Download ${f.filename}`} onClick={()=>void act({action:'download',fileId:f.id},'Download started.',f.filename)}><ArrowDownToLine size={17}/></button>
              {sharingEnabled&&<button className={ctl} disabled={busy} onClick={()=>open({kind:'share',target:'file',id:f.id,name:f.filename})}>Share</button>}
              <button className={ctl} disabled={busy} onClick={()=>open({kind:'move',file:f})}>Move</button><button className={ctl} disabled={busy} onClick={()=>open({kind:'rename',file:f})}>Rename</button>
              <button className={ctl} disabled={busy} aria-label={`Move ${f.filename} to trash`} onClick={()=>void act({action:'trash',fileId:f.id},'Moved to Trash; old sharing access revoked.')}><Trash2 size={17}/></button>
            </>}
          </div>
        </article>)}
      </>}
      {tab==='shared'&&shared&&<>{!shared.items.length&&<p className="text-content-secondary">No files shared with you.</p>}{shared.items.map(f=><article key={f.grantId+f.fileId} className="flex items-center justify-between gap-2 rounded-card border border-line bg-surface-1 p-3"><div className="min-w-0"><p className="break-words font-semibold">{f.filename}</p><p className="text-xs text-content-secondary">{f.folderName?f.folderName+' · ':''}{size(f.sizeBytes)} · Read-only until {status(f.expiresAt)}</p></div><button className={ctl} disabled={busy} onClick={()=>void act({action:'shared-download',grantId:f.grantId,fileId:f.fileId},'Download started.',f.filename)}>Download</button></article>)}</>}
      {tab==='outgoing'&&outgoing&&<>{!outgoing.items.length&&<p className="text-content-secondary">No shares created.</p>}{outgoing.items.map(g=><article key={g.grantId} className="flex items-center justify-between gap-2 rounded-card border border-line bg-surface-1 p-3"><div className="min-w-0"><p className="break-words font-semibold">{g.name}</p><p className="break-words text-xs text-content-secondary">{g.recipientEmail} · {g.revokedAt?'Revoked':Date.parse(g.expiresAt)<=Date.now()?'Expired':`Expires ${status(g.expiresAt)}`}</p></div>{!g.revokedAt&&Date.parse(g.expiresAt)>Date.now()&&<button disabled={busy} className={ctl} onClick={()=>void act({action:'revoke',grantId:g.grantId},'Sharing revoked.')}>Revoke</button>}</article>)}</>}
      {loading&&<p role="status" className="text-content-secondary">Loading Drive…</p>}
      {(page>1||hasMore)&&<div className="flex items-center gap-2"><button className={ctl} disabled={page===1||loading} onClick={()=>setPage(p=>p-1)}>Previous</button><span className="text-sm">Page {page}</span><button className={ctl} disabled={!hasMore||loading||page===500} onClick={()=>setPage(p=>p+1)}>Next</button></div>}
      {!canOwn&&!sharingEnabled&&!meetings&&<p className="text-content-secondary">Your account does not have personal Drive storage.</p>}
    </section>
  </div>;
}
