// Round 5, client items 4, 12 and 13 (Bible + Books).
//   • ALL translations: the grouping and search helpers, and the Haitian Creole and added languages in the catalogue.
//   • Christian Books Library: the new sections, the three verified Gutenberg books and their search.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { filterTranslations, groupByLanguage } from '../../src/bible/allGroups.js';
import { BOOK_CATALOGUE, BOOK_SECTIONS } from '../src/lib/bookCatalogue.js';
import { searchCatalogue, bookShape } from '../src/lib/books.js';

const here = dirname(fileURLToPath(import.meta.url));
const catalogSrc = readFileSync(join(here, '..', '..', 'src', 'bible', 'catalog.js'), 'utf8');

const sample = [
  { id: 'KJV', name: 'King James Version', lang: 'English', region: 'English', year: 1611, licence: 'Public domain' },
  { id: 'HAT', name: 'Bib La (Haitian Creole)', lang: 'Kreyòl Ayisyen', region: 'Other languages', year: 1985, licence: 'Public domain' },
  { id: 'BSB', name: 'Berean Standard Bible', lang: 'English', region: 'English', year: 2022, licence: 'Public domain' },
  { id: 'HATBSA', name: 'Bib Sen An (Haitian Creole)', lang: 'Kreyòl Ayisyen', region: 'Other languages', year: 2023, licence: 'CC BY-SA 4.0' },
];

test('groupByLanguage keeps translations of one language together, in catalogue order', () => {
  const groups = groupByLanguage(sample);
  assert.deepEqual(groups.map((g) => g.lang), ['English', 'Kreyòl Ayisyen']);
  assert.deepEqual(groups[0].items.map((t) => t.id), ['KJV', 'BSB']);
  assert.deepEqual(groups[1].items.map((t) => t.id), ['HAT', 'HATBSA']);
});

test('filterTranslations matches code, name, language, region and year; an empty query returns everything', () => {
  assert.equal(filterTranslations(sample, '').length, 4);
  assert.deepEqual(filterTranslations(sample, 'creole').map((t) => t.id), ['HAT', 'HATBSA']);
  assert.deepEqual(filterTranslations(sample, 'BSB').map((t) => t.id), ['BSB']);
  assert.deepEqual(filterTranslations(sample, '1985').map((t) => t.id), ['HAT']);
  assert.deepEqual(filterTranslations(sample, 'nothing like this'), []);
});

test('the catalogue includes both Haitian Creole translations with their verified licences', () => {
  assert.match(catalogSrc, /id: 'HAT', api: 'hat_pds'[^\n]*licence: PD/);
  assert.match(catalogSrc, /id: 'HATBSA', api: 'hat_bsa'[^\n]*licence: 'CC BY-SA 4\.0'[^\n]*Ron Smith/);
  assert.match(catalogSrc, /TRANSLATION_REGIONS = \[[^\]]*'Other languages'\]/);
});

test('every translation id in the catalogue is unique', () => {
  const ids = [...catalogSrc.matchAll(/\{ id: '([A-Z0-9]+)', api: /g)].map((m) => m[1]);
  assert.ok(ids.length > 80, `found ${ids.length} translations`);
  assert.equal(new Set(ids).size, ids.length);
});

test('Bible Study and Discipleship sections exist and are not empty', () => {
  const ids = BOOK_SECTIONS.map((s) => s.id);
  assert.ok(ids.includes('bible-study'));
  assert.ok(ids.includes('discipleship'));
  for (const id of ['bible-study', 'discipleship']) {
    assert.ok(BOOK_CATALOGUE.some((b) => b.sections.includes(id)), `${id} has books`);
  }
});

test('the three books added in round 5 carry their verified Gutenberg numbers and public-domain licence', () => {
  const byId = Object.fromEntries(BOOK_CATALOGUE.map((b) => [b.id, b]));
  assert.equal(byId['reality-of-prayer'].gutenbergId, 73032);
  assert.equal(byId['prayer-and-praying-men'].gutenbergId, 70657);
  assert.equal(byId['maxims-francis-de-sales'].gutenbergId, 73661);
  for (const id of ['reality-of-prayer', 'prayer-and-praying-men', 'maxims-francis-de-sales']) {
    assert.match(byId[id].licence, /Public domain/);
    assert.match(bookShape(byId[id]).sourceUrl, /^https:\/\/www\.gutenberg\.org\/ebooks\/\d+$/);
  }
});

test('the Discipleship and Bible Study filters return the tagged books', () => {
  const disc = searchCatalogue('', 'discipleship').map((b) => b.id);
  assert.ok(disc.includes('humility-murray'));
  assert.ok(disc.includes('prayer-and-praying-men'));
  const study = searchCatalogue('', 'bible-study').map((b) => b.id);
  assert.deepEqual(study.sort(), ['matthew-henry-concise', 'romans-expositors-bible-moule', 'romans-practical-exposition-gore']);
  assert.ok(searchCatalogue('bounds', null).length >= 4, 'search by author finds the Bounds books');
});

// Book text: the official Gutenberg site first, then the Gutenberg Literary Archive Foundation mirror.
import { loadBookText } from '../src/lib/books.js';
const sampleText = () => {
  const para = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore. '.repeat(8);
  return `The Project Gutenberg eBook\n*** START OF THE PROJECT GUTENBERG EBOOK TEST ***\nCHAPTER I\n\n${para}\n\n${para}\n\nCHAPTER II\n\n${para}\n*** END OF THE PROJECT GUTENBERG EBOOK TEST ***\nlicence\n`;
};
test('book text falls back to the Gutenberg mirror when the official site is down', async () => {
  const urls = [];
  const fetchStub = async (url) => {
    urls.push(url);
    if (url.startsWith('https://www.gutenberg.org/')) return new Response('down', { status: 503 });
    return new Response(sampleText(), { status: 200 });
  };
  const doc = await loadBookText({ __fetch: fetchStub }, { id: 'reality-of-prayer', gutenbergId: 73032 });
  assert.deepEqual(urls, ['https://www.gutenberg.org/cache/epub/73032/pg73032.txt', 'https://gutenberg.pglaf.org/cache/epub/73032/pg73032.txt']);
  assert.equal(doc.chapters.length, 2);
  assert.equal(doc.chapters[0].title, 'CHAPTER I');
  assert.ok(!doc.chapters.some((c) => /PROJECT GUTENBERG EBOOK/.test(c.paragraphs.join(' '))), 'licence header and footer removed');
});

test('book text uses the official site when it works, and reports a readable error when every source fails', async () => {
  const ok = await loadBookText({ __fetch: async () => new Response(sampleText(), { status: 200 }) }, { id: 'x', gutenbergId: 5657 });
  assert.equal(ok.chapters.length, 2);
  await assert.rejects(
    loadBookText({ __fetch: async () => new Response('down', { status: 503 }) }, { id: 'y', gutenbergId: 654 }),
    /unavailable right now \(503\)/,
  );
});

test('a cached book is read back from the bucket whether the object exposes text() or only its bytes', async () => {
  const doc = { id: 'x', gutenbergId: 1, chapters: [{ title: 'One', paragraphs: ['Hello'] }] };
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  const fromR2 = { MEDIA: { get: async () => ({ text: async () => JSON.stringify(doc) }) } };
  const fromLocal = { MEDIA: { get: async () => ({ size: bytes.length, body: bytes }) } };
  assert.deepEqual((await loadBookText(fromR2, { id: 'x', gutenbergId: 1 })).chapters, doc.chapters);
  assert.deepEqual((await loadBookText(fromLocal, { id: 'x', gutenbergId: 1 })).chapters, doc.chapters);
});
