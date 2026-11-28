// BOOKS (brief 18): public-domain Christian books read inside the app.
//   • Texts come from Project Gutenberg or CCEL (ccel.org) (public-domain works only; every entry in bookCatalogue.js has its ebook number
//     and licence, checked against Gutenberg's catalogue).
//   • Gutenberg's licence header and footer are removed before a text is stored or shown (their terms for redistribution);
//     the reader keeps the public-domain attribution and the source link.
//   • A text is fetched once, cleaned, split into chapters and cached in R2 (MEDIA) under books/<id>.json.
//   • Progress and bookmarks are per user (book_progress, book_bookmarks).
import { BOOK_SECTIONS, BOOK_CATALOGUE } from './bookCatalogue.js';

export { BOOK_SECTIONS, BOOK_CATALOGUE };

// Project Gutenberg texts. The official site is tried first; the Gutenberg Literary Archive Foundation mirror (the same
// files) is the fallback when the site is down.
const GUTENBERG_MIRRORS = [
  (n) => `https://www.gutenberg.org/cache/epub/${n}/pg${n}.txt`,
  (n) => `https://gutenberg.pglaf.org/cache/epub/${n}/pg${n}.txt`,
];
const START_RE = /\*\*\*\s*START OF (?:THIS|THE) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*/i;
const END_RE = /\*\*\*\s*END OF (?:THIS|THE) PROJECT GUTENBERG EBOOK[^\n]*\*\*\*/i;
const HEADING_RE = /^(?:CHAPTER|Chapter|BOOK|Book|PART|Part|SECTION|Section)\s+[0-9IVXLCDMivxlcdm]+\b.{0,100}$/;
const MAX_PARAGRAPHS_PER_PART = 120;

/** Removes the Project Gutenberg licence header and footer. The text between the markers is the work itself. */
export function stripGutenberg(raw) {
  let text = String(raw || '').replace(/\r\n?/g, '\n').replace(/^﻿/, '');
  const start = START_RE.exec(text);
  if (start) text = text.slice(start.index + start[0].length);
  const end = END_RE.exec(text);
  if (end) text = text.slice(0, end.index);
  return text.trim();
}

/**
 * Cleaned text → chapters [{ title, paragraphs[] }]. Chapter headings ("CHAPTER IV") start a chapter. Very long
 * chapters are split into parts so a reader never has to load a whole book at once.
 */
export function splitChapters(text) {
  const chapters = [];
  let current = { title: 'Beginning', lines: [] };
  const flush = () => {
    const body = current.lines.join('\n').trim();
    if (body) chapters.push({ title: current.title, body });
  };
  for (const line of String(text || '').split('\n')) {
    const t = line.trim();
    if (t.length > 0 && t.length < 120 && HEADING_RE.test(t)) {
      flush();
      current = { title: t, lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  flush();
  const out = [];
  for (const ch of chapters) {
    const paragraphs = ch.body.split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
    if (!paragraphs.length) continue;
    const parts = Math.ceil(paragraphs.length / MAX_PARAGRAPHS_PER_PART);
    for (let i = 0; i < parts; i += 1) {
      const slice = paragraphs.slice(i * MAX_PARAGRAPHS_PER_PART, (i + 1) * MAX_PARAGRAPHS_PER_PART);
      out.push({ title: parts > 1 ? `${ch.title} (${i + 1}/${parts})` : ch.title, paragraphs: slice });
    }
  }
  return out.length ? out : [{ title: 'Text', paragraphs: [String(text || '').trim()].filter(Boolean) }];
}

// CCEL (Christian Classics Ethereal Library, ccel.org) plain-text editions of public-domain works (round 5: Spurgeon,
// Andrew Murray, Matthew Henry, Calvin…). Layout: a metadata block (Title / Creator / Rights) between two rule lines,
// then the work in blocks separated by rule lines (each block starts with its heading), then "Indexes" and link lists.
const CCEL_RULE_RE = /^\s*_{20,}\s*$/;
export const ccelUrl = (path) => `https://ccel.org/ccel/${path}/cache/${path.split('/').pop()}.txt`;

/** CCEL text → chapters [{ title, paragraphs[] }]: header dropped, everything from "Indexes" on dropped. */
export function splitCcel(raw) {
  const lines = String(raw || '').replace(/\r\n?/g, '\n').replace(/^﻿/, '').split('\n');
  const blocks = [];
  let cur = [];
  for (const line of lines) {
    if (CCEL_RULE_RE.test(line)) { blocks.push(cur); cur = []; } else cur.push(line);
  }
  blocks.push(cur);
  const chapters = [];
  const notes = [];
  let lastHeading = '';
  for (const block of blocks) {
    const text = block.filter((l) => !/file:\/\/\//.test(l)).join('\n').trim();
    if (!text) continue;
    if (/^\s*Title:/m.test(text) && /^\s*(Creator\(s\)|Rights|CCEL Subjects):/m.test(text)) continue; // metadata block
    const [first, ...rest] = text.split('\n');
    let title = first.replace(/\s+/g, ' ').trim().slice(0, 90);
    // Commentaries: "Chapter 3" blocks follow their book's block ("Genesis") → "Genesis 3"
    if (/^Chapter \d+$/i.test(title)) { if (lastHeading) title = `${lastHeading} ${title.replace(/^Chapter /i, '')}`; } else lastHeading = title;
    if (/^(Indexes|Index of\b)/i.test(title) || /^This document is from the Christian Classics/i.test(title)) break; // back matter: indexes, page links, the CCEL footer
    if (/^\[Here's an idea/i.test(title)) continue; // a CCEL editor's note, not the author's text
    if (/^\[\d+\]/.test(title)) { notes.push(text.replace(/\s*\n\s*/g, ' ').trim()); continue; } // footnotes → one "Notes" chapter
    const paragraphs = rest.join('\n').split(/\n\s*\n/).map((x) => x.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean);
    if (!paragraphs.length) continue; // a heading-only block (title pages)
    const parts = Math.ceil(paragraphs.length / MAX_PARAGRAPHS_PER_PART);
    for (let i = 0; i < parts; i += 1) {
      chapters.push({ title: parts > 1 ? `${title} (${i + 1}/${parts})` : title, paragraphs: paragraphs.slice(i * MAX_PARAGRAPHS_PER_PART, (i + 1) * MAX_PARAGRAPHS_PER_PART) });
    }
  }
  for (let i = 0; i < notes.length; i += MAX_PARAGRAPHS_PER_PART) {
    chapters.push({ title: notes.length > MAX_PARAGRAPHS_PER_PART ? `Notes (${i / MAX_PARAGRAPHS_PER_PART + 1})` : 'Notes', paragraphs: notes.slice(i, i + MAX_PARAGRAPHS_PER_PART) });
  }
  return chapters;
}

export const bookById = (id) => BOOK_CATALOGUE.find((b) => b.id === id) || null;

/** Public shape for the app (no text). */
export const bookShape = (b) => ({
  id: b.id,
  title: b.title,
  author: b.author,
  translator: b.translator || null,
  description: b.description,
  sections: b.sections,
  featured: !!b.featured,
  gutenbergId: b.gutenbergId || null,
  licence: b.licence,
  sourceUrl: b.ccelPath ? `https://ccel.org/ccel/${b.ccelPath}` : `https://www.gutenberg.org/ebooks/${b.gutenbergId}`,
  attribution: b.ccelPath ? 'Public domain. Text from the Christian Classics Ethereal Library (ccel.org).' : `Public domain. Text from Project Gutenberg, ebook #${b.gutenbergId}.`,
});

/** Catalogue search (title, author, section). Empty query returns everything. */
export function searchCatalogue(query, section) {
  const needle = String(query || '').trim().toLowerCase();
  return BOOK_CATALOGUE.filter((b) => {
    if (section && !b.sections.includes(section)) return false;
    if (!needle) return true;
    return `${b.title} ${b.author} ${b.translator || ''} ${b.sections.join(' ')}`.toLowerCase().includes(needle);
  });
}

/** Search inside a book's chapters. → [{ chapter, paragraph, snippet }] (at most `limit`). */
export function searchBookText(chapters, query, limit = 60) {
  const needle = String(query || '').trim().toLowerCase();
  if (needle.length < 2) return [];
  const hits = [];
  chapters.forEach((ch, ci) => {
    ch.paragraphs.forEach((p, pi) => {
      if (hits.length >= limit) return;
      const at = p.toLowerCase().indexOf(needle);
      if (at < 0) return;
      const from = Math.max(0, at - 60);
      const snippet = `${from > 0 ? '…' : ''}${p.slice(from, at + needle.length + 80)}${at + needle.length + 80 < p.length ? '…' : ''}`;
      hits.push({ chapter: ci, paragraph: pi, title: ch.title, snippet });
    });
  });
  return hits;
}

// R2 objects have text(); the local dev bucket only exposes the bytes in body.
async function bodyText(obj) {
  if (typeof obj.text === 'function') return obj.text();
  return new TextDecoder().decode(obj.body);
}

/**
 * Returns the cleaned, chaptered text for a book. Reads the R2 cache first; on a miss fetches Gutenberg once.
 * Throws a readable Error when the source cannot be reached (the route turns it into a 503).
 */
// Parsed books kept in this isolate (the large CCEL works are several MB: parse them once, not on every chapter request).
const MEMO = new Map();
const MEMO_MAX = 4;
function remember(key, doc) {
  MEMO.delete(key);
  MEMO.set(key, doc);
  while (MEMO.size > MEMO_MAX) MEMO.delete(MEMO.keys().next().value);
  return doc;
}

export async function loadBookText(env, book) {
  if (book.ccelPath) return loadCcelText(env, book);
  const key = `books/${book.gutenbergId}.json`;
  if (!env.__fetch && MEMO.has(key)) return MEMO.get(key);
  if (env.MEDIA) {
    const cached = await env.MEDIA.get(key).catch(() => null);
    if (cached) return remember(key, JSON.parse(await bodyText(cached)));
  }
  const fetcher = (env && env.__fetch) || fetch;
  let raw = null;
  let lastStatus = 0;
  for (const url of GUTENBERG_MIRRORS) {
    try {
      const res = await fetcher(url(book.gutenbergId), { headers: { 'User-Agent': 'BibleNestraBot/1.0 (books reader)' }, redirect: 'follow' });
      if (res.ok) { raw = await res.text(); break; }
      lastStatus = res.status;
    } catch (e) { lastStatus = 0; }
  }
  if (raw === null) throw new Error(`The book source is unavailable right now${lastStatus ? ` (${lastStatus})` : ''}`);
  const cleaned = stripGutenberg(raw);
  if (cleaned.length < 2000) throw new Error('The book text could not be read');
  const doc = { id: book.id, gutenbergId: book.gutenbergId, chapters: splitChapters(cleaned), fetchedAt: new Date().toISOString() };
  if (env.MEDIA) await env.MEDIA.put(key, JSON.stringify(doc), { httpMetadata: { contentType: 'application/json' } }).catch(() => {});
  return remember(key, doc);
}

/** CCEL edition: same cache rules as Gutenberg (R2 books/ccel-<id>.json, then this isolate's memory). */
async function loadCcelText(env, book) {
  const key = `books/ccel-${book.id}.json`;
  if (!env.__fetch && MEMO.has(key)) return MEMO.get(key);
  if (env.MEDIA) {
    const cached = await env.MEDIA.get(key).catch(() => null);
    if (cached) return remember(key, JSON.parse(await bodyText(cached)));
  }
  const fetcher = (env && env.__fetch) || fetch;
  let res = null;
  try { res = await fetcher(ccelUrl(book.ccelPath), { headers: { 'User-Agent': 'BibleNestraBot/1.0 (books reader)' }, redirect: 'follow' }); } catch (e) { res = null; }
  if (!res || !res.ok) throw new Error(`The book source is unavailable right now${res ? ` (${res.status})` : ''}`);
  const chapters = splitCcel(await res.text());
  if (chapters.length < 2) throw new Error('The book text could not be read');
  const doc = { id: book.id, ccelPath: book.ccelPath, chapters, fetchedAt: new Date().toISOString() };
  if (env.MEDIA) await env.MEDIA.put(key, JSON.stringify(doc), { httpMetadata: { contentType: 'application/json' } }).catch(() => {});
  return remember(key, doc);
}
