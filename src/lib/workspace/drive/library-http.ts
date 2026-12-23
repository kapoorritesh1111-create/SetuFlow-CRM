import { parseDriveLibraryQuery } from './library';
import { isDriveUuid } from './mail-copy';

const uuid = isDriveUuid;
const name = (x: unknown, max: number): x is string => typeof x === 'string' && x.trim().length >= 1 &&
  x.trim().length <= max && x.trim() !== '.' && x.trim() !== '..' && !/[\x00-\x1f\x7f/\\]/.test(x);
const email = (x: unknown): x is string => typeof x === 'string' && x.length <= 254 &&
  /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(x.trim());
export type DriveRequest =
  | { action: 'list'; query: NonNullable<ReturnType<typeof parseDriveLibraryQuery>> }
  | { action: 'create-folder'; name: string }
  | { action: 'move'; fileId: string; folderId: string | null }
  | { action: 'rename'; fileId: string; name: string }
  | { action: 'trash' | 'restore' | 'download'; fileId: string }
  | { action: 'copy-mail'; attachmentId: string; mailboxId: string }
  | { action: 'share'; target: 'file' | 'folder'; targetId: string; email: string; days: number }
  | { action: 'revoke'; grantId: string }
  | { action: 'shared-download'; grantId: string; fileId: string }
  | { action: 'shared-list' | 'outgoing-list'; page: number }
  | { action: 'capabilities' };

export function parseDriveRequest(value: unknown): DriveRequest | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const keys = (...fields: string[]) => Object.keys(v).length === fields.length + 1 &&
    fields.every(field => Object.hasOwn(v, field));
  switch (v.action) {
    case 'list': { const query = parseDriveLibraryQuery(v.query); return keys('query') && query ? { action: v.action, query } : null; }
    case 'create-folder': return keys('name') && name(v.name,80) ? { action:v.action,name:v.name.trim() } : null;
    case 'move': return keys('fileId','folderId') && uuid(v.fileId) && (v.folderId === null || uuid(v.folderId)) ? { action:v.action,fileId:v.fileId,folderId:v.folderId } : null;
    case 'rename': return keys('fileId','name') && uuid(v.fileId) && name(v.name,160) ? { action:v.action,fileId:v.fileId,name:v.name.trim() } : null;
    case 'trash': case 'restore': case 'download': return keys('fileId') && uuid(v.fileId) ? { action:v.action,fileId:v.fileId } : null;
    case 'copy-mail': return keys('attachmentId','mailboxId') && uuid(v.attachmentId) && uuid(v.mailboxId) ? { action:v.action,attachmentId:v.attachmentId,mailboxId:v.mailboxId } : null;
    case 'share': return keys('target','targetId','email','days') && (v.target==='file'||v.target==='folder') && uuid(v.targetId) && email(v.email) && [1,7,30].includes(v.days as number) ? { action:v.action,target:v.target,targetId:v.targetId,email:v.email.trim().toLowerCase(),days:v.days as number } : null;
    case 'revoke': return keys('grantId') && uuid(v.grantId) ? { action:v.action,grantId:v.grantId } : null;
    case 'shared-download': return keys('grantId','fileId') && uuid(v.grantId) && uuid(v.fileId) ? { action:v.action,grantId:v.grantId,fileId:v.fileId } : null;
    case 'shared-list': case 'outgoing-list': return keys('page') && Number.isInteger(v.page) && Number(v.page)>=1 && Number(v.page)<=500 ? { action:v.action,page:Number(v.page) } : null;
    case 'capabilities': return keys() ? { action:v.action } : null;
    default: return null;
  }
}
export const driveResponseHeaders = {
  'Cache-Control':'private, no-store, max-age=0', 'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff', 'X-Robots-Tag':'noindex',
};
export function sameOriginDriveRequest(request: Request) {
  const url = new URL(request.url);
  return request.method === 'POST' && request.headers.get('origin') === url.origin &&
    request.headers.get('sec-fetch-site') === 'same-origin' &&
    request.headers.get('content-type')?.split(';')[0] === 'application/json' &&
    request.headers.get('host') === url.host;
}
