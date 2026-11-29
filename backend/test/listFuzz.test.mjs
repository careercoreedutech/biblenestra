// PERF / ROBUSTNESS (round 7): list endpoints must never 500 on empty, odd or hostile query parameters.
// Every combination below returns a JSON body with a status below 500 (4xx is a clean refusal, 2xx an empty or normal list).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';
import { makeDb, makeBucket } from '../dev/local-env.mjs';

let env; const app = createApp();
before(async () => {
  env = { __db: await makeDb(null), MEDIA: makeBucket(null), AUTH_DEV_MODE: 'true', ADMIN_PASSWORD: 'pw-admin', REALTIME_SECRET: 'rt' };
  // a little data: one author with posts, so the non-empty paths run too
  await call('fz_author', 'POST', '/posts', { text: 'A post about prayer and grace for the fuzz run', kind: 'Prayer' });
  await call('fz_author', 'POST', '/prayers', { title: 'Healing', body: 'For my mother', audience: 'Public' });
});

async function call(user, method, path, body) {
  const headers = { 'X-Dev-User': user };
  const init = { method, headers };
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  const res = await app.fetch(new Request(`http://api.test${path}`, init), env);
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
  return { status: res.status, json, text };
}

// one value per odd input: empty, negative, zero, huge, non-numeric, bad cursor, bad date, bad encoding, unknown enum
const PARAMS = [
  '', 'limit=', 'limit=0', 'limit=-5', 'limit=abc', 'limit=99999', 'limit=1.5',
  'cursor=', 'cursor=%%%', 'cursor=bnVsbA', 'cursor=eyJzIjoibm90IGEgZGF0ZSJ9', 'cursor=eyJzIjoiMjAyNi0wMS0wMSJ9',
  'cursor=AAAA&limit=2', 'after=garbage', 'after=2026-13-45T99:99', 'q=', 'q=%', 'q=%25%5F', 'q=%23%23', 'q=a'.repeat(1),
  'filter=nope', 'filter=constructor', 'filter=__proto__', 'filter=toString', 'order=newest', 'tz=Not/Zone', 'tzOffset=abc', 'tzOffset=99999', 'page=-1', 'status=weird', 'kind=zz',
];
const ENDPOINTS = [
  '/feed', '/feed?filter=following', '/feed?filter=communities', '/feed?filter=events',
  '/videos', '/posts/search', '/people', '/conversations', '/memberships', '/memberships/mine', '/memberships/manage',
  '/journey/stats', '/journey/achievements', '/journey/groups', '/prayers', '/prayers/support', '/coins/ledger',
  '/me/following', '/me/notifications', '/jobs', '/me/bids', '/events', '/communities', '/wishes', '/announcements',
  '/dating/discover', '/dating/likes', '/dating/matches', '/library/items', '/books/catalogue', '/ads/config',
  '/posts/embed-preview', '/me/requests', '/me/study', '/me/rhythm', '/training/videos', '/earn/status', '/plus',
];

test('list endpoints: every odd parameter combination answers without a 5xx and with JSON', async () => {
  const bad = [];
  for (const ep of ENDPOINTS) {
    for (const p of PARAMS) {
      const url = p ? `${ep}${ep.includes('?') ? '&' : '?'}${p}` : ep;
      const r = await call('fz_author', 'GET', url);
      if (r.status >= 500 || r.json === null) bad.push(`${r.status} ${url} ${String(r.text).slice(0, 120)}`);
    }
  }
  assert.deepEqual(bad, [], `these answered with a server error or non-JSON:\n${bad.join('\n')}`);
});

test('list endpoints: a stranger with no data gets empty lists, not errors', async () => {
  for (const ep of ENDPOINTS) {
    const r = await call('fz_nobody', 'GET', ep);
    assert.ok(r.status < 500, `${ep} -> ${r.status}`);
  }
});

test('odd ids in path parameters are refused cleanly', async () => {
  for (const p of ['/conversations/not-a-uuid/messages', '/posts/not-a-uuid', '/memberships/manage/not-a-uuid', '/memberships/%00', '/prayers/%20/pray']) {
    const r = await call('fz_author', p.includes('/pray') ? 'POST' : 'GET', p);
    assert.ok(r.status < 500, `${p} -> ${r.status} ${r.text.slice(0, 120)}`);
  }
});
