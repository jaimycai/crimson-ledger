// Checks the 1.7.2 keyword fields (store/metadata/1.7.2.json). Same store rules as check-1.7.1.js: at most 100 characters,
// comma-separated without spaces, no duplicates, no word already in the locale's name or subtitle, no brand names, no
// "free" words. New in 1.7.2 (Jaimy, 30-11-2026, route a): the genre word for murder is allowed in the hidden keyword
// field, and every locale must have one; name, subtitle and all visible texts stay without it. "Killer" words stay out,
// because "killer sudoku" is a different (arithmetic) puzzle. Run: node store/metadata/check-1.7.2.js
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, 'check-1.6.js'), 'utf8');
const { FREE, MURDER, MURDER_TR } = new Function(src.slice(src.indexOf('const L'), src.indexOf('\n', src.indexOf('const MURDER_TR'))) + '\nreturn { FREE, MURDER, MURDER_TR };')();
const BRANDS = /enigmic|murdoku|murdle|tiny crimes|whodoku|cluedoku|cluedo|\bclue\b|gridnoir|roomdoku|murdoria|mysteryic|crimebot|sudoku\.com/i;
const KILLER = /killer|katil|киллер|キラー|킬러|杀手|قاتل|किलर|কিলার|కిల్లర్/i;
const next = require('./1.7.2.json'), prev = require('./1.7.1.json'), live = require('./1.6.1.json');
let bad = 0;
const fail = (l, m) => { bad++; console.log(`FAIL  ${l.padEnd(7)} ${m}`); };
for (const [l, v] of Object.entries(next)) {
  const kw = v.keywords, words = kw.split(',');
  const name = (live[l] || {}).name || '', sub = (prev[l] || {}).subtitle || (live[l] || {}).subtitle || '';
  if (!live[l]) fail(l, 'locale not in 1.6.1.json');
  if ([...kw].length > 100) fail(l, `${[...kw].length} characters`);
  if (/,\s|\s,|^\s|\s$/.test(kw) || words.some(w => !w)) fail(l, 'space or empty word around a comma');
  const low = words.map(w => w.toLocaleLowerCase(l));
  const dup = low.filter((w, i) => low.indexOf(w) !== i); if (dup.length) fail(l, 'duplicate: ' + dup.join(' '));
  const taken = new Set(`${name} ${sub}`.toLocaleLowerCase(l).split(/[\s:·・,،\-–—]+/).filter(Boolean));
  const inName = low.filter(w => taken.has(w)); if (inName.length) fail(l, 'already in name or subtitle: ' + inName.join(' '));
  const hit = [...(kw.match(FREE) || []), ...(kw.match(BRANDS) || []), ...(kw.match(KILLER) || [])];
  if (hit.length) fail(l, `keywords: forbidden word ${hit.join(' ')}`);
  MURDER.lastIndex = 0; MURDER_TR.lastIndex = 0;
  if (!MURDER.test(kw) && !MURDER_TR.test(kw) && !/mạng/.test(kw)) fail(l, 'keywords: no genre word for murder');
  for (const [what, txt] of [['name', name], ['subtitle', sub]]) {
    MURDER.lastIndex = 0; MURDER_TR.lastIndex = 0;
    if (MURDER.test(txt) || MURDER_TR.test(txt)) fail(l, `${what}: murder word in a visible text`);
  }
  if (!bad) console.log(`ok    ${l.padEnd(7)} ${String([...kw].length).padStart(3)}  ${kw.split(',').slice(0, 2).join(',')}`);
}
console.log(bad ? `${bad} PROBLEMEN` : 'ALLES IN ORDE');
process.exit(bad ? 1 : 0);
