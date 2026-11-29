// DELETE A MEMBERSHIP (client, 29 Nov): the owner can delete from a long-press or from settings. Refused while other
// people still have PAID access; otherwise a soft delete (archived, gone from the catalogue and the owner's list).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';
import { makeDb, makeBucket } from '../dev/local-env.mjs';
import { q, one } from '../src/lib/db.js';

let env; const app = createApp();
before(async () => {
  env = { __db: await makeDb(null), MEDIA: makeBucket(null), AUTH_DEV_MODE: 'true', MEMBERSHIPS_PUBLIC_CREATION: 'true' };
});
async function call(user, method, path, body) {
  const h = { 'X-Dev-User': user };
  let b;
  if (body !== undefined) { b = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  const res = await app.fetch(new Request(`http://api.test${path}`, { method, headers: h, body: b }), env);
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch (e) { json = text; }
  return { status: res.status, json };
}
const ids = {};
const id = async (u) => (ids[u] ||= (await call(u, 'GET', '/me')).json.id);
async function make(owner, title) {
  await q(env, `INSERT INTO creator_plan_subscriptions (user_id, plan_id) VALUES ($1, 'free') ON CONFLICT (user_id) DO NOTHING`, [await id(owner)]);
  const r = await call(owner, 'POST', '/memberships/manage', { title, headline: 'Test' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json;
}
const listed = async (u) => (await call(u, 'GET', '/memberships/manage')).json.items.map((m) => m.id);

test('the owner deletes a membership with no paid members: archived and gone from their list', async () => {
  const m = await make('md_owner', 'Delete Me');
  assert.ok((await listed('md_owner')).includes(m.id));
  const del = await call('md_owner', 'DELETE', `/memberships/manage/${m.id}`);
  assert.equal(del.status, 200);
  assert.ok(!(await listed('md_owner')).includes(m.id));
  const row = await one(env, 'SELECT status, group_settings FROM memberships WHERE id = $1', [m.id]);
  assert.equal(row.status, 'archived');
  const gs = typeof row.group_settings === 'string' ? JSON.parse(row.group_settings) : row.group_settings;
  assert.ok(gs.deletedAt, 'marked deleted, the row is kept for the records');
});

test('someone else cannot delete it', async () => {
  const m = await make('md_owner', 'Not Yours');
  await id('md_other');
  const r = await call('md_other', 'DELETE', `/memberships/manage/${m.id}`);
  assert.equal(r.status, 403);
  assert.ok((await listed('md_owner')).includes(m.id));
});

test('refused while a member still has paid access; allowed once it has ended', async () => {
  const m = await make('md_owner', 'Paid Circle');
  const payer = await id('md_payer');
  await q(env, `INSERT INTO membership_subscriptions (membership_id, user_id, status, source, amount_minor, currency, expires_at)
    VALUES ($1, $2, 'active', 'test', 500000, 'NGN', now() + interval '10 days')`, [m.id, payer]);
  const r = await call('md_owner', 'DELETE', `/memberships/manage/${m.id}`);
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'HAS_PAID_MEMBERS');
  assert.match(r.json.error, /1 member has paid access/);
  // a free member never blocks a delete, and an ended paid period no longer does
  await q(env, `UPDATE membership_subscriptions SET expires_at = now() - interval '1 day' WHERE membership_id = $1`, [m.id]);
  assert.equal((await call('md_owner', 'DELETE', `/memberships/manage/${m.id}`)).status, 200);
});

test('a platform admin can force a delete', async () => {
  const m = await make('md_owner', 'Forced');
  await q(env, `UPDATE users SET role = 'admin' WHERE id = $1`, [await id('md_admin')]);
  await q(env, `INSERT INTO membership_subscriptions (membership_id, user_id, status, source, amount_minor, currency, expires_at)
    VALUES ($1, $2, 'active', 'test', 500000, 'NGN', now() + interval '10 days')`, [m.id, await id('md_payer')]);
  assert.equal((await call('md_admin', 'DELETE', `/memberships/manage/${m.id}`)).status, 409);
  assert.equal((await call('md_admin', 'DELETE', `/memberships/manage/${m.id}?force=1`)).status, 200);
});
