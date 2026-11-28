// CCEL BOOKS (client, 28 Nov: "For the books, yes"): Spurgeon, Andrew Murray, Matthew Henry and Calvin from the
// Christian Classics Ethereal Library plain-text editions. The header and the back matter (indexes, page links, the
// CCEL footer) are dropped, footnotes become one "Notes" chapter, and commentary chapters get their book's name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitCcel, loadBookText, bookById, bookShape, ccelUrl } from '../src/lib/books.js';
import { makeBucket } from '../dev/local-env.mjs';

const RULE = '     __________________________________________________________________';
const para = (w) => `${w} `.repeat(40).trim();
const sample = [
  RULE, '', '           Title: Test Book', '      Creator(s): Someone', '          Rights: Public Domain', RULE,
  '', '   PREFACE.', '', para('Preface words'), '', RULE,
  '', 'Genesis', '', para('Introduction to Genesis'), '', RULE,
  '', 'Chapter 1', '', para('Creation'), '', para('Second paragraph'), '', RULE,
  '', '   [1] A footnote about something.', '', RULE,
  '', '                                     Indexes', '', 'Index of Scripture References', ' 1. file:///ccel/x/y.html#1', RULE,
  '', 'This document is from the Christian Classics Ethereal Library', '',
].join('\n');

test('splitCcel: header and indexes dropped, footnotes collected, commentary chapters named', () => {
  const ch = splitCcel(sample);
  assert.deepEqual(ch.map((c) => c.title), ['PREFACE.', 'Genesis', 'Genesis 1', 'Notes']);
  assert.equal(ch[2].paragraphs.length, 2);
  assert.match(ch[3].paragraphs[0], /^\[1\] A footnote/);
  assert.ok(!JSON.stringify(ch).includes('file:///'), 'no page-link lists');
  assert.ok(!JSON.stringify(ch).includes('Rights:'), 'no metadata header');
});

test('CCEL catalogue entries: source link, attribution, URL of the plain text', () => {
  const b = bookById('school-of-prayer');
  assert.equal(b.ccelPath, 'murray/prayer');
  const shape = bookShape(b);
  assert.equal(shape.sourceUrl, 'https://ccel.org/ccel/murray/prayer');
  assert.match(shape.attribution, /Christian Classics Ethereal Library/);
  assert.equal(shape.gutenbergId, null);
  assert.equal(ccelUrl('s/spurgeon/grace'), 'https://ccel.org/ccel/s/spurgeon/grace/cache/grace.txt');
  for (const id of ['all-of-grace', 'morning-and-evening', 'the-true-vine', 'matthew-henry-concise', 'calvin-institutes']) assert.ok(bookById(id), id);
});

test('loadBookText fetches a CCEL book once and caches it in R2', async () => {
  const calls = [];
  const env = { MEDIA: makeBucket(null), __fetch: async (url) => { calls.push(url); return new Response(sample, { status: 200 }); } };
  const book = bookById('school-of-prayer');
  const doc = await loadBookText(env, book);
  assert.deepEqual(calls, ['https://ccel.org/ccel/murray/prayer/cache/prayer.txt']);
  assert.equal(doc.chapters.length, 4);
  const again = await loadBookText({ ...env, __fetch: async () => { throw new Error('should use the cache'); } }, book);
  assert.equal(again.chapters.length, 4);
});

test('loadBookText: CCEL down → a readable error', async () => {
  const env = { MEDIA: makeBucket(null), __fetch: async () => new Response('down', { status: 503 }) };
  await assert.rejects(loadBookText(env, bookById('the-true-vine')), /unavailable right now \(503\)/);
});
