// POST FROM A LINK (dev update v1). A video from YouTube or Facebook is never downloaded or re-hosted: a post keeps
// only the provider, the canonical watch URL and display text, and the app plays the provider's own embed.
//   parseEmbedUrl(raw)        → { provider, videoId, url } | null   (exact allow-list; anything else is null, no network)
//   resolveVideoLink(env, raw)→ the same object, or throws BAD_EMBED with a friendly message (adds the scheme to a
//                               bare host, resolves Facebook share and fb.watch links, classifies the refusal)
//   buildEmbed(env, input)    → the stored embed object, validated (YouTube metadata fetched server-side, cached)
//   previewEmbed(env, raw)    → the same object for the composer's preview card
// Stored shape: { provider: 'youtube' | 'facebook', url, videoId, thumbnailUrl, title, authorName }
import { bad } from './http.js';

export const EMBED_PROVIDERS = ['youtube', 'facebook'];

// Friendly messages (the server's error text is shown to the author as is). Every refusal keeps the code BAD_EMBED.
export const EMBED_MSG = {
  paste: 'Paste a YouTube or Facebook video link.',
  notVideo: "This link isn't a video we can show.",
  fbPrivate: 'That Facebook video is private or not available to embed.',
  fbCheck: "We couldn't check that Facebook link just now. Try again in a moment.",
  ytPrivate: "That YouTube video is private, removed or can't be embedded.",
};

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const FB_NUM = /^[0-9]{5,30}$/;
const FB_SLUG = /^[A-Za-z0-9._-]{1,120}$/;
const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const FB_HOSTS = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'fb.watch']);
const MAX_URL = 500;
const TTL_MS = 6 * 60 * 60 * 1000;
const FETCH_MS = 6000;
const FB_MAX_HOPS = 3;
const FB_MAX_HTML = 400000;
const FB_UA = 'Mozilla/5.0 (compatible; BibleNestra/1.0; +https://biblenestra.app)';
const memo = new Map(); // canonical YouTube url → { at, meta } (successful lookups only)

const yt = (id) => ({ provider: 'youtube', videoId: id, url: `https://www.youtube.com/watch?v=${id}` });
const fb = (id, url) => ({ provider: 'facebook', videoId: id, url });

/** Exact allow-list. Accepts https/http only, no credentials, no ports, no other hosts or paths. */
export function parseEmbedUrl(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s || s.length > MAX_URL || /\s/.test(s)) return null;
  let u;
  try { u = new URL(s); } catch (e) { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);

  if (YT_HOSTS.has(host)) {
    if (parts.length === 1 && parts[0] === 'watch') {
      const id = u.searchParams.get('v') || '';
      return YT_ID.test(id) ? yt(id) : null;
    }
    // /shorts/ID, /live/ID (a live stream or its replay) and /embed/ID all name one video
    if (parts.length === 2 && ['shorts', 'live', 'embed'].includes(parts[0]) && YT_ID.test(parts[1])) return yt(parts[1]);
    return null;
  }
  if (host === 'youtu.be') {
    return parts.length === 1 && YT_ID.test(parts[0]) ? yt(parts[0]) : null;
  }
  if (FB_HOSTS.has(host)) {
    if (host === 'fb.watch') {
      return parts.length === 1 && FB_SLUG.test(parts[0]) ? fb(parts[0], `https://fb.watch/${parts[0]}/`) : null;
    }
    if (parts.length === 1 && parts[0] === 'watch') {
      const id = u.searchParams.get('v') || '';
      return FB_NUM.test(id) ? fb(id, `https://www.facebook.com/watch/?v=${id}`) : null;
    }
    // legacy /video.php?v=ID
    if (parts.length === 1 && parts[0] === 'video.php') {
      const id = u.searchParams.get('v') || '';
      return FB_NUM.test(id) ? fb(id, `https://www.facebook.com/watch/?v=${id}`) : null;
    }
    if (parts.length === 2 && parts[0] === 'reel' && FB_NUM.test(parts[1])) {
      return fb(parts[1], `https://www.facebook.com/reel/${parts[1]}/`);
    }
    // /{page}/videos/{id}  or  /{page}/videos/{slug}/{id}
    const last = parts[parts.length - 1] || '';
    if ((parts.length === 3 || parts.length === 4) && FB_SLUG.test(parts[0]) && parts[1] === 'videos'
      && FB_NUM.test(last) && (parts.length === 3 || FB_SLUG.test(parts[2]))) {
      return fb(last, `https://www.facebook.com/${parts.join('/')}/`);
    }
    return null;
  }
  return null;
}

/** Facebook share link (/share/v/… or /share/r/…): not playable as it is; it must be resolved to its canonical URL */
export function isFacebookShare(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch (e) { return false; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return false;
  const host = u.hostname.toLowerCase();
  if (!FB_HOSTS.has(host) || host === 'fb.watch') return false;
  const parts = u.pathname.split('/').filter(Boolean);
  return parts.length === 3 && parts[0] === 'share' && (parts[1] === 'v' || parts[1] === 'r') && FB_SLUG.test(parts[2]);
}

/** Plain display text: control characters removed, trimmed, capped */
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || null;

const fetcher = (env) => (env && env.__fetch) || fetch;

/** A pasted link with no scheme ("youtu.be/x", "www.youtube.com/watch?v=x") gets https:// so it can be checked */
export function normalizeLink(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  if (/^(www\.|m\.|web\.|mobile\.)?(youtube\.com|youtu\.be|facebook\.com|fb\.watch)\//i.test(s)) return `https://${s}`;
  return s;
}

/** Fetch with a timeout. The test env can inject `__fetch`, so the suite never touches the network. */
async function timedFetch(env, url, init = {}) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), FETCH_MS) : null;
  try {
    return await fetcher(env)(url, { ...init, signal: ctrl ? ctrl.signal : undefined });
  } finally { if (timer) clearTimeout(timer); }
}

/**
 * Follow a Facebook share / fb.watch link (at most FB_MAX_HOPS redirects, Facebook hosts only) to its canonical video URL.
 * → the parsed embed ({ provider, videoId, url }) or null when Facebook doesn't show a video (login wall, not found).
 * Throws when the network fails, so the caller can tell "not a video" from "couldn't check".
 */
export async function resolveFacebookShare(env, startUrl) {
  let current = startUrl;
  for (let hop = 0; hop <= FB_MAX_HOPS; hop++) {
    const res = await timedFetch(env, current, { redirect: 'manual', headers: { 'User-Agent': FB_UA, Accept: 'text/html,*/*;q=0.8' } });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers && res.headers.get ? res.headers.get('location') : null;
      if (!loc) return null;
      let next;
      try { next = new URL(loc, current).toString(); } catch (e) { return null; }
      const p = parseEmbedUrl(next);
      if (p && p.provider === 'facebook') return p;
      let host = '';
      try { host = new URL(next).hostname.toLowerCase(); } catch (e) { return null; }
      if (!FB_HOSTS.has(host)) return null; // never follow a redirect off Facebook
      current = next;
      continue;
    }
    if (res.status !== 200) return null;
    const html = String(await res.text()).slice(0, FB_MAX_HTML);
    // the page names its canonical address: og:url, else <link rel="canonical">
    const tags = html.match(/<(meta|link)\b[^>]*>/gi) || [];
    for (const tag of tags) {
      const isOgUrl = /property\s*=\s*["']og:url["']/i.test(tag);
      const isCanon = /rel\s*=\s*["']canonical["']/i.test(tag);
      if (!isOgUrl && !isCanon) continue;
      const m = /(?:content|href)\s*=\s*["']([^"']+)["']/i.exec(tag);
      if (!m) continue;
      const p = parseEmbedUrl(m[1].replace(/&amp;/g, '&'));
      if (p && p.provider === 'facebook') return p;
    }
    return null;
  }
  return null;
}

/**
 * The server's reading of a pasted link, with the reason when it is refused (every refusal is BAD_EMBED).
 *   not a YouTube or Facebook link           → "Paste a YouTube or Facebook video link."
 *   a YouTube / Facebook page that isn't a video → "This link isn't a video we can show."
 *   a Facebook share link Facebook won't show   → "That Facebook video is private or not available to embed."
 */
export async function resolveVideoLink(env, raw) {
  const s = normalizeLink(raw);
  if (!s || s.length > MAX_URL) throw bad(EMBED_MSG.paste, 'BAD_EMBED');
  const direct = parseEmbedUrl(s);
  if (direct) {
    if (direct.provider === 'facebook' && direct.url.startsWith('https://fb.watch/')) {
      // a short link: ask Facebook for the canonical address; if that can't be checked, keep the short link
      try {
        const canon = await resolveFacebookShare(env, direct.url);
        if (canon) return canon;
      } catch (e) { /* keep fb.watch */ }
    }
    return direct;
  }
  let u;
  try { u = new URL(s); } catch (e) { throw bad(EMBED_MSG.paste, 'BAD_EMBED'); }
  if (!/^https?:$/.test(u.protocol)) throw bad(EMBED_MSG.paste, 'BAD_EMBED');
  const host = u.hostname.toLowerCase();
  if (!YT_HOSTS.has(host) && !FB_HOSTS.has(host) && host !== 'youtu.be') throw bad(EMBED_MSG.paste, 'BAD_EMBED');
  if (isFacebookShare(s)) {
    let canon = null;
    try { canon = await resolveFacebookShare(env, u.toString()); } catch (e) {
      throw bad(EMBED_MSG.fbCheck, 'BAD_EMBED');
    }
    if (!canon) throw bad(EMBED_MSG.fbPrivate, 'BAD_EMBED');
    return canon;
  }
  throw bad(EMBED_MSG.notVideo, 'BAD_EMBED');
}

/**
 * YouTube title and channel name from the public oEmbed endpoint (no API key). Successful lookups are cached 6 hours.
 *   → { title, authorName, thumbnailUrl, unavailable }   unavailable = YouTube says the video can't be shown
 * A network failure or a 5xx is NOT cached and NOT unavailable: the card still plays with the link as its only text.
 */
export async function youtubeMeta(env, canonicalUrl, videoId) {
  const thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`; // fixed host: the only thumbnail source we trust
  const hit = memo.get(canonicalUrl);
  if (hit && Date.now() - hit.at < TTL_MS) return { ...hit.meta, thumbnailUrl, unavailable: false };
  try {
    const res = await timedFetch(env, `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`, {
      headers: { Accept: 'application/json' },
    });
    // 400 (YouTube answers "bad request" for an id it doesn't have), 401/403 (private, age or embed-disabled), 404 (removed)
    if ([400, 401, 403, 404].includes(res.status)) return { title: null, authorName: null, thumbnailUrl, unavailable: true };
    if (res.ok) {
      const j = await res.json();
      const meta = { title: clean(j.title, 160), authorName: clean(j.author_name, 80) };
      if (memo.size > 500) memo.clear();
      memo.set(canonicalUrl, { at: Date.now(), meta });
      return { ...meta, thumbnailUrl, unavailable: false };
    }
  } catch (e) { /* metadata is optional: the card falls back to the link */ }
  return { title: null, authorName: null, thumbnailUrl, unavailable: false };
}

/** Validate a provider/url pair and return the stored embed object. The videoId always comes from the URL. */
export async function buildEmbed(env, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw bad('embed must be an object', 'BAD_EMBED');
  const p = await resolveVideoLink(env, input.url);
  if (input.provider != null && input.provider !== p.provider) throw bad('That link is not from the chosen provider', 'BAD_EMBED');
  if (p.provider === 'youtube') {
    const m = await youtubeMeta(env, p.url, p.videoId);
    if (m.unavailable) throw bad(EMBED_MSG.ytPrivate, 'BAD_EMBED');
    return { provider: 'youtube', url: p.url, videoId: p.videoId, thumbnailUrl: m.thumbnailUrl, title: m.title, authorName: m.authorName };
  }
  // Facebook has no public oEmbed without an app token: keep the URL and the title the author typed (optional)
  return { provider: 'facebook', url: p.url, videoId: p.videoId, thumbnailUrl: null, title: clean(input.title, 160), authorName: null };
}

/** Composer preview: the same object as buildEmbed, from a pasted link alone */
export async function previewEmbed(env, raw) {
  return buildEmbed(env, { url: raw });
}
