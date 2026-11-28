// RELATIONSHIPS & ACTIVITY in the "For you" ranking (client, 28 Nov): posts from people you chat with, your Find Love
// matches and people you pray with rank higher; what you pray about and read becomes interests; new members get a lift.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';
import { makeDb } from '../dev/local-env.mjs';
import { q } from '../src/lib/db.js';
import { viewerSignals, FEED_RANKING_DEFAULTS, checkFeedRanking } from '../src/lib/feedRanking.js';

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

test('defaults carry the new weights and the admin check accepts them', () => {
  for (const k of ['chat', 'dating', 'prayer', 'activity', 'newcomer']) assert.equal(typeof FEED_RANKING_DEFAULTS.weights[k], 'number', k);
  assert.ok(checkFeedRanking(FEED_RANKING_DEFAULTS));
});

test('viewerSignals: chat partners, matches, prayer bonds and activity topics', async () => {
  const v = await id('rv_view'); const chatA = await id('rv_chat'); const dateB = await id('rv_date');
  const prayC = await id('rv_pray'); const prayerD = await id('rv_prayed_by');
  // a one-to-one chat where the viewer wrote
  const dm = await call('rv_view', 'POST', '/conversations/dm', { userId: chatA });
  assert.equal((await call('rv_view', 'POST', `/conversations/${dm.json.id}/messages`, { text: 'Hello' })).status, 201);
  // an active Find Love match
  const [a, b] = [v, dateB].sort();
  await q(env, 'INSERT INTO dating_matches (user_a, user_b) VALUES ($1, $2)', [a, b]);
  // the viewer prayed for C's prayer; D prayed for the viewer's prayer
  const pc = (await q(env, "INSERT INTO prayers (author_id, title) VALUES ($1, 'Pray for my exams') RETURNING id", [prayC]))[0].id;
  await q(env, 'INSERT INTO prayer_intercessions (prayer_id, user_id) VALUES ($1, $2)', [pc, v]);
  const pv = (await q(env, "INSERT INTO prayers (author_id, title) VALUES ($1, 'Healing for my mother') RETURNING id", [v]))[0].id;
  await q(env, 'INSERT INTO prayer_intercessions (prayer_id, user_id) VALUES ($1, $2)', [pv, prayerD]);
  // reading a commentary
  await q(env, "INSERT INTO book_progress (user_id, book_id) VALUES ($1, 'matthew-henry-concise')", [v]);

  const s = await viewerSignals(env, v);
  assert.deepEqual(s.chat, [chatA]);
  assert.deepEqual(s.dating, [dateB]);
  assert.deepEqual(s.prayer.sort(), [prayC, prayerD].sort());
  assert.ok(s.activityTopics.includes('prayer'), 'raising a prayer → prayer');
  assert.ok(s.activityTopics.includes('bible-study'), 'reading a commentary → bible study');
});

test('For you: a chat partner’s post outranks the same post from a stranger', async () => {
  const stranger = await id('rv_stranger');
  await id('rv_chat');
  // same text, same time, same engagement; only the relationship differs (jitter ≤ 1.5 < chat 3)
  const t = new Date(Date.now() - 3600e3).toISOString();
  for (const u of ['rv_chat', 'rv_stranger']) {
    await q(env, "INSERT INTO posts (author_id, kind, body, created_at) VALUES ($1, 'Reflection', 'Grace for today', $2)", [ids[u], t]);
  }
  const feed = (await call('rv_view', 'GET', '/feed?filter=forYou&limit=50')).json.items;
  const pos = (u) => feed.findIndex((p) => p.author && p.author.id === ids[u]);
  assert.ok(pos('rv_chat') >= 0 && pos('rv_stranger') >= 0, 'both posts are in the feed');
  assert.ok(pos('rv_chat') < pos('rv_stranger'), 'the chat partner comes first');
  assert.ok(stranger);
});
