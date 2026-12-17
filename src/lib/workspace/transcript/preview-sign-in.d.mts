export const previewEntryPaths: Readonly<{crm:'/crm/sign-in';mail:'/mail/sign-in'}>;
export const crmLoginDestination: '/client-login?next=%2Fdashboard';
export const mailLoginDestination: '/mail';
export function previewSignInEntry(env:NodeJS.ProcessEnv,authority:string|null,now?:number):
  {crm:'/crm/sign-in';mail:'/mail/sign-in'}|null;
