// POST FROM A LINK, link handling (R5 video links): every common YouTube and Facebook shape, the friendly refusal
// messages, Facebook share / fb.watch resolution, and the YouTube oEmbed outcomes. The network is faked: no test
// touches YouTube or Facebook. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEmbedUrl, resolveVideoLink, buildEmbed, normalizeLink, isFacebookShare, resolveFacebookShare, EMBED_MSG } from '../src/lib/postEmbeds.js';

const YT = 'dQw4w9WgXcQ';
const CANON_YT = `https://www.youtube.com/watch?v=${YT}`;

// A fake fetch that answers from a table: url prefix → Response factory. Anything else throws (as a dead network would).
const fakeFetch = (routes, log = []) => async (url, init = {}) => {
  log.push({ url: String(url), redirect: init.redirect });
  for (const [prefix, make] of routes) if (String(url).startsWith(prefix)) return make(String(url));
  throw new Error('network is disabled in tests');
};
const json = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const html = (status, body) => () => new Response(body, { status, headers: { 'content-type': 'text/html' } });
const redirect = (location) => () => new Response(null, { status: 302, headers: { location } });
const ytOk = json(200, { title: 'Sunday teaching', author_name: 'Grace Church' });

async function refusal(promise) {
  try { await promise; } catch (e) { return e; }
  throw new Error('expected a refusal');
}

test('parseEmbedUrl: YouTube live, embed and legacy video.php shapes are accepted', () => {
  assert.deepEqual(parseEmbedUrl('https://www.youtube.com/live/jfKfPfyJRdk?si=abc'), { provider: 'youtube', videoId: 'jfKfPfyJRdk', url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk' });
  assert.equal(parseEmbedUrl('https://m.youtube.com/live/jfKfPfyJRdk').url, 'https://www.youtube.com/watch?v=jfKfPfyJRdk');
  assert.equal(parseEmbedUrl(`https://www.youtube.com/embed/${YT}`).url, CANON_YT);
  assert.equal(parseEmbedUrl('https://www.facebook.com/video.php?v=1234567890123').url, 'https://www.facebook.com/watch/?v=1234567890123');
  assert.equal(parseEmbedUrl('https://www.facebook.com/video.php?v=abc'), null);
});

test('parseEmbedUrl: share links are not playable as they are (they need resolving); unsupported YouTube pages stay null', () => {
  assert.equal(parseEmbedUrl('https://www.facebook.com/share/v/1AbCdEfGhI/'), null);
  assert.equal(parseEmbedUrl('https://www.facebook.com/share/r/1AbCdEfGhI/'), null);
  assert.equal(parseEmbedUrl('https://www.youtube.com/@RickAstleyYT'), null);
  assert.equal(parseEmbedUrl('https://www.youtube.com/channel/UC1234567890123456789012/live'), null);
  assert.equal(parseEmbedUrl('https://www.youtube.com/playlist?list=PLabc'), null);
});

test('isFacebookShare recognises share/v and share/r on every Facebook host, and nothing else', () => {
  assert.equal(isFacebookShare('https://www.facebook.com/share/v/1AbCdEfGhI/'), true);
  assert.equal(isFacebookShare('https://m.facebook.com/share/r/1AbCdEfGhI'), true);
  assert.equal(isFacebookShare('https://web.facebook.com/share/v/1AbCdEfGhI/?mibextid=x'), true);
  assert.equal(isFacebookShare('https://www.facebook.com/share/p/1AbCdEfGhI/'), false);
  assert.equal(isFacebookShare('https://fb.watch/abcDEF_12/'), false);
  assert.equal(isFacebookShare('https://evil.example/share/v/1AbCdEfGhI/'), false);
  assert.equal(isFacebookShare('javascript:alert(1)'), false);
});

test('normalizeLink adds https:// to a bare YouTube or Facebook host and leaves everything else alone', () => {
  assert.equal(normalizeLink('youtu.be/dQw4w9WgXcQ'), 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(normalizeLink('  www.youtube.com/watch?v=dQw4w9WgXcQ  '), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(normalizeLink('fb.watch/abcDEF_12/'), 'https://fb.watch/abcDEF_12/');
  assert.equal(normalizeLink('https://youtu.be/x'), 'https://youtu.be/x');
  assert.equal(normalizeLink('javascript:alert(1)'), 'javascript:alert(1)');
  assert.equal(normalizeLink('vimeo.com/123'), 'vimeo.com/123');
  assert.equal(normalizeLink(''), '');
});

test('resolveVideoLink accepts a scheme-less link and every common shape without the network', async () => {
  const env = { __fetch: async () => { throw new Error('no network'); } };
  assert.equal((await resolveVideoLink(env, 'youtu.be/dQw4w9WgXcQ')).url, CANON_YT);
  assert.equal((await resolveVideoLink(env, `youtube.com/shorts/${YT}`)).url, CANON_YT);
  assert.equal((await resolveVideoLink(env, `https://m.youtube.com/watch?v=${YT}`)).url, CANON_YT);
  assert.equal((await resolveVideoLink(env, 'https://www.facebook.com/reel/5551234567')).url, 'https://www.facebook.com/reel/5551234567/');
  assert.equal((await resolveVideoLink(env, 'https://m.facebook.com/reel/5551234567')).url, 'https://www.facebook.com/reel/5551234567/');
});

test('resolveVideoLink refusals: friendly messages, all BAD_EMBED', async () => {
  const env = { __fetch: async () => { throw new Error('no network'); } };
  const cases = [
    ['', EMBED_MSG.paste],
    ['hello there', EMBED_MSG.paste],
    ['https://vimeo.com/123456789', EMBED_MSG.paste],
    ['vimeo.com/123456789', EMBED_MSG.paste],
    ['javascript:alert(1)', EMBED_MSG.paste],
    ['https://www.youtube.com/@RickAstleyYT', EMBED_MSG.notVideo],
    ['https://www.youtube.com/channel/UC1234567890123456789012/live', EMBED_MSG.notVideo],
    ['https://www.facebook.com/SomeChurch/posts/1234567890123', EMBED_MSG.notVideo],
    ['https://www.facebook.com/groups/123/permalink/456', EMBED_MSG.notVideo],
  ];
  for (const [raw, msg] of cases) {
    const err = await refusal(resolveVideoLink(env, raw));
    assert.equal(err.code, 'BAD_EMBED', raw);
    assert.equal(err.message, msg, raw);
  }
});

test('Facebook share link: resolved by redirect (manual, Facebook hosts only, at most three hops)', async () => {
  const log = [];
  const env = { __fetch: fakeFetch([
    ['https://www.facebook.com/share/v/1AbCdEfGhI', redirect('https://www.facebook.com/SomeChurch/videos/1234567890123/')],
  ], log) };
  const e = await resolveVideoLink(env, 'https://www.facebook.com/share/v/1AbCdEfGhI/');
  assert.deepEqual(e, { provider: 'facebook', videoId: '1234567890123', url: 'https://www.facebook.com/SomeChurch/videos/1234567890123/' });
  assert.equal(log[0].redirect, 'manual', 'redirects are read, not followed blindly');
});

test('Facebook share link: a redirect to a Facebook reel is followed one hop, a redirect off Facebook is not', async () => {
  const env1 = { __fetch: fakeFetch([
    ['https://www.facebook.com/share/r/1AbCdEfGhI', redirect('https://m.facebook.com/login/?next=https%3A%2F%2Fwww.facebook.com%2Freel%2F5551234567')],
    ['https://m.facebook.com/login', redirect('https://www.facebook.com/reel/5551234567')],
  ]) };
  assert.equal((await resolveVideoLink(env1, 'https://www.facebook.com/share/r/1AbCdEfGhI/')).url, 'https://www.facebook.com/reel/5551234567/');

  const env2 = { __fetch: fakeFetch([['https://www.facebook.com/share/r/1AbCdEfGhI', redirect('https://evil.example/reel/5551234567')]]) };
  const err = await refusal(resolveVideoLink(env2, 'https://www.facebook.com/share/r/1AbCdEfGhI/'));
  assert.equal(err.message, EMBED_MSG.fbPrivate);
});

test('Facebook share link: a 200 page names its canonical video in og:url; a login wall gives the private message', async () => {
  const page = '<html><head><meta property="og:url" content="https://www.facebook.com/SomeChurch/videos/sermon/1234567890123/"><title>x</title></head></html>';
  const ok = { __fetch: fakeFetch([['https://www.facebook.com/share/v/1AbCdEfGhI', html(200, page)]]) };
  assert.equal((await resolveVideoLink(ok, 'https://www.facebook.com/share/v/1AbCdEfGhI/')).videoId, '1234567890123');

  const wall = { __fetch: fakeFetch([['https://www.facebook.com/share/v/1AbCdEfGhI', html(200, '<html><title>Log in</title></html>')]]) };
  assert.equal((await refusal(resolveVideoLink(wall, 'https://www.facebook.com/share/v/1AbCdEfGhI/'))).message, EMBED_MSG.fbPrivate);

  const gone = { __fetch: fakeFetch([['https://www.facebook.com/share/v/1AbCdEfGhI', html(400, 'Error')]]) };
  assert.equal((await refusal(resolveVideoLink(gone, 'https://www.facebook.com/share/v/1AbCdEfGhI/'))).message, EMBED_MSG.fbPrivate);
});

test('Facebook share link: when Facebook cannot be reached the author is told to try again (not that the video is private)', async () => {
  const env = { __fetch: async () => { throw new Error('down'); } };
  const err = await refusal(resolveVideoLink(env, 'https://www.facebook.com/share/v/1AbCdEfGhI/'));
  assert.equal(err.code, 'BAD_EMBED');
  assert.equal(err.message, EMBED_MSG.fbCheck);
});

test('fb.watch: resolved to the canonical address when Facebook answers, and kept as typed when it does not', async () => {
  const yes = { __fetch: fakeFetch([['https://fb.watch/abcDEF_12', redirect('https://www.facebook.com/reel/5551234567/')]]) };
  assert.equal((await resolveVideoLink(yes, 'https://fb.watch/abcDEF_12/')).url, 'https://www.facebook.com/reel/5551234567/');
  const no = { __fetch: async () => { throw new Error('down'); } };
  assert.equal((await resolveVideoLink(no, 'https://fb.watch/abcDEF_12/')).url, 'https://fb.watch/abcDEF_12/');
});

test('resolveFacebookShare gives up after three hops and never follows a loop forever', async () => {
  let n = 0;
  const env = { __fetch: async (url) => { n += 1; return new Response(null, { status: 302, headers: { location: `https://www.facebook.com/hop${n}` } }); } };
  assert.equal(await resolveFacebookShare(env, 'https://www.facebook.com/share/v/1AbCdEfGhI'), null);
  assert.equal(n, 4, 'the first request plus three hops');
});

test('YouTube oEmbed: a definitive refusal (400/401/403/404) is a friendly BAD_EMBED; a 5xx still gives a playable card', async () => {
  for (const status of [400, 401, 403, 404]) {
    const env = { __fetch: fakeFetch([['https://www.youtube.com/oembed', json(status, {})]]) };
    const err = await refusal(buildEmbed(env, { url: `https://youtu.be/${YT}` }));
    assert.equal(err.code, 'BAD_EMBED');
    assert.equal(err.message, EMBED_MSG.ytPrivate, String(status));
  }
  const flaky = { __fetch: fakeFetch([['https://www.youtube.com/oembed', json(503, {})]]) };
  const e = await buildEmbed(flaky, { url: `https://www.youtube.com/watch?v=${YT}` });
  assert.equal(e.title, null);
  assert.equal(e.videoId, YT);
});

test('YouTube oEmbed: a successful lookup is cached; a refusal is never cached as a success', async () => {
  const id = 'Cache0000aa';
  let calls = 0;
  const env = { __fetch: async () => { calls += 1; return calls === 1 ? json(404, {})() : ytOk(); } };
  await refusal(buildEmbed(env, { url: `https://www.youtube.com/watch?v=${id}` }));
  const second = await buildEmbed(env, { url: `https://www.youtube.com/watch?v=${id}` });
  assert.equal(second.title, 'Sunday teaching', 'the refusal was not remembered; the retry succeeded');
  const third = await buildEmbed(env, { url: `https://www.youtube.com/watch?v=${id}` });
  assert.equal(third.title, 'Sunday teaching');
  assert.equal(calls, 2, 'the successful answer is cached');
});

test('live YouTube link builds the same stored embed as the watch link', async () => {
  const id = 'Live00000bb';
  const env = { __fetch: fakeFetch([['https://www.youtube.com/oembed', ytOk]]) };
  const e = await buildEmbed(env, { url: `https://www.youtube.com/live/${id}?si=x` });
  assert.equal(e.url, `https://www.youtube.com/watch?v=${id}`);
  assert.equal(e.videoId, id);
  assert.equal(e.thumbnailUrl, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`);
});
