// Meet de plek van Crimson Ledger op de genreterm per land, plus de beoordelingen per winkel.
//   node store/genreterm.js
// Zelfde methode als de analyse van 30-11 (docs/onderzoek/ANALYSE-2026-11-30.md, §3.1): de iTunes-zoek-API, eerste
// 200 resultaten. Wijkt iets af van de App Store-app, maar is vergelijkbaar van meting tot meting.
// Uitkomsten per datum: docs/onderzoek/GENRETERM-METING.md.
const ID = 6812534368;
const TERMS = [['es', 'sudoku asesinato'], ['mx', 'sudoku asesinato'], ['br', 'sudoku assassinato'], ['it', 'sudoku omicidio'],
  ['fr', 'sudoku meurtre'], ['nl', 'moord sudoku'], ['de', 'mord sudoku'], ['tr', 'cinayet sudoku'], ['jp', '殺人数独'],
  ['kr', '살인 스도쿠'], ['us', 'crime sudoku'], ['us', 'murder sudoku'], ['gb', 'murder sudoku'],
  ['us', 'mystery sudoku'], ['gb', 'mystery sudoku'], ['nl', 'mystery sudoku']];
const STORES = ['nl', 'fr', 'us', 'gb', 'es', 'mx', 'it', 'de', 'jp', 'br', 'tr', 'kr'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  console.log('| Land | Zoekterm | Plek | Nummer 1 (beoordelingen) |\n|---|---|---|---|');
  for (const [c, t] of TERMS) {
    const j = await (await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(t)}&country=${c}&entity=software&limit=200`)).json();
    const i = j.results.findIndex(x => x.trackId === ID), top = j.results[0];
    console.log(`| ${c.toUpperCase()} | ${t} | ${i >= 0 ? i + 1 : 'buiten ' + j.resultCount} | ${top ? `${top.trackName} (${top.userRatingCount || 0})` : '-'} |`);
    await sleep(700);
  }
  const rated = [], none = [];
  for (const c of STORES) {
    const a = (await (await fetch(`https://itunes.apple.com/lookup?id=${ID}&country=${c}`)).json()).results[0];
    if (a && a.userRatingCount) rated.push(`${c.toUpperCase()} ${a.userRatingCount} (${a.averageUserRating.toFixed(2)})`); else none.push(c.toUpperCase());
    await sleep(300);
  }
  console.log(`\nBeoordelingen: ${rated.join(', ') || 'geen'}; 0 in ${none.join(', ')}.`);
})();
