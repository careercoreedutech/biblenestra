// SOCIALS SEARCH (client, 28 Nov): GET /posts/search finds posts by text, #hashtag / topic and author; never shows
// removed posts or blocked people.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';
import { makeDb } from '../dev/local-env.mjs';
import { q } from '../src/lib/db.js';

let env; const app = createApp();
before(async () => { env = { __db: await makeDb(null), AUTH_DEV_MODE: 'true' }; });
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
const post = async (u, body, topics = []) => (await q(env, "INSERT INTO posts (author_id, kind, body, topics) VALUES ($1, 'Reflection', $2, $3) RETURNING id", [await id(u), body, topics]))[0].id;
const search = async (u, term) => (await call(u, 'GET', `/posts/search?q=${encodeURIComponent(term)}`)).json;

test('finds posts by words, hashtag/topic and author', async () => {
  await id('ps_view');
  const a = await post('ps_ann', 'Revival meeting this Friday in Lagos');
  const b = await post('ps_bob', 'Morning devotion', ['prayer']);
  await q(env, "UPDATE users SET handle = 'pastor_bob', display_name = 'Pastor Bob' WHERE id = $1", [ids.ps_bob]);
  assert.deepEqual((await search('ps_view', 'revival')).items.map((p) => p.id), [a]);
  assert.ok((await search('ps_view', '#prayer')).items.some((p) => p.id === b), 'topic via hashtag');
  assert.ok((await search('ps_view', '@pastor_bob')).items.some((p) => p.id === b), 'author handle');
  assert.ok((await search('ps_view', 'Pastor Bob')).items.some((p) => p.id === b), 'author name');
});

test('too short → nothing; removed posts and blocked authors never show', async () => {
  assert.deepEqual((await search('ps_view', 'a')).items, []);
  const gone = await post('ps_ann', 'Revival removed post');
  await q(env, 'UPDATE posts SET removed = true WHERE id = $1', [gone]);
  await post('ps_eve', 'Revival from a blocked person');
  await q(env, 'INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)', [await id('ps_view'), await id('ps_eve')]);
  const items = (await search('ps_view', 'revival')).items;
  assert.equal(items.length, 1);
  assert.ok(!items.some((p) => p.id === gone));
});

test('LIKE wildcards are matched literally', async () => {
  await post('ps_ann', 'Nothing special here');
  assert.deepEqual((await search('ps_view', '%%')).items, []);
  assert.deepEqual((await search('ps_view', '__')).items, []);
});
