const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { require: loadTs } = require('tsx/cjs/api');

const stark = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const [asker, expert, requestId, conv, questionId, caseId] = Array.from({ length: 6 }, (_,i) => id(i+1));
const supportAccount='a4328a92-6b99-4168-80e1-c4d995d24259';
const riteshAccount='180afa12-6ff6-4e16-b8d1-04b13e508970';
const state={ access: { organizationId: stark, userId: asker, expertUserId: expert },
  guruExpert: true, attempts: [], storage: [], pinned: false };
let expertRoute, expertReply, upload, pin, messages;
const service = {
  async rpc(name,args) {
    state.attempts.push([name,args]);
    if (name === 'app_s52_open_guru_expert_case') return { data:[{ case_id:caseId, conversation_id:conv, message_id:questionId }] };
    if (name === 'app_s52_reply_guru_expert_case') return { data:[{ conversation_id:conv, message_id:requestId }] };
    if (name === 'app_s52_list_guru_expert_cases') return { data:[{ case_id:caseId, conversation_id:conv, question:'Can this be roll form?', answer:'Yes.' }] };
    assert.fail('Unexpected RPC '+name);
  },
  from(table) {
    const filters={}; let mutation;
    const q={
      select(){return q}, eq(k,v){filters[k]=v;return q}, neq(){return q}, in(k,v){filters[k]=v;return q},
      update(x){mutation=x;return q},
      insert(x){mutation=x;return q},
      async maybeSingle(){
        assert.equal(filters.organization_id,stark);
        if(table==='chat_conversations'){assert.equal(filters.id,conv);return {data:{ id:conv, conversation_type:state.guruExpert?'entity_thread':(state.conversationType??'dm'), channel_key:state.channelKey??null, entity_type:state.guruExpert?'guru_expert':null }}}
        if(table==='chat_messages'){assert.equal(filters.conversation_id,conv);return {data:filters.id===questionId?{pinned_at:state.pinned,sender_id:expert}:null}}
        assert.fail('Unexpected single '+table);
      },
      async single(){assert.equal(table,'chat_messages');state.attempts.push(['message',mutation]);return {data:{...mutation,id:questionId}}},
      then(resolve,reject){
        if(table==='chat_messages'){assert.equal(filters.organization_id,stark);assert.equal(filters.conversation_id,conv);state.pinned=mutation.pinned_at;}
        if(table==='chat_notifications'){assert.ok(mutation.every(n=>['mention','reply','system','assignment','approval','escalation'].includes(n.type)));state.attempts.push(['chat-notification',mutation]);}
        if(table==='chat_participants'&&!mutation)return Promise.resolve({data:state.participantIds?.map(user_id=>({user_id,muted:false}))??[{user_id:expert,muted:state.recipientMuted??false}]}).then(resolve,reject);
        if(table==='organization_members') {
          assert.equal(filters.organization_id,stark);
          assert.equal(filters.is_active,true);
          assert.equal(filters.is_internal_support,true);
          assert.deepEqual(filters.user_id,[supportAccount,riteshAccount]);
          return Promise.resolve({data:(state.supportIds??[]).map(user_id=>({user_id}))}).then(resolve,reject);
        }
        return Promise.resolve({data:[]}).then(resolve,reject);
      },
    };return q;
  },
  storage:{from(bucket){return {
    async upload(path,file){state.storage.push([bucket,path,file.name]);return {error:null}},
    getPublicUrl(path){return {data:{publicUrl:'https://example.invalid/'+path}}},
  }}},
};
before(()=>{
  const orig=Module._load;
  Module._load=function(name,...args){
    if(name==='server-only')return {};
    if(name==='@/lib/setu-guru/learning-access.server')return {
      getGuruLearningAccess:async()=>state.access, GURU_UUID:/^[0-9a-f-]{36}$/i,
      guruRequestOriginOk: req=>!req.headers.get('origin')||req.headers.get('origin')===new URL(req.url).origin,
    };
    if(name==='@/lib/supabase/service-role')return {createServiceRoleClient:()=>service};
    if(name==='@/lib/chat/api-helpers')return {
      getAuthenticatedChatUser:async()=>({id:state.actor??asker}),
      getUserOrganizationId:async(_db,_actor,org)=>org===stark&&state.activeSender!==false?stark:null,
      ensureConversationAccess:async(_db,_id,conversation)=>conversation===conv?stark:null,
      getDisplayName:()=>'Test Staff',
      ensureParticipant:async()=>{},
      extractIssueRefs:()=>[],
      GURU_EXPERT_ENTITY_TYPE:'guru_expert',
    };
    if(name==='@/lib/notifications/web-push')return {sendWebPushToUsers: async(_db,ids,payload,org)=>{state.attempts.push(['push',ids,payload,org]);return {sent:1};}};
    return orig.call(this,name,...args);
  };
  try {
    expertRoute=loadTs('../../src/app/api/setu-guru/learning/expert/route.ts',__filename);
    expertReply=loadTs('../../src/app/api/setu-guru/learning/expert/reply/route.ts',__filename);
    upload=loadTs('../../src/app/api/chat/upload/route.ts',__filename);
    pin=loadTs('../../src/app/api/chat/pin/route.ts',__filename);
    messages=loadTs('../../src/app/api/chat/messages/route.ts',__filename);
  } finally { Module._load=orig; }
});
const post = (path, body, origin) => new Request('https://example.test'+path,{
  method:'POST',headers:{'Content-Type':'application/json',...(origin?{origin}:{})},body:JSON.stringify(body)
});

test('expert API uses the authenticated actor and selected expert, safe metadata only, and no cross-origin writes',async()=>{
  const raw={requestId,question:'  Can this be roll form? ',contextPath:'https://external.invalid/customer',organizationId:id(40),expertId:id(41),answer:'Do not forward unverified response'};
  const route='/api/setu-guru/learning/expert';
  state.attempts.length=0;
  let response=await expertRoute.POST(post(route,raw,'https://external.invalid'));
  assert.equal(response.status,403);assert.equal(state.attempts.length,0);
  state.access=null;
  response=await expertRoute.POST(post(route,raw));
  assert.equal(response.status,403);assert.equal(state.attempts.length,0);
  state.access={organizationId:stark,userId:asker,expertUserId:expert};
  response=await expertRoute.POST(post(route,raw,'https://example.test'));
  assert.equal(response.status,201);
  assert.equal((await response.json()).href,`/setu-guru?chat=open&conversation_id=${conv}`);
  assert.deepEqual(state.attempts[0],['app_s52_open_guru_expert_case',{
    p_organization_id:stark,p_requester_id:asker,p_expert_id:expert,p_request_id:requestId,
    p_question:'Can this be roll form?',p_context_path:null,
  }]);
  const list=await expertRoute.GET();
  assert.equal(list.headers.get('cache-control'),'private, no-store');
  assert.equal((await list.json()).cases[0].status,'answered');
});

test('private Guru replies notify only case participants in-app, with no external push or reply text',async()=>{
  state.attempts.length=0; state.guruExpert=true;
  const result=await messages.POST(post('/api/chat/messages',{
    content:'A private packaging reply',organization_id:stark,conversation_id:conv,
    sender_name:'Claimed display name',mentions:[id(99)],attachments:[],
  }));
  assert.equal(result.status,201);
  const msg=state.attempts.find(a=>a[0]==='message')[1];
  assert.deepEqual(msg.mentions,[]);
  assert.equal(msg.sender_name,'Test Staff');
  const notices=state.attempts.find(a=>a[0]==='chat-notification')[1];
  assert.equal(notices.length,1);
  assert.equal(notices[0].user_id,expert);
  assert.equal(notices[0].type,"reply");
  assert.notEqual(notices[0].content,msg.content);
  assert.equal(state.attempts.some(a=>a[0]==='push'),false);
  state.attempts.length=0;
  state.guruExpert=false;
  const ordinary = await messages.POST(post('/api/chat/messages', {
    content:'Ordinary chat message', organization_id:stark, conversation_id:conv,
  }));
  assert.equal(ordinary.status,201);
  assert.equal(state.attempts.some(a=>a[0]==='push'),true);
  assert.equal(state.attempts.find(a=>a[0]==='chat-notification')[1][0].link,
    `/dashboard?mode=all&chat=open&conversation_id=${conv}`);
});

test('normal Chat uploads and pins still work; private Guru stays off public attachments',async()=>{
  const form=new FormData();
  form.set('file',new File(['voice'],'test.mp3',{type:'audio/mpeg'}));form.set('conversation_id',conv);
  const send = () => upload.POST(new Request('https://example.test/api/chat/upload',{method:'POST',body:form}));
  state.storage.length=0;state.guruExpert=true;
  assert.equal((await send()).status,403);
  assert.equal(state.storage.length,0);
  state.guruExpert=false;
  assert.equal((await send()).status,201);
  assert.equal(state.storage[0][0],'chat-attachments');
  const pinPost = (message_id) => pin.POST(post('/api/chat/pin',{message_id,conversation_id:conv}));
  assert.equal((await pinPost(id(99))).status,404);
  assert.equal((await pinPost(questionId)).status,200);
  assert.ok(state.pinned);
  assert.equal((await pinPost(questionId)).status,200);
  assert.equal(state.pinned,null);
});

test('reviewed voice transcript is sent as a private text DM only on explicit authorized expert POST',async()=>{
  const path='/api/setu-guru/learning/expert/reply';
  const input={caseId,requestId, answer:' Reviewed voice transcription. ', originalAudio:'never store this', requesterId:id(99)};
  state.attempts.length=0;
  state.access={organizationId:stark,userId:asker,expertUserId:expert,canPublish:true};
  assert.equal((await expertReply.POST(post(path,input))).status,403);
  state.access={organizationId:stark,userId:expert,expertUserId:expert,canPublish:true};
  assert.equal((await expertReply.POST(post(path,input,'https://outside.invalid'))).status,403);
  assert.equal(state.attempts.length,0);
  const reply=await expertReply.POST(post(path,input));
  assert.equal(reply.status,201);
  assert.equal((await reply.json()).messageId,requestId);
  assert.deepEqual(state.attempts,[['app_s52_reply_guru_expert_case',{
    p_organization_id:stark,p_actor:expert,p_case:caseId,p_reply_id:requestId,p_answer:'Reviewed voice transcription.',
  }]]);
});

test('a channel reply notifies the eligible parent author without tagging; unrelated mentions do not get notified',async()=>{
  state.guruExpert=false; state.conversationType='channel'; state.attempts.length=0;
  const reply=()=>messages.POST(post('/api/chat/messages',{content:'Internal test reply',conversation_id:conv,parent_message_id:questionId,mentions:[id(99)]}));
  try {
    assert.equal((await reply()).status,201);
    assert.deepEqual(state.attempts.find(a=>a[0]==='message')[1].mentions,[]);
    assert.equal(state.attempts.find(a=>a[0]==='message')[1].parent_message_id,questionId);
    const notices=state.attempts.find(a=>a[0]==='chat-notification')[1];
    assert.deepEqual(notices.map(n=>[n.user_id,n.type]),[[expert,'reply']]);
    state.recipientMuted=true;state.attempts.length=0;
    assert.equal((await reply()).status,201);
    assert.ok(!state.attempts.some(a=>a[0]==='chat-notification'||a[0]==='push'));
  } finally {state.conversationType=undefined;state.recipientMuted=false;}
});

test('explicit Stark @Support picker alerts only the two approved active channel participants',async()=>{
  const group=(extra={})=>messages.POST(post('/api/chat/messages',{
    content:'@Support TEST isolated inspection',conversation_id:conv,mention_support:true,...extra,
  }));
  Object.assign(state,{guruExpert:false,conversationType:'channel',channelKey:'sales',
    supportIds:[supportAccount,riteshAccount],participantIds:[id(99),supportAccount,riteshAccount]});
  try {
    state.attempts.length=0;
    const response=await group();
    assert.equal(response.status,201);
    assert.deepEqual((await response.json()).message.mentions,[supportAccount,riteshAccount]);
    assert.deepEqual(state.attempts.find(a=>a[0]==='chat-notification')[1].map(x=>x.user_id),[supportAccount,riteshAccount]);
    assert.deepEqual(state.attempts.find(a=>a[0]==='push').slice(1).filter((_,i)=>i!==1),[[supportAccount,riteshAccount],stark]);
    assert.match(state.attempts.find(a=>a[0]==='push')[2].body,/Open Setu Chat/);
    assert.doesNotMatch(state.attempts.find(a=>a[0]==='push')[2].body,/isolated inspection/);
    state.attempts.length=0;
    assert.equal((await group({mention_support:false})).status,201);
    assert.ok(!state.attempts.some(a=>a[0]==='chat-notification'));
    state.attempts.length=0; state.participantIds=[supportAccount,id(99)];
    assert.equal((await group()).status,409);
    assert.equal(state.attempts.length,0);
    state.participantIds=[supportAccount,riteshAccount];state.supportIds=[supportAccount];
    assert.equal((await group()).status,409);
    state.supportIds=[supportAccount,riteshAccount];state.activeSender=false;
    assert.equal((await group()).status,403);
    state.activeSender=true;state.guruExpert=true;
    assert.equal((await group()).status,422);
    state.guruExpert=false;state.channelKey='approvals';
    assert.equal((await group()).status,422);
    state.channelKey='sales';state.actor=supportAccount;state.participantIds=[riteshAccount,id(99)];
    assert.equal((await group()).status,201);
    assert.deepEqual(state.attempts.find(a=>a[0]==='chat-notification')[1].map(x=>x.user_id),[riteshAccount]);
  } finally {
    Object.assign(state,{conversationType:undefined,channelKey:undefined,participantIds:undefined,
      supportIds:undefined,actor:undefined,activeSender:undefined,guruExpert:false});
  }
});
