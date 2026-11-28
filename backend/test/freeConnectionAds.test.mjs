// FREE CONNECTION ADS (client, 28 Nov: "even at free connections, they should see ads"): POST /conversations/dm answers
// freeConnection: true when a free user opens a NEW chat that uses one of the free platform slots, so the app plays an
// ad. @username contacts, existing chats and Plus members are never flagged; CHAT_FREE_CONNECTION_AD=false turns it off.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';
import { makeDb, makeBucket } from '../dev/local-env.mjs';
import { q } from '../src/lib/db.js';

let env; const app = createApp();
before(async () => { env = { __db: await makeDb(null), MEDIA: makeBucket(null), AUTH_DEV_MODE: 'true' }; });
async function call(user, method, path, body, extraEnv) {
  const h = { 'X-Dev-User': user };
  let b;
  if (body !== undefined) { b = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  const res = await app.fetch(new Request(`http://api.test${path}`, { method, headers: h, body: b }), extraEnv ? { ...env, ...extraEnv } : env);
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch (e) { json = text; }
  return { status: res.status, json };
}
const ids = {};
const id = async (u) => (ids[u] ||= (await call(u, 'GET', '/me')).json.id);
const dm = async (from, to, extraEnv) => call(from, 'POST', '/conversations/dm', { userId: await id(to) }, extraEnv);

test('a new chat with a platform user is a free connection (ad), reopening it is not', async () => {
  const first = await dm('fc_amy', 'fc_bo');
  assert.equal(first.status, 201);
  assert.equal(first.json.freeConnection, true);
  const again = await dm('fc_amy', 'fc_bo');
  assert.equal(again.json.isNew, false);
  assert.equal(again.json.freeConnection, undefined, 'an existing chat never plays the ad again');
});

test('an exact @username contact is never a free connection', async () => {
  await id('fc_cy');
  await q(env, 'UPDATE users SET handle = $2 WHERE id = $1', [ids.fc_cy, 'fc_cy']);
  assert.equal((await call('fc_amy', 'POST', '/contacts/by-handle', { handle: '@fc_cy' })).status, 201);
  const r = await dm('fc_amy', 'fc_cy');
  assert.equal(r.status, 201);
  assert.equal(r.json.freeConnection, false);
});

test('Plus members are never flagged', async () => {
  await id('fc_plus');
  await q(env, "UPDATE users SET premium = true, premium_until = now() + interval '30 days' WHERE id = $1", [ids.fc_plus]).catch(async () => {
    await q(env, 'UPDATE users SET premium = true WHERE id = $1', [ids.fc_plus]);
  });
  const r = await dm('fc_plus', 'fc_dee');
  assert.equal(r.status, 201);
  assert.equal(r.json.freeConnection, false);
});

test('CHAT_FREE_CONNECTION_AD=false switches the ad off', async () => {
  const r = await dm('fc_amy', 'fc_eve', { CHAT_FREE_CONNECTION_AD: 'false' });
  assert.equal(r.status, 201);
  assert.equal(r.json.freeConnection, false);
});
