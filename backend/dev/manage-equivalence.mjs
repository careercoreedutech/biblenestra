// MANAGE EQUIVALENCE (dev only): prints GET /memberships/manage and GET /memberships/manage/:id as the owner (admin) for a
// deterministic seed, so the output of the old and the new code can be diffed byte for byte.
import { createApp } from '../src/index.js';
import { makeDb, makeBucket } from './local-env.mjs';

const db = await makeDb(null);
const env = { __db: db, MEDIA: makeBucket(null), AUTH_DEV_MODE: 'true', ADMIN_PASSWORD: 'pw-admin', REALTIME_SECRET: 'rt' };
const T = "timestamp '2026-11-20 10:00'";
await db.pg.exec(`
INSERT INTO users (id, clerk_id, display_name, handle, kind, coins, role, created_at)
SELECT md5('user'||g)::uuid, 'dev_u'||g, 'User '||g, 'user'||g, 'person', 50, CASE WHEN g = 2 THEN 'admin' ELSE 'user' END, ${T} + (g||' minutes')::interval
FROM generate_series(1,12) g;
INSERT INTO memberships (id, slug, title, category, headline, description, status, member_count, owner_id, published_at, created_at, updated_at, group_settings, creation_fee_required, sort_order, trending_score, rules)
SELECT md5('memb'||g)::uuid, 'club-'||g, 'Membership '||g, CASE WHEN g%2=0 THEN 'Bible Study' ELSE 'Prayer' END, 'H'||g, 'D'||g,
  CASE WHEN g = 4 THEN 'draft' ELSE 'published' END, g*3, md5('user'||(1+g%5))::uuid, ${T}, ${T}, ${T},
  CASE WHEN g%3=0 THEN '{"visibility":"private"}'::jsonb ELSE '{}'::jsonb END, g%2=1, g, g%7, 'rules '||g
FROM generate_series(1,6) g;
INSERT INTO conversations (id, kind, title, membership_id, created_at, last_message_at)
SELECT md5('chan'||g)::uuid, 'group', 'Master '||g, md5('memb'||g)::uuid, ${T}, ${T} FROM generate_series(1,6) g;
INSERT INTO conversations (id, kind, title, membership_id, created_at, last_message_at)
SELECT md5('comm'||g)::uuid, 'group', 'Exec '||g, md5('memb'||g)::uuid, ${T}, ${T} FROM generate_series(1,6) g;
UPDATE memberships m SET channel_id = md5('chan'||g)::uuid, community_id = md5('comm'||g)::uuid FROM generate_series(1,6) g WHERE m.id = md5('memb'||g)::uuid;
INSERT INTO messages (conversation_id, sender_id, kind, body, deleted, created_at)
SELECT md5('chan'||(1+g%6))::uuid, md5('user'||(1+g%5))::uuid, CASE WHEN g%9=0 THEN 'system' ELSE 'text' END, 'm'||g, g%11=0, ${T} + (g||' seconds')::interval FROM generate_series(1,120) g;
INSERT INTO messages (conversation_id, sender_id, kind, body, deleted, created_at)
SELECT md5('comm'||(1+g%6))::uuid, md5('user'||(1+g%5))::uuid, CASE WHEN g%4=0 THEN 'shared_post' ELSE 'text' END, 'c'||g, g%13=0, ${T} + (g||' seconds')::interval FROM generate_series(1,120) g;
INSERT INTO membership_plans (membership_id, name, price_minor, currency, interval, active, sort_order)
SELECT md5('memb'||g)::uuid, 'Free', 0, 'NGN', 'month', true, 0 FROM generate_series(1,6) g
UNION ALL SELECT md5('memb'||g)::uuid, 'Monthly', 500000, 'NGN', 'month', g%4 <> 0, 1 FROM generate_series(1,6) g;
INSERT INTO membership_promos (membership_id, code, kind, value, created_at) SELECT md5('memb'||g)::uuid, 'PROMO'||g, 'percent', 10, ${T} + (g||' hours')::interval FROM generate_series(1,6,2) g;
INSERT INTO membership_lessons (membership_id, position, title, kind, is_sample) SELECT md5('memb'||g)::uuid, k, 'Lesson '||k, 'text', k=1 FROM generate_series(1,6) g, generate_series(1,3) k;
INSERT INTO membership_subscriptions (membership_id, user_id, status, source, expires_at, started_at)
SELECT md5('memb'||g)::uuid, md5('user'||(1+(g*k)%12))::uuid, CASE WHEN k%3=0 THEN 'expired' ELSE 'active' END, 'test', ${T} + interval '400 days', ${T}
FROM generate_series(1,6) g, generate_series(1,4) k ON CONFLICT DO NOTHING;
INSERT INTO membership_admins (membership_id, user_id, permissions) SELECT md5('memb'||g)::uuid, md5('user'||(3+g))::uuid, '{}'::jsonb FROM generate_series(1,6,2) g ON CONFLICT DO NOTHING;
INSERT INTO membership_creation_fees (membership_id, cycle, amount_minor, paid_until, status, auto_renew)
SELECT md5('memb'||g)::uuid, 'month', 100000, ${T} + interval '30 days', 'active', false FROM generate_series(1,2) g;
`);
const app = createApp();
async function get(path, user) {
  const res = await app.fetch(new Request(`http://api.test${path}`, { headers: { 'X-Dev-User': user } }), env);
  return { status: res.status, json: await res.json() };
}
const list = await get('/memberships/manage', 'u2');
const one = await get(`/memberships/manage/${(await db.query("SELECT id FROM memberships WHERE slug='club-3'"))[0].id}`, 'u2');
console.log(JSON.stringify({ list, one }, null, 1));
