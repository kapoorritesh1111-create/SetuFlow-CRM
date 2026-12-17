import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { crmLoginDestination, previewSignInEntry } from '@/lib/workspace/transcript/preview-sign-in.mjs';

export const dynamic='force-dynamic';
export const metadata={title:'Sign in to SETU Flow CRM',robots:{index:false,follow:false}};
export default function CrmPreviewSignIn(){
  if(!previewSignInEntry(process.env,headers().get('host')))notFound();
  redirect(crmLoginDestination);
}
