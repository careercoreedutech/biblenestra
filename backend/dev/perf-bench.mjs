// PERFORMANCE BENCH (dev only, not used by the Worker): boots the API on PGlite, seeds realistic volume with SQL,
// hits the hot endpoints an app launch and normal use call, and reports queries per request (the main cost on Neon,
// one HTTPS round trip each), PGlite time, and the statements that repeat inside one request (N+1 loops).
// Usage: node dev/perf-bench.mjs [--out file.json] [--rtt 25]
import { writeFileSync } from 'node:fs';
import { createApp } from '../src/index.js';
import { makeDb, makeBucket } from './local-env.mjs';

const args = process.argv.slice(2);
const outIdx = args.indexOf('--out');
const OUT = outIdx >= 0 ? args[outIdx + 1] : null;
const rttIdx = args.indexOf('--rtt');
const RTT = rttIdx >= 0 ? Number(args[rttIdx + 1]) : 25; // assumed Neon HTTP round trip (ms), used only for the estimate column
const USER = 'u1';

const db = await makeDb(null);
const env = { __db: db, MEDIA: makeBucket(null), AUTH_DEV_MODE: 'true', ADMIN_PASSWORD: 'pw-admin', REALTIME_SECRET: 'rt' };

// Count every statement that goes through getDb(env).query (the path all routes use).
let rec = null;
const origQuery = db.query;
db.query = async (text, params) => {
  const t0 = performance.now();
  try { return await origQuery.call(db, text, params); } finally {
    if (rec) rec.push({ sql: String(text).replace(/\s+/g, ' ').trim().slice(0, 140), ms: performance.now() - t0 });
  }
};

const SEED = `
INSERT INTO users (id, clerk_id, display_name, handle, kind, coins)
SELECT md5('user'||g)::uuid, 'dev_u'||g, 'User '||g, 'user'||g, 'person', 50 FROM generate_series(1,2000) g;
INSERT INTO follows (follower_id, followee_id)
SELECT md5('user'||a)::uuid, md5('user'||b)::uuid FROM (SELECT a, ((a + k*k*7) % 2000)+1 AS b FROM generate_series(1,2000) a, generate_series(1,30) k) x WHERE a<>b ON CONFLICT DO NOTHING;
INSERT INTO posts (id, author_id, kind, body, created_at, video_uid, video_status, video_url, views_count)
SELECT md5('post'||g)::uuid, md5('user'||(1+(g*13)%2000))::uuid, 'Reflection', 'Post body number '||g||' about the Word of God and grace', now() - (g||' minutes')::interval,
  CASE WHEN g%25=0 THEN 'vid'||g END, CASE WHEN g%25=0 THEN 'ready' END, CASE WHEN g%25=0 THEN 'https://example.com/v.mp4' END, g%500
FROM generate_series(1,20000) g;
INSERT INTO reactions (post_id, user_id, reaction)
SELECT md5('post'||g)::uuid, md5('user'||(1+((g*3+k*577)%2000)))::uuid, 'like' FROM generate_series(1,20000) g, generate_series(1,4) k ON CONFLICT DO NOTHING;
UPDATE posts p SET likes_count = (SELECT count(*) FROM reactions r WHERE r.post_id = p.id);
INSERT INTO comments (post_id, author_id, body, created_at)
SELECT md5('post'||g)::uuid, md5('user'||(1+(g*7)%2000))::uuid, 'Comment '||g, now() - (g||' minutes')::interval FROM generate_series(1,20000) g;
INSERT INTO comments (post_id, author_id, body, created_at)
SELECT md5('post'||g)::uuid, md5('user'||(1+(g*11)%2000))::uuid, 'Second '||g, now() - (g||' minutes')::interval FROM generate_series(1,20000,2) g;
UPDATE posts p SET comments_count = (SELECT count(*) FROM comments c WHERE c.post_id = p.id);
INSERT INTO prayers (id, author_id, title, body, audience, status, praying_count, created_at)
SELECT md5('prayer'||g)::uuid, md5('user'||(1+g%2000))::uuid, 'Prayer '||g, 'Please pray about '||g, 'Public', 'active', g%20, now() - (g||' minutes')::interval FROM generate_series(1,3000) g;
INSERT INTO prayer_intercessions (prayer_id, user_id)
SELECT md5('prayer'||g)::uuid, md5('user'||(1+(g*5+k)%2000))::uuid FROM generate_series(1,3000) g, generate_series(1,3) k ON CONFLICT DO NOTHING;
INSERT INTO conversations (id, kind, last_message_at)
SELECT md5('conv'||g)::uuid, 'dm', now() - (g||' minutes')::interval FROM generate_series(1,1000) g;
INSERT INTO conversation_members (conversation_id, user_id)
SELECT md5('conv'||g)::uuid, md5('user'||(CASE WHEN g<=60 THEN 1 ELSE 1+((g*37)%2000) END))::uuid FROM generate_series(1,1000) g
ON CONFLICT DO NOTHING;
INSERT INTO conversation_members (conversation_id, user_id)
SELECT md5('conv'||g)::uuid, md5('user'||(1+((g*37+11)%2000)))::uuid FROM generate_series(1,1000) g ON CONFLICT DO NOTHING;
INSERT INTO messages (conversation_id, sender_id, kind, body, created_at)
SELECT md5('conv'||(1+g%1000))::uuid, md5('user'||(1+(g*11)%2000))::uuid, 'text', 'Message '||g, now() - (g||' seconds')::interval FROM generate_series(1,5000) g;
UPDATE users SET role = 'admin' WHERE clerk_id = 'dev_u2';
INSERT INTO memberships (id, slug, title, headline, description, status, member_count, owner_id, published_at, trending_score)
SELECT md5('memb'||g)::uuid, 'club-'||g, 'Membership '||g, 'Headline '||g, 'Description '||g, 'published', g%80, md5('user'||(1+g%50))::uuid, now(), g%17 FROM generate_series(1,200) g;
INSERT INTO membership_plans (membership_id, name, price_minor, currency, interval, active)
SELECT md5('memb'||g)::uuid, 'Monthly', 500000, 'NGN', 'month', true FROM generate_series(1,200) g;
`;

const t0 = performance.now();
await db.pg.exec(SEED);
console.error(`seeded in ${Math.round(performance.now() - t0)} ms`);
await db.pg.exec('ANALYZE');

const app = createApp();

async function hit(method, path, body, user = USER) {
  rec = [];
  const headers = { 'X-Dev-User': user };
  const init = { method, headers };
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  const t = performance.now();
  const res = await app.fetch(new Request(`http://api.test${path}`, init), env);
  const text = await res.text();
  const ms = performance.now() - t;
  const stmts = rec; rec = null;
  const counts = new Map();
  for (const s of stmts) counts.set(s.sql, (counts.get(s.sql) || 0) + 1);
  let worst = ['', 0];
  for (const [sql, n] of counts) if (n > worst[1]) worst = [sql, n];
  let json = null; try { json = JSON.parse(text); } catch (e) { /* not json */ }
  return { stmts, status: res.status, ms, queries: stmts.length, pgMs: stmts.reduce((a, s) => a + s.ms, 0), distinct: counts.size, repeat: worst[1], repeatSql: worst[0], bytes: text.length, json };
}

// warm once, then the median of 5 measured runs
async function timed(method, path, body, user = USER) {
  await hit(method, path, body, user);
  const runs = [];
  for (let i = 0; i < 5; i++) runs.push(await hit(method, path, body, user));
  runs.sort((a, b) => a.ms - b.ms);
  return runs[2];
}

// Discover ids the endpoints need from the seeded data (not timed)
const conv = (await db.query('SELECT id FROM conversations ORDER BY last_message_at DESC LIMIT 1'))[0].id;
const memb = (await db.query('SELECT id, slug FROM memberships ORDER BY trending_score DESC LIMIT 1'))[0];
const postId = (await db.query('SELECT id FROM posts ORDER BY created_at DESC LIMIT 1'))[0].id;
await db.query(`INSERT INTO membership_subscriptions (membership_id, user_id, plan_id, status, source)
  SELECT m.id, (SELECT id FROM users WHERE clerk_id='dev_u1'), p.id, 'active', 'test' FROM memberships m JOIN membership_plans p ON p.membership_id=m.id LIMIT 20`).catch((e) => console.error('subs seed:', e.message));

const ENDPOINTS = [
  // app launch (src/api/sync.js)
  ['GET', '/me'],
  ['GET', '/feed?limit=20'],
  ['GET', '/videos?limit=10'],
  ['GET', '/me/following'],
  ['GET', '/prayers'],
  ['GET', '/jobs'],
  ['GET', '/me/bids'],
  ['GET', '/coins/ledger'],
  ['GET', '/conversations'],
  ['GET', '/me/requests'],
  ['GET', '/communities'],
  ['GET', '/events'],
  ['GET', '/wishes'],
  ['GET', '/me/study'],
  ['GET', '/me/notifications'],
  ['GET', '/me/rhythm'],
  ['GET', '/announcements'],
  // normal use
  ['GET', '/ads/config'],
  ['GET', '/plus'],
  ['GET', '/chat/allowance'],
  ['GET', `/conversations/${conv}/messages?limit=30`],
  ['GET', '/posts/search?q=grace'],
  ['GET', '/memberships'],
  ['GET', '/memberships/mine'],
  ['GET', '/memberships/manage'],
  ['GET', '/people?q=user1'],
  ['GET', '/books/catalogue'],
  ['GET', '/dating/me'],
  ['GET', '/dating/discover'],
  ['GET', '/journey/stats'],
  ['GET', '/journey/goal'],
  ['GET', '/portfolio/me'],
  ['GET', '/library/home'],
  ['GET', '/library/categories'],
  ['GET', '/training/videos'],
  ['GET', '/earn/status'],
  ['GET', '/me/interests'],
  ['GET', `/posts/${postId}/comments`],
  ['GET', `/memberships/${memb.id}`],
  // admin (u2 is made admin in the seed): the membership manage list is the owner/admin view
  ['GET', '/memberships/manage', undefined, 'u2'],
  ['GET', `/memberships/manage/${memb.id}`, undefined, 'u2'],
];

// DETAIL=/feed?limit=20 prints every statement of one request with its PGlite time (for finding the slow SQL)
if (process.env.DETAIL) {
  const dp = process.env.DETAIL.replace('CONV', conv).replace('MEMB', memb.id).replace('POST', postId);
  await hit('GET', dp);
  const r = await hit('GET', dp);
  console.error(`status ${r.status}, ${r.queries} statements`, JSON.stringify(r.json).slice(0,300));
  for (const s of r.stmts) console.error(`${s.ms.toFixed(1).padStart(8)} ms  ${s.sql}`);
  process.exit(0);
}

const results = {};
for (const [m, p, , user] of ENDPOINTS) {
  const r = await timed(m, p, undefined, user || USER);
  const key = `${m} ${p}`;
  results[key] = { status: r.status, queries: r.queries, distinct: r.distinct, repeat: r.repeat, repeatSql: r.repeatSql, ms: +r.ms.toFixed(1), pgMs: +r.pgMs.toFixed(1), estNeonMs: Math.round(r.queries * RTT + r.ms), bytes: r.bytes };
  const row = results[key];
  console.error(`${String(row.status).padEnd(4)} q=${String(row.queries).padStart(3)} rep=${String(row.repeat).padStart(3)} ms=${String(row.ms).padStart(7)} ${key}`);
}
if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 2));
