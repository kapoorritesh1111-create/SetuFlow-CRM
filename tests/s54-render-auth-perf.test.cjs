const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const React=require('next/dist/compiled/react');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
test('the runtime request cache reuses a verified context only within one request', async()=>{
  const holder=React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentCache;
  let count=0, currentAccount='org-a';
  const wrapped=React.cache(async()=>({account:currentAccount, call:++count}));
  const dispatcher=()=>{const resources=new Map();return {getCacheForType(factory){if(!resources.has(factory))resources.set(factory,factory());return resources.get(factory);}}};
  try {
    holder.current=dispatcher();
    const [layout,page]=await Promise.all([wrapped(),wrapped()]);
    assert.equal(layout,page); assert.equal(count,1);
    currentAccount='org-b'; holder.current=dispatcher();
    const second=await wrapped();assert.equal(second.account,'org-b');assert.equal(count,2);assert.notEqual(second,layout);
    holder.current=null;
    assert.notEqual(await wrapped(),await wrapped());assert.equal(count,4);
  } finally {holder.current=null;}
});
test('cache is used only in page/layout render and fresh authorization remains in quote mutation',()=>{
  const helper=read('src/lib/workspace/render-access.ts');
  assert.match(helper,/cache\(getWorkspaceAccess\)/);
  assert.doesNotMatch(helper,/unstable_cache|localStorage|sessionStorage/);
  const quote=read('src/app/(app)/quotes/page.tsx');
  assert.match(quote,/workspace = await getWorkspaceRenderAccess\(\)/);
  const action=quote.slice(quote.indexOf('async function recordOutcomeAction'));
  assert.match(action,/const workspace = await getWorkspaceAccess\(\)/);
  for(const file of ['src/app/(app)/layout.tsx','src/app/(app)/leads/page.tsx','src/app/(app)/leads/[leadId]/page.tsx','src/app/(app)/leads/[leadId]/quote/page.tsx','src/app/(app)/leads/inbound/page.tsx','src/app/(app)/dashboard/page.tsx','src/app/(app)/dashboard/_lib/render-dashboard-page.tsx'])assert.match(read(file),/getWorkspaceRenderAccess\(\)/);
});
