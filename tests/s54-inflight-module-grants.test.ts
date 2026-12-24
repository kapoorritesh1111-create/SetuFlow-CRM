import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createInFlightModuleGrantsReader } from '../src/lib/modules/inflight-grants';
const a={organizationId:'org-a',userId:'user-a'};
const b={organizationId:'org-b',userId:'user-b'};
const grants=[{module_key:'full_crm',enabled:true}];
function payload(scope:typeof a, g:unknown=grants){return Response.json({...scope,grants:g});}

test('two simultaneous shell reads issue one authenticated request and settled results are never cached',async()=>{
  let calls=0;const reader=createInFlightModuleGrantsReader(async (url,init)=>{
    calls++;assert.equal(url,'/api/modules/grants');assert.equal(init?.cache,'no-store');
    assert.equal(init?.credentials,'same-origin');return payload(a);
  });
  const first=reader(a),second=reader(a);
  assert.equal(first,second);assert.deepEqual(await first,grants);assert.equal(calls,1);
  assert.deepEqual(await reader(a),grants);assert.equal(calls,2);
});

test('distinct organization and user identities never share an outstanding promise',async()=>{
  let calls=0;let resolvers:Array<(r:Response)=>void>=[];
  const reader=createInFlightModuleGrantsReader(async()=>{calls++;return new Promise(r=>resolvers.push(r));});
  const first=reader(a),second=reader(b),third=reader({...a,userId:'another-user'});
  assert.notEqual(first,second);assert.notEqual(first,third);
  await Promise.resolve();assert.equal(calls,3);
  resolvers[0](payload(a));resolvers[1](payload(b));resolvers[2](payload({...a,userId:'another-user'}));
  assert.deepEqual(await Promise.all([first,second,third]),[grants,grants,grants]);
});

test('wrong identity, unauthorized and malformed responses fail closed and can be retried',async()=>{
  const responses=[payload(b),new Response('',{status:401}),payload(a,[{module_key:'unknown',enabled:true}]),payload(a)];
  const reader=createInFlightModuleGrantsReader(async()=>responses.shift()!);
  await assert.rejects(reader(a),/identity mismatch/);
  await assert.rejects(reader(a),/unavailable/);
  await assert.rejects(reader(a),/Invalid workspace module grant/);
  assert.deepEqual(await reader(a),grants);
});

test('both desktop shell components use the scoped hook and Mail-only path remains independent',()=>{
  const read=(p:string)=>fs.readFileSync(p,'utf8');
  const app=read('src/components/layout/app-shell.tsx');
  const guard=read('src/components/shell/ModuleAccessGuard.tsx');
  const layout=read('src/app/(app)/layout.tsx');
  assert.match(app,/useInFlightModuleGrants\(organizationId, userId\)/);
  assert.match(guard,/useInFlightModuleGrants\(organizationId, userId\)/);
  assert.doesNotMatch(app,/fetch\('\/api\/modules\/grants'/);
  assert.doesNotMatch(guard,/fetch\('\/api\/modules\/grants'/);
  assert.match(layout,/<ModuleAccessGuard organizationId=\{workspace\.organization\.id\} userId=\{workspace\.user\.id\}>/);
  const mail=layout.slice(layout.indexOf('if (mailOnly) {'),layout.indexOf('  const supabase = await createClient();'));
  assert.doesNotMatch(mail,/ModuleAccessGuard/);
});
