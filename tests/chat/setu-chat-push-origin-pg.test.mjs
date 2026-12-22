import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const modulePath = process.env.S52_PGLITE_MODULE;

test('push origin migration preserves Preview devices and still denies browser table access', { skip: !modulePath }, async () => {
  const { PGlite } = await import(modulePath);
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create table auth.users(id uuid primary key);
      create table public.organizations(id uuid primary key);
      create table public.chat_messages(id uuid primary key);
      insert into public.chat_messages values ('33333333-3333-3333-3333-333333333333');
      insert into auth.users values ('11111111-1111-1111-1111-111111111111');
      insert into public.organizations values ('22222222-2222-2222-2222-222222222222');
    `);
    const insert = (origin, suffix) => db.query(`
      insert into public.setu_chat_push_subscriptions (organization_id,user_id,origin,endpoint,auth_key,p256dh)
      values ('22222222-2222-2222-2222-222222222222','11111111-1111-1111-1111-111111111111',$1,$2,repeat('A',22),repeat('B',87))
    `, [origin, 'https://web.push.apple.com/' + suffix]);
    await db.exec(readFileSync('supabase/migrations/20261221211506_setu_chat_push_subscriptions.sql', 'utf8'));
    await insert('https://setu-flow-protected-preview.vercel.app', 'preview');
    await assert.rejects(insert('https://www.setuflowcrm.com', 'old'), { code: '23514' });
    await db.exec(readFileSync('supabase/migrations/20261223090000_s54_setu_chat_push_production_origin.sql', 'utf8'));
    await db.exec('SET ROLE service_role');
    await insert('https://www.setuflowcrm.com', 'prod');
    for (const foreign of ['https://mail.setuflowcrm.com', 'https://setuflowcrm.com', 'https://www.setuflowcrm.com.evil.test', 'http://www.setuflowcrm.com']) {
      await assert.rejects(insert(foreign, foreign), { code: '23514' });
    }
    const { rows } = await db.query('select origin from public.setu_chat_push_subscriptions order by origin');
    assert.deepEqual(rows, [{ origin: 'https://setu-flow-protected-preview.vercel.app' }, { origin: 'https://www.setuflowcrm.com' }]);
    await db.exec('RESET ROLE');
    await db.exec(readFileSync('supabase/migrations/20261223110000_s54_chat_message_alerts.sql', 'utf8'));
    await db.exec('SET ROLE service_role');
    const preferences = await db.query('select message_alerts from public.setu_chat_push_subscriptions');
    assert.deepEqual(preferences.rows, [{ message_alerts: false }, { message_alerts: false }]);
    const claim = "insert into public.setu_chat_pricing_push_claims values ('33333333-3333-3333-3333-333333333333') on conflict do nothing returning message_id";
    assert.equal((await db.query(claim)).rows.length,1);
    assert.equal((await db.query(claim)).rows.length,0);
    await db.exec('RESET ROLE; SET ROLE authenticated');
    await assert.rejects(db.query('select * from public.setu_chat_pricing_push_claims'), { code: '42501' });
    await assert.rejects(db.query('select * from public.setu_chat_push_subscriptions'), { code: '42501' });
    await db.exec('RESET ROLE; SET ROLE anon');
    await assert.rejects(db.query('select * from public.setu_chat_push_subscriptions'), { code: '42501' });
  } finally {
    await db.close();
  }
});
