import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { NextRequest, NextResponse } = require('next/server');
const source = fs.readFileSync(new URL('../../middleware.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function fixture(behavior) {
  const exports = {};
  vm.runInNewContext(compiled, {
    exports, Headers, URL, crypto,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture' } },
    require(name) {
      if (name === '@supabase/ssr') return { createServerClient: (_url, _key, {cookies}) => ({auth:{getUser: async()=>behavior(cookies)}}) };
      if (name === 'next/server') return { NextRequest, NextResponse };
      return {isSetuChatEntryPath:()=>false,isPublicInvitationPath:()=>false};
    },
  });
  return exports.middleware;
}
test('successful refresh forwards new cookie/chunks to same downstream request and browser', async () => {
  const middleware=fixture(c=>{
    assert.equal(c.get('sb-fixture-auth-token.0'),'stale');
    c.set('sb-fixture-auth-token.0','fresh',{ path:'/', httpOnly:true, sameSite:'lax' });
    c.remove('sb-fixture-auth-token.1',{ path:'/', maxAge:0 });
    assert.equal(c.get('sb-fixture-auth-token.0'),'fresh');
    assert.equal(c.get('sb-fixture-auth-token.1'),undefined);
    return {data:{user:{id:'u'}},error:null};
  });
  const request=new NextRequest('https://www.setuflowcrm.com/leads', {headers:{cookie:'sb-fixture-auth-token.0=stale; sb-fixture-auth-token.1=obsolete; other=keep'}});
  const response=await middleware(request);
  assert.match(response.headers.get('x-middleware-request-cookie'),/sb-fixture-auth-token\.0=fresh/);
  assert.match(response.headers.get('x-middleware-request-cookie'),/other=keep/);
  assert.doesNotMatch(response.headers.get('x-middleware-request-cookie'),/obsolete|stale/);
  assert.equal(response.cookies.get('sb-fixture-auth-token.0').httpOnly,true);
  assert.equal(response.cookies.get('sb-fixture-auth-token.1').maxAge,0);
  assert.equal(request.cookies.get('sb-fixture-auth-token.0').value,'stale');
  assert.ok(response.headers.get('content-security-policy'));
});
test('unauthenticated protected API remains denied, expired original cookies cleaned', async () => {
  const middleware=fixture(c=>{
    c.remove('sb-fixture-auth-token.0',{path:'/',maxAge:0});
    return {data:{user:null},error:{code:'refresh_token_not_found'}};
  });
  const response=await middleware(new NextRequest('https://www.setuflowcrm.com/api/chat/presence',{headers:{cookie:'sb-fixture-auth-token.0=stale'}}));
  assert.equal(response.status,401);
  assert.equal(response.cookies.get('sb-fixture-auth-token.0').maxAge,0);
});
test('no cookie rotation retains original request header and auth gate', async () => {
  const middleware=fixture(()=>({data:{user:{id:'u'}},error:null}));
  const response=await middleware(new NextRequest('https://www.setuflowcrm.com/leads',{headers:{cookie:'other=keep'}}));
  assert.equal(response.headers.get('x-middleware-request-cookie'),'other=keep');
  assert.ok(response.headers.get('content-security-policy'));
});
