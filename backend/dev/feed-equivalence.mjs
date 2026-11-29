// FEED EQUIVALENCE (dev only): prints the For you candidate order for a few viewers at a fixed snapshot, so the output of
// the old and the new ranking SQL can be diffed. Seeds fixed timestamps (no now()), so both trees see the same data.
import { makeDb } from './local-env.mjs';
import { scoredPool, arrangeFeed, feedRankingConfig } from '../src/lib/feedRanking.js';

const db = await makeDb(null);
const SEED = `
INSERT INTO users (id, clerk_id, display_name, handle, kind, coins, interests, country, city, church, created_at)
SELECT md5('user'||g)::uuid, 'dev_u'||g, 'User '||g, 'user'||g, 'person', 50,
  CASE WHEN g%3=0 THEN ARRAY['prayer','worship'] WHEN g%3=1 THEN ARRAY['bible-study'] ELSE ARRAY[]::text[] END,
  CASE WHEN g%4=0 THEN 'NG' ELSE 'GH' END, CASE WHEN g%5=0 THEN 'Lagos' END, CASE WHEN g%7=0 THEN 'Grace Church' END,
  timestamp '2026-11-20 00:00' + (g || ' minutes')::interval
FROM generate_series(1,300) g;
INSERT INTO follows (follower_id, followee_id)
SELECT md5('user'||a)::uuid, md5('user'||b)::uuid FROM (SELECT a, ((a + k*k*7) % 300)+1 AS b FROM generate_series(1,300) a, generate_series(1,6) k) x WHERE a<>b ON CONFLICT DO NOTHING;
INSERT INTO posts (id, author_id, kind, body, created_at, likes_count, comments_count, views_count, topics, video_uid, video_status, video_url)
SELECT md5('post'||g)::uuid, md5('user'||(1+(g*13)%300))::uuid,
  CASE WHEN g%4=0 THEN 'Prayer' WHEN g%4=1 THEN 'Study' ELSE 'Reflection' END,
  CASE WHEN g%3=0 THEN 'Please pray for the church' WHEN g%3=1 THEN 'Bible study on Romans' ELSE 'A devotional thought ' || g END,
  timestamp '2026-11-29 00:00' - (g || ' minutes')::interval,
  g%9, g%4, g%50, CASE WHEN g%3=0 THEN ARRAY['prayer'] WHEN g%3=1 THEN ARRAY['bible-study'] ELSE ARRAY['devotionals'] END,
  CASE WHEN g%25=0 THEN 'vid'||g END, CASE WHEN g%25=0 THEN 'ready' END, CASE WHEN g%25=0 THEN 'https://example.com/v.mp4' END
FROM generate_series(1,1500) g;
INSERT INTO reactions (post_id, user_id, reaction)
SELECT md5('post'||g)::uuid, md5('user'||(1+((g*3+k*17)%300)))::uuid, 'like' FROM generate_series(1,1500) g, generate_series(1,3) k ON CONFLICT DO NOTHING;
INSERT INTO comments (post_id, author_id, body, created_at)
SELECT md5('post'||g)::uuid, md5('user'||(1+(g*7)%300))::uuid, 'c '||g, timestamp '2026-11-29 00:00' - (g || ' minutes')::interval FROM generate_series(1,1500,3) g;
INSERT INTO prayers (id, author_id, title, body, audience, status, created_at)
SELECT md5('prayer'||g)::uuid, md5('user'||(1+g%300))::uuid, 'P '||g, 'x', 'Public', 'active', timestamp '2026-11-25 00:00' - (g || ' minutes')::interval FROM generate_series(1,200) g;
INSERT INTO prayer_intercessions (prayer_id, user_id) SELECT md5('prayer'||g)::uuid, md5('user'||(1+(g*5)%300))::uuid FROM generate_series(1,200) g ON CONFLICT DO NOTHING;
`;
await db.pg.exec(SEED);
const env = { __db: db };
const cfg = await feedRankingConfig(env);
const snap = '2026-11-29T12:00:00.000Z';
const out = {};
for (const n of [1, 2, 4, 7, 12, 25]) {
  const id = `md5('user'||${n})::uuid`;
  const uid = (await db.query(`SELECT id, interests, country, city, church FROM users WHERE id = ${id}`))[0];
  const rows = await scoredPool(env, uid.id, uid, snap, cfg, {});
  out[`viewer${n}`] = { pool: rows.map((r) => r.id), ordered: arrangeFeed(rows, { window: cfg.window, perAuthorCap: cfg.per_author_cap, explorePct: cfg.exploration_pct }).map((r) => r.id) };
  const videos = await scoredPool(env, uid.id, uid, snap, cfg, { videosOnly: true });
  out[`videos${n}`] = videos.map((r) => r.id);
}
console.log(JSON.stringify(out));
