const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { require: load } = require('tsx/cjs/api');

const stark = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const expert = 'aaaaaaaa-1111-4111-8111-111111111111';
const otherOwner = 'bbbbbbbb-1111-4111-8111-111111111111';
const user = (id, org = stark, active = true) => ({
  user:{id}, organization:{id:org}, membership:{is_active:active, role:'owner'},
});

let workspace, failLookup;
const calls = [];
const original = Module._load;
Module._load = function(name, ...args) {
  if (name === '@/lib/workspace/auth') return {getWorkspaceAccess: async () => workspace};
  if (name === '@/lib/supabase/server') return { createClient: async () => ({}) };
  if (name === '@/lib/supabase/admin') return { createAdminSupabaseClient: () => ({
    rpc: async (fn, {p_actor}) => {
      calls.push({fn,p_actor});
      return failLookup ? {error:{message:'private diagnostic'}} : {
        data:[{expert_user_id:expert,can_publish:p_actor===expert}],
      };
    },
  }) };
  return original.call(this, name, ...args);
};
let getGuruLearningAccess;
try { ({getGuruLearningAccess} = load('../../src/lib/setu-guru/learning-access.server.ts', __filename)); }
finally { Module._load = original; }

test('the regular named expert session uses its own ID, not a support or owner-role override', async () => {
  process.env.VERCEL_ENV = 'preview';
  failLookup = false;
  calls.length = 0;
  workspace = user(expert);
  assert.equal((await getGuruLearningAccess()).canPublish,true);
  workspace = user(otherOwner);
  assert.equal((await getGuruLearningAccess()).canPublish,false);
  workspace = user(expert,'cccccccc-1111-4111-8111-111111111111');
  assert.equal(await getGuruLearningAccess(),null);
  workspace = user(expert,stark,false);
  assert.equal(await getGuruLearningAccess(),null);
  assert.deepEqual(calls,[
    {fn:'app_s52_guru_pilot_access',p_actor:expert},
    {fn:'app_s52_guru_pilot_access',p_actor:otherOwner},
  ]);
});

test('production remains explicitly opted in and a lookup error never creates permissions', async () => {
  process.env.VERCEL_ENV = 'production';
  delete process.env.SETU_GURU_LEARNING_ENABLED;
  workspace = user(expert);
  calls.length = 0;
  assert.equal(await getGuruLearningAccess(),null);
  assert.equal(calls.length,0);
  process.env.SETU_GURU_LEARNING_ENABLED = '1';
  failLookup = true;
  assert.equal(await getGuruLearningAccess(),null);
  await assert.rejects(getGuruLearningAccess({reportUnavailable:true}),{message:'Guru access unavailable'});
});
