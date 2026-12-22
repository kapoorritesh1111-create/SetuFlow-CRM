const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { build } = require('esbuild');

const org = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const user = '018a0984-eb34-4d04-9126-9a39874c8881';
const expert = '018a0984-eb34-4d04-9126-9a39874c8882';
const request = '018a0984-eb34-4d04-9126-9a39874c8884';
const thread = '018a0984-eb34-4d04-9126-9a39874c8885';
const caseId = '018a0984-eb34-4d04-9126-9a39874c8886';
const messageId = '018a0984-eb34-4d04-9126-9a39874c8887';
const origin = 'https://crm.example.test';
const endpoint = origin + '/api/setu-chat/pricing-help';

test('Pricing Help HTTP path keeps named routing private and exposes only approved unit answers', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pricing-help-api-'));
  const outfile = path.join(dir,'route.cjs');
  const stubs = {
    'next/server': 'export const NextResponse = { json: (body,init) => Response.json(body,init) };',
    '@/lib/setu-guru/learning-access.server': `
      export async function getChatPricingHelpAccess(){
        return globalThis.pricingHelpFixture.access;
      }
      export function guruRequestOriginOk(request) {
        const origin=request.headers.get('origin');
        return origin===null || origin===new URL(request.url).origin;
      }
    `,
    '@/lib/supabase/service-role': 'export function createServiceRoleClient(){throw new Error("Unexpected direct database client")}',
    'server-only': '',
  };
  const envNames = ['SETU_CHAT_PRODUCTION_PILOT_USER_IDS','VERCEL_ENV','SETU_CHAT_PILOT_ENABLED','SETU_CHAT_PRODUCTION_ENABLED','SETU_CHAT_PRICING_HELP_ENABLED',
    'SETU_CHAT_PRICING_HELP_PRODUCTION_ENABLED','SETU_CHAT_PRICING_HELP_APPROVED_ANSWERS_PREVIEW_ENABLED'];
  const previous = Object.fromEntries(envNames.map(name => [name,process.env[name]]));
  try {
    await build({ absWorkingDir:path.resolve(__dirname, '../..'),
      entryPoints:['src/app/api/setu-chat/pricing-help/route.ts'], platform:'node', bundle:true, format:'cjs', outfile,
      plugins:[{name:'synthetic-pilot-dependencies',setup(plugin) {
        plugin.onResolve({filter:/^(next\/server|@\/lib\/setu-guru\/learning-access\.server|@\/lib\/supabase\/service-role|server-only)$/}, match => ({path:match.path,namespace:'fixture'}));
        plugin.onLoad({filter:/.*/,namespace:'fixture'}, match => ({ contents:stubs[match.path],loader:'js' }));
      }}],
    });
    const { GET, POST } = require(outfile);
    const routed = { case_id:caseId, conversation_id:thread, message_id:messageId, approved_unit:null };
    let next = { data:[routed] };
    const rpcCalls = [];
    const access = { userId:user, organizationId:org, expertUserId:expert, service:{
      async rpc(name,args){ rpcCalls.push({name,args}); return next; },
    }};
    globalThis.pricingHelpFixture = { access };
    for (const name of envNames) delete process.env[name];
    Object.assign(process.env, { VERCEL_ENV:'production', SETU_CHAT_PRODUCTION_ENABLED:'1', SETU_CHAT_PRODUCTION_PILOT_USER_IDS: [user, expert].join(',') });
    const send = (payload={requestId:request,question:'How do we quote roll form?'}, headers={origin}) =>
      POST(new Request(endpoint, {method:'POST',body:JSON.stringify(payload),headers:{'content-type':'application/json',...headers}}));

    assert.equal((await GET()).status,404);
    assert.equal((await send()).status,404);
    assert.deepEqual(rpcCalls,[]);
    process.env.SETU_CHAT_PRICING_HELP_PRODUCTION_ENABLED='1';
    assert.equal((await send(undefined,{})).status,403);
    assert.equal((await send(undefined,{origin:'https://another.example.test'})).status,403);
    assert.equal((await send(undefined,{origin,'sec-fetch-site':'cross-site'})).status,403);
    globalThis.pricingHelpFixture.access={...access, organizationId:'wrong-org'};
    assert.equal((await GET()).status,403);
    assert.equal((await send()).status,403);
    globalThis.pricingHelpFixture.access={...access,userId:expert};
    assert.equal((await send()).status,403);
    globalThis.pricingHelpFixture.access=access;
    assert.equal((await send({requestId:'wrong',question:'this is valid'})).status,400);
    assert.deepEqual(rpcCalls,[]);

    const sent = await send({ requestId:request, question:' How do we quote roll form? ', expertId:user, organizationId:'wrong-org', contextPath:'/quotes' }, {origin,'sec-fetch-site':'same-origin'});
    assert.equal(sent.status,201);
    assert.equal(sent.headers.get('cache-control'),'private, no-store');
    assert.deepEqual(await sent.json(),{kind:'routed',caseId,conversationId:thread,messageId});
    assert.deepEqual(rpcCalls.at(-1),{name:'app_s54_submit_chat_pricing_help',args:{p_organization_id:org,p_requester_id:user,p_expert_id:expert,p_request_id:request,p_question:'How do we quote roll form?'}});
    next={data:[{case_id:null,conversation_id:null,message_id:null,approved_unit:'roll_form_per_kg',answer:'private excerpt'}]};
    const approved=await send();
    assert.equal(approved.status,200);
    assert.deepEqual(await approved.json(),{kind:'approved_unit',unit:'roll_form_per_kg'});
    next={data:[{...routed,approved_unit:'pouches_per_piece'}]};
    assert.equal((await send()).status,503); // never accept ambiguous result
    next={data:[{case_id:null,conversation_id:null,message_id:null,approved_unit:'other'}]};
    assert.equal((await send()).status,503);
    next={error:{code:'54000'}};
    assert.equal((await send()).status,429);
    next={error:{code:'23505'}};
    assert.equal((await send()).status,409);
    next={error:{code:'42883'}};
    assert.equal((await send()).status,503); // missing migration: no automatic resend or implicit downgrade
    next={data:[{case_id:caseId,conversation_id:thread,question:'General question',answer:'Expert reply',context_path:'/quotes'}]};
    const cases = await GET();
    assert.equal(cases.status,200);
    assert.deepEqual(await cases.json(),{userId:user,isExpert:false,mode:'learning',cases:[{
      caseId,conversationId:thread,question:'General question',answer:'Expert reply',status:'answered',
    }]});

    Object.assign(process.env, { VERCEL_ENV:'preview', SETU_CHAT_PILOT_ENABLED:'1', SETU_CHAT_PRICING_HELP_ENABLED:'1' });
    next={data:[{case_id:caseId,conversation_id:thread,message_id:messageId}]};
    assert.equal((await send()).status,201);
    assert.equal(rpcCalls.at(-1).name,'app_s52_open_chat_pricing_help');
    process.env.SETU_CHAT_PRICING_HELP_APPROVED_ANSWERS_PREVIEW_ENABLED='1';
    assert.equal((await send()).status,201);
    assert.equal(rpcCalls.at(-1).name,'app_s54_submit_chat_pricing_help');
  } finally {
    for (const [name,value] of Object.entries(previous)) {
      if (value===undefined) delete process.env[name];
      else process.env[name]=value;
    }
    delete globalThis.pricingHelpFixture;
    rmSync(dir,{recursive:true,force:true});
  }
});
