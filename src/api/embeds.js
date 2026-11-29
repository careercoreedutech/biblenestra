// POST FROM A LINK — client helpers. The server validates every link (backend/src/lib/postEmbeds.js) and returns
// the preview card; these helpers only build what the app plays and credits. Nothing is downloaded: the provider's
// own embed is played in-app.

export const EMBED_PROVIDER_LABEL = { youtube: 'YouTube', facebook: 'Facebook' };

/** A pasted link with no scheme ("youtu.be/x", "www.youtube.com/watch?v=x") gets https:// before it is sent */
export function videoLinkForServer(raw) {
  const s = String(raw || '').trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  if (/^(www\.|m\.|web\.|mobile\.)?(youtube\.com|youtu\.be|facebook\.com|fb\.watch)\//i.test(s)) return `https://${s}`;
  return s;
}

/** Quick shape check before asking the server (the server still decides): something that looks like a web address */
export function looksLikeVideoLink(raw) {
  const s = String(raw || '').trim();
  return s.length >= 8 && s.length <= 500 && !/\s/.test(s) && /[./]/.test(s);
}

/** Shown when the pasted text isn't a link at all */
export const PASTE_LINK_MESSAGE = 'Paste a YouTube or Facebook video link.';

/** YouTube's official embed (the in-app player adds its own playback options) */
export const youtubeEmbedSrc = (videoId) => `https://www.youtube.com/embed/${videoId}`;

/** Facebook's official video plugin for the canonical video URL */
export const facebookPluginSrc = (url) => `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&show_text=false`;

/** Only Facebook's video plugin is sized to the frame; every other embed keeps its own address */
export const isFacebookPluginSrc = (src) => /^https:\/\/www\.facebook\.com\/plugins\/video\.php\?/.test(String(src || ''));

/** The same plugin address at the frame's measured width (16:9), so Facebook fills the box instead of being cropped */
export const facebookPluginAt = (src, width) => {
  const w = Math.round(width);
  return `${src.replace(/&(width|height)=\d+/g, '')}&width=${w}&height=${Math.round((w * 9) / 16)}`;
};

/** Stored embed → the picture and title a card shows, whatever the provider */
export function embedCard(embed) {
  if (!embed) return null;
  return {
    provider: embed.provider,
    label: EMBED_PROVIDER_LABEL[embed.provider] || 'Video',
    title: embed.title || null,
    authorName: embed.authorName || null,
    thumbnailUrl: embed.thumbnailUrl || null,
    url: embed.url,
  };
}
