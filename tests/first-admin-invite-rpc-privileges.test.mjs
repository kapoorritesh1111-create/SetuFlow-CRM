import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const migrationId = '20261205175418_s52_invitation_finalizer_service_role';
const migration = new URL(`../supabase/migrations/${migrationId}.sql`, import.meta.url);
const rollback = new URL(`../supabase/rollbacks/${migrationId}.sql`, import.meta.url);

test('invitation finalizer grants are narrowed without changing the function body', async () => {
  const sql = await readFile(migration, 'utf8');
  assert.match(sql, /revoke execute on function public\.app_finalize_invitation_acceptance_tx\(jsonb\)\s+from public, anon, authenticated;/i);
  assert.match(sql, /grant execute on function public\.app_finalize_invitation_acceptance_tx\(jsonb\)\s+to service_role;/i);
  assert.doesNotMatch(sql, /\b(?:create|drop|alter)\s+function\b/i);
  assert.match(await readFile(rollback, 'utf8'), /grant execute on function public\.app_finalize_invitation_acceptance_tx\(jsonb\)\s+to public, authenticated;/i);
});

test('Postgres permits only the service role to execute the invitation finalizer', {
  skip: !process.env.S52_PGLITE_MODULE,
}, async () => {
  const { PGlite } = await import(process.env.S52_PGLITE_MODULE);
  const db = new PGlite();
  const permissions = async () => (await db.query(`
    select has_function_privilege('anon', 'public.app_finalize_invitation_acceptance_tx(jsonb)', 'execute') as anon,
           has_function_privilege('authenticated', 'public.app_finalize_invitation_acceptance_tx(jsonb)', 'execute') as authenticated,
           has_function_privilege('service_role', 'public.app_finalize_invitation_acceptance_tx(jsonb)', 'execute') as service_role
  `)).rows[0];
  try {
    // The placeholder function is never called. Test only its ACL changes.
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create function public.app_finalize_invitation_acceptance_tx(jsonb)
        returns boolean language sql as 'select true';
      grant execute on function public.app_finalize_invitation_acceptance_tx(jsonb)
        to authenticated, service_role;
    `);
    assert.deepEqual(await permissions(), { anon: true, authenticated: true, service_role: true });
    await db.exec(await readFile(migration, 'utf8'));
    assert.deepEqual(await permissions(), { anon: false, authenticated: false, service_role: true });
    await db.exec(await readFile(rollback, 'utf8'));
    assert.deepEqual(await permissions(), { anon: true, authenticated: true, service_role: true });
  } finally {
    await db.close();
  }
});
