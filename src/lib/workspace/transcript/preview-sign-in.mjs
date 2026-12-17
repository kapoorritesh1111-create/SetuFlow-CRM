import { verifyPreview } from './owner-route-runtime.mjs';

export const previewEntryPaths=Object.freeze({
  crm: '/crm/sign-in',
  mail: '/mail/sign-in',
});
export const crmLoginDestination='/client-login?next=%2Fdashboard';
export const mailLoginDestination='/mail';

export function previewSignInEntry(env,authority,now=Date.now()){
  if(typeof authority!=='string'||authority!==env.VERCEL_URL)return null;
  try{
    const url=new URL('https://'+authority);
    if(!verifyPreview(env,url,now))return null;
    return {crm:previewEntryPaths.crm,mail:previewEntryPaths.mail};
  }catch{return null;}
}
