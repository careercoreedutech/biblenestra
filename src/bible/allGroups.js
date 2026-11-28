// Pure helpers for the ALL translations sheet (round 5, client item 4). No imports, so node:test can load them.
// Search matches the code, name, language, region and year. Groups keep the catalogue's order and are keyed by
// language, so a language's translations sit together under one heading.

export function filterTranslations(list, query) {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return list.slice();
  return list.filter((t) => `${t.id} ${t.name} ${t.lang} ${t.region} ${t.year || ''} ${t.licence || ''}`.toLowerCase().includes(needle));
}

export function groupByLanguage(list) {
  const groups = [];
  const byLang = new Map();
  list.forEach((t) => {
    let g = byLang.get(t.lang);
    if (!g) {
      g = { lang: t.lang, region: t.region, items: [] };
      byLang.set(t.lang, g);
      groups.push(g);
    }
    g.items.push(t);
  });
  return groups;
}
