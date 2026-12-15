import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const modulePath=process.env.S52_PGLITE_MODULE;
const migration='20261208142520_s52_guru_voice_limits.sql';
const stark='b97913cb-3b95-4247-8ced-ffdc0d392d2a';
const other='c97913cb-3b95-4247-8ced-ffdc0d392d2a';
const formatUser=n=>'7bc90eb2-2c72-4dbd-a9af-'+String(n).padStart(12,'0');
const hash=n=>n.toString(16).repeat(64).slice(0,64);

test('isolated Postgres voice reservations enforce exact caps, race dedupe and metadata-only permissions', {skip:!modulePath},async()=>{
  const {PGlite}=await import(modulePath);
  const db=new PGlite();
  const reserve=async (uid,h,org=stark)=>(await db.query('select reserve_stark_guru_voice_attempt($1,$2,$3) result',[org,uid,h])).rows[0].result;
  try{
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key);
      create table public.organizations(id uuid primary key);
      create table public.organization_members(organization_id uuid,user_id uuid,is_active boolean,is_internal_support boolean);
      grant select on public.organization_members to service_role;
    `);
    await db.query('insert into public.organizations(id) values($1),($2)',[stark,other]);
    for(let i=0;i<7;i++){
      await db.query('insert into auth.users(id) values($1)',[formatUser(i)]);
      await db.query('insert into public.organization_members values($1,$2,$3,$4)',[i===4?other:stark,formatUser(i),i!==5,i===6]);
    }
    await db.exec(readFileSync('supabase/migrations/'+migration,'utf8'));
    await db.exec('set role authenticated');
    await assert.rejects(reserve(formatUser(0),hash(1)),/permission denied/);
    await assert.rejects(db.query('select * from public.stark_guru_voice_attempts'),/permission denied/);
    await db.exec('reset role; set role service_role');
    assert.equal(await reserve(formatUser(4),hash(1),other),'not_allowed');
    assert.equal(await reserve(formatUser(4),hash(1)),'not_allowed');
    assert.equal(await reserve(formatUser(5),hash(1)),'not_allowed');
    assert.equal(await reserve(formatUser(6),hash(1)),'not_allowed');
    const concurrent=await Promise.all(Array.from({length:8},()=>reserve(formatUser(0),hash(1))));
    assert.equal(concurrent.filter(x=>x==='reserved').length,1);
    assert.equal(concurrent.filter(x=>x==='duplicate').length,7);
    for(let i=2;i<=8;i++) assert.equal(await reserve(formatUser(0),hash(i)),'reserved');
    assert.equal(await reserve(formatUser(0),hash(9)),'limited');
    for(const [uid,limit] of [[1,8],[2,8],[3,6]]) {
      for(let i=1;i<=limit;i++) assert.equal(await reserve(formatUser(uid),hash(i)),'reserved');
    }
    assert.equal(await reserve(formatUser(3),hash(7)),'limited');
    assert.equal((await db.query('select count(*)::int n from public.stark_guru_voice_attempts')).rows[0].n,30);
    await db.exec('reset role');
    await db.query("update public.stark_guru_voice_attempts set attempted_at=now()-interval '25 hours' where user_id=$1",[formatUser(0)]);
    await db.exec('set role service_role');
    assert.equal(await reserve(formatUser(0),hash(1)),'reserved');
    assert.equal((await db.query('select count(*)::int n from public.stark_guru_voice_attempts')).rows[0].n,23);
    await db.exec('reset role');
    await db.exec(readFileSync('supabase/rollbacks/'+migration,'utf8'));
    assert.equal((await db.query("select to_regclass('public.stark_guru_voice_attempts') relation")).rows[0].relation,null);
  } finally { await db.close(); }
});
