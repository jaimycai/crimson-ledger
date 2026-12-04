// Vertaalhulp: gebruikt de taalmotor (i18n.js) als die er is, anders de Nederlandse tekst.
const AP_T = (s, ...v) => { const g = typeof globalThis !== 'undefined' ? globalThis.T : undefined; if (typeof g === 'function') return g(s, ...v); return typeof s === 'string' ? s : s.map((x, i) => x + (i < v.length ? String(v[i]) : '')).join(''); };
// ============================================================
// CRIMSON LEDGER — App Controller
// Navigatie, logic grid gameplay, hints, timer, dagelijkse zaak
// ============================================================

const App = {
  // ── Status ─────────────────────────────────────────────────
  currentScreen: 'splash',
  selectedDifficulty: 'gemiddeld',
  isDaily: false,
  mode: 'grid',
  selectedTheme: 'landhuis',
  isTutorial: false,
  tutorialStep: 0,

  // Zaak
  caseConfig: null,
  solution: null,
  clues: null,

  // Spelstatus
  playerGrid: null,
  hintsUsed: 0,
  attempts: 0,
  solved: false,

  // Timer
  timer: { seconds: 0, interval: null, running: false },

  // Streak
  streak: { count: 0, lastDate: null },

  // ══════════════════════════════════════════════════════════
  //  INITIALISATIE
  // ══════════════════════════════════════════════════════════
  init() {
    if (typeof I18n !== 'undefined') {
      I18n.init();
      if (I18n.lang !== 'nl') document.querySelectorAll('.menu-classic, .how-steps-classic').forEach(el => { el.hidden = true; });   // het klassieke raster is alleen Nederlands
    }
    if (typeof Icons !== 'undefined') { Icons.fill(); Icons.watch(); }
    this.applyTimerPref();
    this.bootSplash();
    this.loadStreak();
    this.bindNavigation();
    this.bindGameControls();
    this.bindDifficultySelector();
    this.bindBoard();
    this.bindCampaign();
    this.bindHome();
    this.bindSound();
    this.bindSettings();
    this.registerServiceWorker();
    this.updateDailyDate();
    this.updateStreakDisplay();
    this.renderHome();
    this.scheduleReminder();
    this.bindNotifications();
    this.bindWidget();
    if (typeof GameCenter !== 'undefined') GameCenter.init();   // Game Center (gamecenter.js, alleen de iOS-app)
    if (typeof Store !== 'undefined') Store.grantStarterHints();
    if (typeof Meting !== 'undefined') Meting.open();
  },

  // ══════════════════════════════════════════════════════════
  //  OPSTART: laadbalk op het startscherm, dan de knop; het native
  //  laadscherm (zelfde beeld) gaat pas weg als de webversie er staat.
  // ══════════════════════════════════════════════════════════
  bootSplash() {
    const screen = document.getElementById('screen-splash'), bar = document.querySelector('#splash-load i');
    if (!screen || !bar) return;
    const set = pct => { bar.style.width = pct + '%'; };
    set(30);
    const fonts = (document.fonts && document.fonts.ready) ? document.fonts.ready.catch(() => {}) : Promise.resolve();
    const loaded = document.readyState === 'complete' ? Promise.resolve() : new Promise(r => window.addEventListener('load', r, { once: true }));
    fonts.then(() => set(70));
    loaded.then(() => set(85));
    // 1.6: short lines under the bar while it loads
    const stopLines = typeof Motion !== 'undefined' ? Motion.lines(document.getElementById('splash-status'),
      [AP_T('Dossiers ordenen…'), AP_T('Verdachten ondervragen…'), AP_T('Plattegrond tekenen…'), AP_T('Van Dam zet koffie…')]) : () => {};
    const done = () => {
      if (screen.classList.contains('loaded')) return;
      stopLines();
      set(100);
      // the button says what happens: the first time it opens the practice case (onboarding review 1.6), after that "Verder"
      const btn = document.getElementById('btn-splash-start');
      if (btn) btn.textContent = this.storageGet('crimson-board-tutorial-done') ? AP_T('Verder') : AP_T('Los je eerste zaak op');
      screen.classList.add('loaded');
      this.hideNativeSplash();
    };
    // minstens 0,9 s te zien, hooguit 2,5 s wachten (fonts of load die niet komen)
    const minWait = new Promise(r => setTimeout(r, 900));
    Promise.race([Promise.all([fonts, loaded, minWait]), new Promise(r => setTimeout(r, 2500))]).then(done, done);
  },
  // Vraagt om een beoordeling (eigen ReviewPlugin in ios/App/App, SKStoreReviewController). Sinds 1.6.2 (Jaimy, 15 november
  // 2026: "een review vragen na game 2 al, en als ze geen review geven het later nog een keer vragen zoals andere apps"):
  // de eerste keer na de tweede opgeloste zaak, daarna nog twee keer, telkens pas na minstens REVIEW_GAP_DAYS dagen en
  // REVIEW_GAP_CASES zaken meer. Of iemand beoordeelde, ziet de app niet; Apple toont het venster hooguit drie keer per 365
  // dagen en niet meer aan wie al een beoordeling gaf. Altijd direct na een goede zaak (minstens twee sterren); een
  // herhaling alleen op een hoogtepunt: ★★★, een zaak van de week zonder hint of zeven dagen op rij.
  // 1.7: nooit na dezelfde zaak als Van Dams vraag over de herinnering (maybeAskReminder gaat voor, zie Board.finish).
  REVIEW_GAP_DAYS: 7,
  REVIEW_GAP_CASES: 5,
  REVIEW_MAX: 3,
  maybeAskReview(ctx = {}) {
    try {
      const C = window.Capacitor;
      const P = C && ((C.Plugins && C.Plugins.InAppReview) || (typeof C.registerPlugin === 'function' && C.registerPlugin('InAppReview')));
      if (!P || !C.isNativePlatform || !C.isNativePlatform()) return;
      let asks = [];
      try { asks = JSON.parse(this.storageGet('crimson-review-asks') || '[]'); } catch (e) { asks = []; }
      if (!asks.length) {   // tot 1.6.1 bewaarde de app alleen de momenten: tel ze mee als vragen van lang geleden
        let old = [];
        try { old = JSON.parse(this.storageGet('crimson-review-moments') || '[]'); } catch (e) { old = []; }
        if (this.storageGet('crimson-review-asked') && !old.includes('solved')) old.push('solved');
        asks = old.map(m => ({ m, t: 0, n: 0 }));
      }
      const solvedN = Board.loadStats().solved || 0, st = ctx.stars || 0, now = Date.now();
      if (solvedN < 2 || st < 2) return;
      if (asks.filter(a => now - a.t < 365 * 864e5).length >= this.REVIEW_MAX) return;
      const last = asks[asks.length - 1];
      if (last && (now - last.t < this.REVIEW_GAP_DAYS * 864e5 || solvedN - last.n < this.REVIEW_GAP_CASES)) return;
      const moment = !last ? 'case2' : ctx.weeklyClean ? 'weekclean' : this.streak && this.streak.count >= 7 ? 'streak7' : st >= 3 ? 'again' : null;
      if (!moment) return;
      asks.push({ m: moment, t: now, n: solvedN });
      this.storageSet('crimson-review-asks', JSON.stringify(asks.slice(-10)));
      if (typeof Meting !== 'undefined') Meting.send('review_asked', moment);
      setTimeout(() => { P.requestReview().catch(() => {}); }, 3500);
    } catch (e) { /* niet beschikbaar */ }
  },
  hideNativeSplash() {
    try {
      const P = window.Capacitor && window.Capacitor.Plugins;
      if (P && P.SplashScreen) P.SplashScreen.hide({ fadeOutDuration: 250 }).catch(() => {});
    } catch (e) { /* web */ }
  },

  // ══════════════════════════════════════════════════════════
  //  PLATTEGRONDZAAK
  // ══════════════════════════════════════════════════════════
  bindBoard() {
    if (!document.getElementById('btn-board-start')) return;
    Board.bind();
    this.selectedTheme = this.storageGet('crimson-theme') || 'landhuis';
    this.renderThemePicker();
    // de dagzaak: het niveau komt uit dailyCase (eerste week Makkelijk, daarna Gemiddeld)
    const launch = (seed, daily, themeId, today = null) => {
      const diff = daily ? (today ? today.difficulty : 'gemiddeld') : (this.selectedDifficulty || 'gemiddeld');
      if (Board.start(diff, seed, daily, themeId || this.selectedTheme, null, { starter: !!(daily && today && today.starter) })) this.navigateTo('board');
      else this.showToast('⚠️', AP_T('Kon geen plattegrond genereren, probeer opnieuw.'));
    };
    document.getElementById('btn-board-start').addEventListener('click', () => launch(0, false));
    document.getElementById('btn-board-daily').addEventListener('click', () => {
      const done = this.storageGet('crimson-board-daily-done') === new Date().toDateString();
      const today = this.dailyCase();
      launch(done ? 0 : today.seed, !done, today.theme, done ? null : today);
    });
    // gemiste dagzaken (1.6): een tik op een dag in de weekstrook of op een kaartje eronder
    const missed = e => { const b = e.target.closest('[data-missed]'); if (b) this.startMissedDaily(b.dataset.missed); };
    ['week-strip', 'missed-list'].forEach(id => { const el = document.getElementById(id); if (el) el.addEventListener('click', missed); });
    const strip = document.getElementById('week-strip');
    if (strip) strip.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); missed(e); } });
    document.getElementById('btn-board-back').addEventListener('click', () => { Board.countQuit(); Board.stopTimer(); this.liveCase('leave'); this.navigateTo('menu'); });
    this.updateBoardStats();
  },

  // ══════════════════════════════════════════════════════════
  //  CAMPAGNE: WERELDKAART, BRIEFING VAN VAN DAM, NIEUW DEEL
  // ══════════════════════════════════════════════════════════
  mapWorld: 'landhuis',
  mapCurrent: null,
  partThen: null,
  bindCampaign() {
    if (!document.getElementById('btn-campaign')) return;
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('btn-campaign', () => { const c = this.nextCampaignCase(); this.openMap(c ? c.theme : (this.storageGet('crimson-last-world') || 'landhuis')); });
    on('btn-campaign-back', () => this.navigateTo('menu'));
    on('btn-map-play', () => this.playCurrent());
    on('btn-briefing-go', () => { this.hideModal('briefing-modal'); Board.startTimer(); Board.showIntro(); });
    on('btn-part-go', () => { this.hideModal('part-modal'); const f = this.partThen; this.partThen = null; if (f) f(); });
    if (typeof MiniGame !== 'undefined') MiniGame.bind();
    if (typeof Store !== 'undefined') this.bindStore();
    document.getElementById('map-pop').addEventListener('click', e => { if (e.target.id === 'map-pop') this.closeNode(); });
    const scroll = document.getElementById('map-scroll');
    scroll.addEventListener('scroll', () => {
      if (this.spyPending) return;
      this.spyPending = true;
      (window.requestAnimationFrame || setTimeout)(() => { this.spyPending = false; this.mapSpy(); });
    }, { passive: true });
    this.updateCampaignProgress();
  },
  nextCampaignCase() { return Campaign.nextOverall(t => this.themeUnlocked(Themes.get(t)), this.storageGet('crimson-last-world')); },
  caseLabel(c) {
    if (!c) return 'Alles opgelost';
    if (c.chapter === Campaign.ARCHIVE) return AP_T`Archief · ${c.title}`;
    return AP_T`${Campaign.chapter(c.chapter).title.split(' · ')[0]} · Zaak ${c.idx + 1}`;
  },
  updateCampaignProgress() {
    const el = document.getElementById('campaign-progress');
    if (!el) return;
    el.textContent = AP_T`${Campaign.doneCount()} van ${Campaign.total()} zaken opgelost`;
    // 1.6 (onboarding review, endowed progress): until the first part of the first world is done, the card counts from the
    // practice case, already ticked off, towards the evidence chest: "Oefenzaak ✓ · nog 7 zaken tot de bewijskist"
    const steps = document.getElementById('campaign-steps'), first = Campaign.chaptersFor(Themes.list()[0].id)[0];
    const early = !!first && !!this.storageGet('crimson-board-tutorial-done') && !Campaign.chapterDone(first.key);
    if (steps) {
      steps.hidden = !early;
      steps.innerHTML = early ? '<i class="on practice"></i>' + first.cases.map((_, i) => `<i${Campaign.stars(first.key, i) > 0 ? ' class="on"' : ''}></i>`).join('') : '';
    }
    if (early) {
      const left = first.cases.filter((_, i) => !(Campaign.stars(first.key, i) > 0)).length;
      el.textContent = AP_T`Oefenzaak ✓ · nog ${left} {0|one:zaak|other:zaken} tot de bewijskist`;
    }
    const c = this.nextCampaignCase();
    const nx = document.getElementById('campaign-next'), ic = document.getElementById('campaign-icon');
    if (nx) nx.textContent = this.caseLabel(c);
    if (ic) ic.textContent = c ? Themes.get(c.theme).icon : '📖';
  },

  openMap(themeId) {
    if (themeId) this.mapWorld = Themes.get(themeId).id;
    this.renderMap();
    this.navigateTo('campaign');
    setTimeout(() => this.scrollToCurrent(), 320);   // pas als het scherm zichtbaar is heeft de scrollbak een hoogte
  },
  MAP_X: [50, 80, 50, 20],   // slingerpad: midden, rechts, midden, links
  // Alles op één doorlopend pad: per wereld een banner, wegwijzers per deel en 24 knopen; daarna het archief.
  mapLayout(W = 393) {
    const BH = Math.round(W * 200 / 393) + 16;   // banner schaalt mee met de breedte
    const solved = Board.loadStats().solved || 0;
    const sections = [], nodes = [];
    let y = 0, k = 0;
    Themes.list().forEach(th => {
      const themeOpen = this.themeUnlocked(th);
      const sec = { theme: th.id, th, open: themeOpen, need: this.isPaidLocked(th) ? 0 : Math.max(0, (th.unlock || 0) - solved), buy: this.isPaidLocked(th), top: y, items: [],
                    stars: Campaign.worldStars(th.id), total: Campaign.worldTotal(th.id), done: Campaign.worldDone(th.id) };
      y += BH;   // banner
      let num = 0;
      Campaign.chaptersFor(th.id).forEach(ch => {
        const open = Campaign.chapterOpen(ch.key, themeOpen || this.isSample(th.id, ch.part)), chDone = Campaign.chapterDone(ch.key);
        const solvedIn = ch.cases.filter((_, i) => Campaign.stars(ch.key, i) > 0).length;
        // elk deel is een eigen strook op de kaart, met eigen sfeer (dag, storm, feest, nacht …)
        const unit = { type: 'unit', chapter: ch.key, part: ch.part, open, top: y };
        sec.items.push(unit);
        const starsIn = ch.cases.reduce((m, _, i) => m + Campaign.stars(ch.key, i), 0);
        sec.items.push({ type: 'sign', title: `${ch.icon || ''} ${ch.title}`, count: `${solvedIn}/${ch.cases.length} · ★ ${starsIn}`, open, done: chDone, y: y + 10 });
        y += 88;
        // 1.6 (onboarding review, endowed progress): the practice case is the first step on the path, already ticked off,
        // so a new player starts the first world one step in instead of at zero
        if (!sections.length && ch === Campaign.chaptersFor(th.id)[0]) {
          sec.items.push({ type: 'practice', state: this.storageGet('crimson-board-tutorial-done') ? 'done' : 'open', x: this.MAP_X[k % this.MAP_X.length], y });
          k++; y += 96;
        }
        ch.cases.forEach((c, idx) => {
          num++;
          const stars = Campaign.stars(ch.key, idx);
          const unlocked = open && Campaign.isUnlocked(ch.key, idx);
          const it = { type: 'node', theme: th.id, chapter: ch.key, idx, num, title: c.title, story: c.story, difficulty: c.difficulty, stars,
                       state: stars ? 'done' : unlocked ? 'open' : 'locked', x: this.MAP_X[k % this.MAP_X.length], y };
          sec.items.push(it); nodes.push(it); k++; y += 96;
          // halverwege: een minigame (open zodra zaak 4 van dit deel is opgelost)
          if (idx === Campaign.MINI_AFTER - 1) {
            const best = Campaign.miniBest(ch.key), mOpen = open && Campaign.miniOpen(ch.key);
            sec.items.push({ type: 'mini', theme: th.id, chapter: ch.key, kind: Campaign.miniKind(ch.key), best, afterNum: num,
                             state: best ? 'done' : mOpen ? 'open' : 'locked', x: this.MAP_X[k % this.MAP_X.length], y });
            k++; y += 96;
          }
        });
        // aan het eind: de bewijskist (open zodra het deel af is)
        const opened = Campaign.chestOpened(ch.key);
        sec.items.push({ type: 'chest', theme: th.id, chapter: ch.key, state: opened ? 'done' : chDone ? 'open' : 'locked', x: this.MAP_X[k % this.MAP_X.length], y });
        k++; y += 104;
        unit.height = y - unit.top;
      });
      y += 24;
      sec.height = y - sec.top;
      sections.push(sec);
    });
    const archOpen = Campaign.chapterOpen(Campaign.ARCHIVE);
    const arch = { theme: 'archief', th: null, open: archOpen, need: 0, top: y, items: [], archive: true };
    y += 8;
    arch.items.push({ type: 'sign', title: AP_T('📁 Het archief · eindeloos'), open: archOpen, done: false, y: y + 10 });
    y += 88;
    Campaign.archiveList(2).forEach(c => {
      const it = { type: 'node', theme: c.theme, chapter: Campaign.ARCHIVE, idx: c.idx, num: c.title, title: c.title, story: c.story, difficulty: c.difficulty,
                   stars: Campaign.stars(Campaign.ARCHIVE, c.idx), state: c.state, archive: true, x: this.MAP_X[k % this.MAP_X.length], y };
      arch.items.push(it); nodes.push(it); k++; y += 96;
    });
    y += 40;
    arch.height = y - arch.top;
    sections.push(arch);
    return { sections, nodes, height: y };
  },
  renderMap() {
    const screen = document.getElementById('screen-campaign');
    if (!screen) return;
    const scroll = document.getElementById('map-scroll'), canvas = document.getElementById('map-canvas');
    const W = canvas.clientWidth || 393;
    const L = this.mapLayout(W);
    this.mapSections = L.sections;
    const current = L.nodes.find(n => n.state === 'open') || null;
    this.mapCurrent = current;
    const allStars = Campaign.list().reduce((n, ch) => n + ch.cases.reduce((m, _, i) => m + Campaign.stars(ch.key, i), 0), 0);
    document.getElementById('campaign-total').textContent = `★ ${allStars}/${Campaign.total() * 3}`;
    // wereldkiezer: springt naar de banner van die wereld
    document.getElementById('world-tabs').innerHTML = Themes.list().map(t => {
      const sec = L.sections.find(s => s.theme === t.id);
      return `<button type="button" class="world-tab" data-theme="${t.id}">${t.icon} ${t.short}${sec.buy ? '<small>🔒 Pass</small>' : sec.need > 0 ? `<small>${AP_T`nog ${sec.need} {0|one:zaak|other:zaken}`}</small>` : ''}</button>`;
    }).join('');
    document.querySelectorAll('.world-tab').forEach(b => b.addEventListener('click', () => this.scrollToWorld(b.dataset.theme)));
    // secties: banner, pad, decoraties, wegwijzers, knopen
    canvas.style.height = `${L.height}px`;
    canvas.innerHTML = L.sections.map(sec => {
      const th = sec.th, accent = th ? th.map.accent : '#5A3E2B', ring = th ? th.map.ring : '#B8955C';
      const nodesIn = sec.items.filter(i => i.type === 'node');
      const onPath = sec.items.filter(i => i.type === 'node' || i.type === 'mini' || i.type === 'chest' || i.type === 'practice');
      const d = onPath.map((i, n) => (n ? 'L' : 'M') + (i.x * W / 100).toFixed(1) + ' ' + (i.y - sec.top)).join(' ');
      let html = `<div class="map-world map-${sec.theme}${sec.open ? '' : ' locked'}" data-theme="${sec.theme}" style="top:${sec.top}px;height:${sec.height}px;--wa:${accent};--wr:${ring}">`;
      sec.items.filter(i => i.type === 'unit').forEach(u => { html += `<div class="map-unit part-${u.part}${u.open ? '' : ' locked'}" style="top:${u.top - sec.top}px;height:${u.height}px"></div>`; });
      if (th) {
        const sub = sec.open ? AP_T`${sec.done} van ${sec.total} zaken · ★ ${sec.stars}/${sec.total * 3}`
                             : sec.buy ? AP_T`🔒 Deze wereld hoort bij de Crimson Pass, of koop hem los voor ${Store.price(Store.worldId(th.id))}. De dagelijkse zaak en de zaak van de week spelen hier gratis.`
                             : AP_T`🔒 Los nog ${sec.need} {0|one:zaak|other:zaken} op (vrij spel of dagelijks) om deze wereld te openen`;
        const buyBtn = sec.buy ? `<button type="button" class="btn btn-gold btn-sm map-buy" data-theme="${th.id}">${AP_T`🛒 Ontgrendel ${th.title}`}</button>` : '';
        html += `<div class="map-banner">${MapArt.banner(th.id)}<div class="map-banner-card"><b>${th.icon} ${th.title}</b><span>${sub}</span>${buyBtn}</div></div>`;
      }
      html += `<svg class="map-path" width="${W}" height="${sec.height}" viewBox="0 0 ${W} ${sec.height}" aria-hidden="true"><path d="${d}"/></svg>`;
      if (th) nodesIn.forEach((it, i) => {
        const px = it.x === 20 ? 64 : it.x === 80 ? 36 : (i % 2 ? 12 : 88);
        html += `<span class="mapprop-wrap" style="left:${px}%;top:${it.y - sec.top + 46}px">${MapArt.prop(th.id, i)}</span>`;
      });
      sec.items.forEach(it => {
        const yy = it.y - sec.top;
        if (it.type === 'unit') return;
        if (it.type === 'sign') { html += `<span class="msign${it.done ? ' done' : it.open ? '' : ' locked'}" style="top:${yy}px">${it.open ? '' : '🔒 '}${it.title}${it.count ? `<small>${it.count}</small>` : ''}</span>`; return; }
        if (it.type === 'mini') {
          const name = it.kind === 'liar' ? AP_T('Wie liegt?') : AP_T('Vluchtige blik');
          const sub = it.state === 'done' ? '★'.repeat(it.best) + '☆'.repeat(3 - it.best) : name;
          html += `<button type="button" class="mmini ${it.state}" style="left:${it.x}%;top:${yy}px" data-chapter="${it.chapter}" data-after="${it.afterNum}" aria-label="Minigame ${name}">` +
                  `${it.state === 'locked' ? '🔒' : it.kind === 'liar' ? '🎯' : '👁️'}<span class="mnode-stars">${sub}</span></button>`;
          return;
        }
        if (it.type === 'practice') {
          html += `<button type="button" class="mpractice ${it.state}" style="left:${it.x}%;top:${yy}px" aria-label="${AP_T('Oefenzaak')}${it.state === 'done' ? ' ✓' : ''}">` +
                  `${it.state === 'done' ? '✓' : '🎓'}<span class="mnode-stars">${AP_T('Oefenzaak')}</span></button>`;
          return;
        }
        if (it.type === 'chest') {
          html += `<button type="button" class="mchest ${it.state}" style="left:${it.x}%;top:${yy}px" data-chapter="${it.chapter}" aria-label="${AP_T('Bewijskist')}">` +
                  `${this.chestSvg()}<span class="mnode-stars">${it.state === 'done' ? AP_T('geopend') : it.state === 'open' ? AP_T('Open mij!') : AP_T('bewijskist')}</span></button>`;
          return;
        }
        const stars = it.stars ? '★'.repeat(it.stars) + (it.stars < 3 ? `<span class="miss">${'★'.repeat(3 - it.stars)}</span>` : '') : '';
        html += `<button type="button" class="mnode ${it.state}" style="left:${it.x}%;top:${yy}px" data-chapter="${it.chapter}" data-idx="${it.idx}" aria-label="${it.archive ? it.title : AP_T`Zaak ${it.num}: ${it.title}`}">` +
                `${it.state === 'locked' ? '🔒' : it.archive ? '📁' : it.num}${stars ? `<span class="mnode-stars">${stars}</span>` : ''}${it === current ? '<span class="mnode-pin">🕵️</span>' : ''}</button>`;
      });
      return html + '</div>';
    }).join('');
    canvas.querySelectorAll('.mnode').forEach(b => b.addEventListener('click', () =>
      this.openNode(L.nodes.find(n => n.chapter === b.dataset.chapter && n.idx === +b.dataset.idx))));
    // the practice case on the path plays again from there (same as "Oefenzaak" in the menu)
    canvas.querySelectorAll('.mpractice').forEach(b => b.addEventListener('click', () => { Board.startTutorial(); this.navigateTo('board'); }));
    canvas.querySelectorAll('.map-buy').forEach(b => b.addEventListener('click', () => this.openStore('world:' + b.dataset.theme)));
    canvas.querySelectorAll('.mmini').forEach(b => b.addEventListener('click', () => {
      if (b.classList.contains('locked')) return this.showToast('🔒', AP_T`Los eerst zaak ${b.dataset.after} op, dan gaat deze minigame open.`);
      if (typeof MiniGame !== 'undefined' && MiniGame.start(b.dataset.chapter)) this.navigateTo('mini');
    }));
    canvas.querySelectorAll('.mchest').forEach(b => b.addEventListener('click', () => {
      if (b.classList.contains('locked')) return this.showToast('🔒', AP_T('Maak eerst alle acht zaken van dit deel af, dan gaat de bewijskist open.'));
      if (b.classList.contains('done')) return this.showToast('🏅', AP_T('Deze kist is al open. De stempel staat in de vitrine.'));
      this.showChest(b.dataset.chapter);
    }));
    this.closeNode();
    // grote knop onderin
    const play = document.getElementById('btn-map-play');
    if (current) { play.disabled = false; play.textContent = AP_T`▶ Speel ${current.archive ? current.title : AP_T`zaak ${current.num} · ${current.title}`}`; }
    else { play.disabled = true; play.textContent = AP_T('✓ Alles opgelost'); }
    this.mapTarget = current || L.nodes[L.nodes.length - 1];
    setTimeout(() => this.scrollToCurrent(), 0);
  },
  scrollToCurrent() {
    const scroll = document.getElementById('map-scroll');
    if (!scroll || !this.mapTarget || !scroll.clientHeight) return;
    scroll.scrollTop = Math.max(0, this.mapTarget.y - scroll.clientHeight * 0.45);
    this.mapSpy();
  },
  scrollToWorld(themeId) {
    const sec = (this.mapSections || []).find(s => s.theme === themeId);
    if (!sec) return;
    const scroll = document.getElementById('map-scroll');
    this.mapWorld = themeId;
    this.markWorldTab(themeId);
    if (typeof scroll.scrollTo === 'function') { try { scroll.scrollTo({ top: sec.top, behavior: 'smooth' }); return; } catch (e) { /* oudere webview */ } }
    scroll.scrollTop = sec.top;
  },
  markWorldTab(themeId) {
    document.querySelectorAll('.world-tab').forEach(b => {
      const on = b.dataset.theme === themeId;
      if (on && !b.classList.contains('active') && typeof b.scrollIntoView === 'function') { try { b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); } catch (e) { /* oud */ } }
      b.classList.toggle('active', on);
    });
  },
  // welke wereld is in beeld? (kiezer volgt het scrollen)
  mapSpy() {
    const scroll = document.getElementById('map-scroll');
    if (!scroll || !this.mapSections) return;
    const pos = scroll.scrollTop + (scroll.clientHeight || 520) * 0.4;
    let cur = this.mapSections[0];
    this.mapSections.forEach(s => { if (!s.archive && s.top <= pos) cur = s; });
    if (cur) this.mapWorld = cur.theme;
    this.markWorldTab(this.mapWorld);
  },
  openNode(it) {
    if (!it) return;
    const pop = document.getElementById('map-pop');
    const d = DIFFICULTY[it.difficulty] || {};
    const stars = it.stars ? '★'.repeat(it.stars) + '☆'.repeat(3 - it.stars) : '☆☆☆';
    const locked = it.state === 'locked';
    const th = Themes.get(it.theme);
    const lockText = this.isPaidLocked(th) && !it.archive && !this.isSample(th.id, (Campaign.chapter(it.chapter) || {}).part) ? AP_T`${th.title} hoort bij de Crimson Pass. Ontgrendel de wereld in de winkel, of speel hier de dagelijkse zaak.`
      : !this.themeUnlocked(th) && !it.archive ? AP_T`Los eerst ${th.unlock} zaken op (vrij spel of dagelijks) om ${th.title} te openen.`
      : it.archive ? (Campaign.chapterOpen(Campaign.ARCHIVE) ? AP_T('Los eerst het vorige dossier op.') : AP_T`Het archief opent na ${Campaign.ARCHIVE_UNLOCK} campagnezaken.`)
      : it.idx === 0 ? AP_T('Maak eerst het vorige deel af.') : AP_T`Los eerst zaak ${it.num - 1} op.`;
    pop.innerHTML = `<div class="map-pop-card" style="--wa:${th.map.accent};--wr:${th.map.ring}">
      <div class="map-pop-head"><h3>${it.archive ? `${it.title} · ${th.icon}` : AP_T`Zaak ${it.num}: ${it.title}`}</h3><span class="diff-pill diff-${it.difficulty}">${d.icon || ''} ${d.label || it.difficulty}</span></div>
      <p>${locked ? '🔒 ' + lockText : it.story}</p>
      <p class="map-pop-rule">${AP_T('★★★ = zonder hint én in één keer goed · ★★ = één van de twee · ★ = opgelost')}</p>
      <div class="map-pop-row"><span class="map-pop-best">${AP_T('Beste score:')} <b>${stars}</b></span>${locked ? '' : `<button type="button" class="btn btn-primary btn-sm" id="btn-pop-play">${it.stars ? AP_T('Speel opnieuw') : AP_T('Speel')}</button>`}</div>
    </div>`;
    pop.hidden = false;
    const b = document.getElementById('btn-pop-play');
    if (b) b.addEventListener('click', () => { this.closeNode(); this.startCampaignCase(it.chapter, it.idx); });
  },
  closeNode() { const pop = document.getElementById('map-pop'); if (pop) { pop.hidden = true; pop.innerHTML = ''; } },
  playCurrent() { if (this.mapCurrent) this.startCampaignCase(this.mapCurrent.chapter, this.mapCurrent.idx); },

  partsSeen() { try { return JSON.parse(this.storageGet('crimson-parts-seen') || '[]'); } catch (e) { return []; } },
  // Eerste zaak van een deel: eerst de "Nieuw deel"-splash, dan de briefing van Van Dam, dan het bord.
  startCampaignCase(key, idx, direct = false) {
    const c = Campaign.caseAt(key, idx);
    if (!c) return this.showToast('⚠️', AP_T('Deze zaak kon niet geladen worden.'));
    const ch = Campaign.chapter(key);
    if (this.isPaidLocked(Themes.get(c.theme)) && !this.isSample(c.theme, ch && ch.part)) return this.openStore('world:' + c.theme);
    this.hideModal('chest-modal');
    const go = () => {
      if (!Board.start(c.difficulty, c.seed, false, c.theme, c)) return this.showToast('⚠️', AP_T('Deze zaak kon niet geladen worden.'));
      this.storageSet('crimson-last-world', c.theme);
      this.navigateTo('board');
      this.showBriefing(c, ch);
    };
    // straight from the practice case: no part splash in between (the cast is on the board itself); later parts keep theirs
    if (direct && ch && !this.partsSeen().includes(key)) this.storageSet('crimson-parts-seen', JSON.stringify([...this.partsSeen(), key]));
    if (ch && idx === 0 && !this.partsSeen().includes(key)) this.showPartSplash(ch, go); else go();
  },
  showBriefing(c, ch) {
    const b = Mentor.briefing(Board.puzzle, c, ch);
    document.getElementById('briefing-sub').textContent = b.sub;
    document.getElementById('briefing-text').textContent = I18n.quote(b.text);
    Board.stopTimer();   // de klok loopt pas na "Aan de slag"
    this.showModal('briefing-modal');
    // 1.6: Van Dam groot en levend (rive-art.js): hij praat zolang je leest, tot "Aan de slag" (hooguit 7 s)
    if (typeof LiveMentor !== 'undefined') LiveMentor.show(document.getElementById('briefing-portrait'), b.text);
  },
  // Nieuw deel: kaart in de kleur van de wereld met draaiende stralen. Nieuwe
  // wereld (deel I): bovendien de banner van de kaart en de hele cast die één
  // voor één tevoorschijn komt.
  showPartSplash(ch, then) {
    const th = Themes.get(ch.theme), first = ch.part === 1, parts = Campaign.chaptersFor(th.id).length;
    const $ = id => document.getElementById(id);
    $('part-card').style.setProperty('--wa', th.map.accent);
    $('part-ribbon').textContent = first ? AP_T('✨ Nieuwe wereld') : AP_T`Nieuw deel · ${ch.part} van ${parts}`;
    const banner = $('part-banner');
    banner.hidden = !first;
    banner.innerHTML = first ? MapArt.banner(th.id) : '';
    $('part-icon').textContent = first ? th.icon : (ch.icon || th.icon);
    $('part-icon').hidden = first;
    $('part-title').textContent = first ? th.title : ch.title;
    $('part-intro').textContent = first ? AP_T`${ch.title}. ${ch.intro}` : ch.intro;
    const cast = $('part-cast');
    cast.hidden = !first;
    cast.innerHTML = first ? th.suspects.map((sp, i) => `<span class="part-ava" style="--i:${i}">${Avatars.suspect(sp, i)}</span>`).join('') : '';
    $('part-reward').textContent = first
      ? AP_T`${th.suspects.length} verdachten, ${parts} delen, ${Campaign.worldTotal(th.id)} zaken. Halverwege elk deel een minigame, aan het eind een bewijskist.`
      : AP_T`Halverwege wacht een minigame, aan het eind een bewijskist: punten, een vrije dag en een stempel.`;
    $('btn-part-go').textContent = AP_T`Begin ${ch.title.split(' · ')[0]}`;
    const seen = this.partsSeen();
    if (!seen.includes(ch.key)) { seen.push(ch.key); this.storageSet('crimson-parts-seen', JSON.stringify(seen)); }
    this.partThen = then;
    Sound.play('medal');
    this.showModal('part-modal');
  },
  chestSvg() {
    return '<svg viewBox="0 0 60 52" class="chest-svg" aria-hidden="true"><ellipse cx="30" cy="48" rx="22" ry="2.5" fill="rgba(0,0,0,0.07)"/>' +
      '<rect x="6" y="22" width="48" height="24" rx="4" fill="#8B5A2B" stroke="#1A1108" stroke-width="2"/><rect x="7" y="23" width="46" height="5" fill="#6B4423"/>' +
      '<path d="M13 28v16M47 28v16" stroke="#B8955C" stroke-width="3"/><rect x="25" y="24" width="10" height="11" rx="2" fill="#F0CE8E" stroke="#1A1108" stroke-width="1.5"/>' +
      '<g class="chest-lid"><rect x="4" y="9" width="52" height="16" rx="6" fill="#A9713A" stroke="#1A1108" stroke-width="2"/><rect x="4" y="19" width="52" height="4" fill="#B8955C"/><rect x="25" y="14" width="10" height="9" rx="2" fill="#F0CE8E" stroke="#1A1108" stroke-width="1.5"/></g></svg>';
  },
  // Bewijskist: verschijnt na de laatste zaak van een deel (en op de kaart voor wie
  // het deel al af had). Tik = open: punten, een vrije dag, een stempel, en de
  // knop naar het volgende deel.
  showChest(key) {
    const ch = Campaign.chapter(key);
    if (!ch || !Campaign.chapterDone(key)) return;
    const th = Themes.get(ch.theme), reward = Campaign.chestReward(key), opened = Campaign.chestOpened(key);
    const $ = id => document.getElementById(id);
    const card = $('chest-card');
    card.style.setProperty('--wa', th.map.accent);
    card.classList.remove('opened');
    $('chest-ribbon').textContent = reward.world ? AP_T('🏆 Wereld voltooid!') : AP_T('✓ Deel voltooid');
    $('chest-title').textContent = ch.title;
    $('chest-sub').textContent = opened ? AP_T('Deze kist is al open.') : reward.world ? AP_T`Alle ${Campaign.worldTotal(th.id)} zaken van ${th.title} opgelost. Tik op de kist.` : AP_T('Alle acht zaken opgelost. Tik op de bewijskist.');
    $('chest-btn').innerHTML = `<span class="chest-glow"></span>${this.chestSvg()}`;
    $('chest-rewards').hidden = true;
    $('chest-actions').hidden = true;
    $('chest-btn').onclick = () => this.openChest(key);
    this.showModal('chest-modal');
    Sound.play('clue');
  },
  openChest(key) {
    const r = Campaign.openChest(key);
    const ch = Campaign.chapter(key), th = Themes.get(ch.theme);
    const $ = id => document.getElementById(id);
    const card = $('chest-card');
    if (card.classList.contains('opened')) return;
    card.classList.add('opened');
    if (r) {
      Progress.addPoints(r.points);
      Progress.addFreeze();
      $('chest-rewards').innerHTML = [AP_T`🪙 +${r.points} punten`, AP_T('🧊 Een vrije dag'), AP_T`${ch.icon || '🏅'} Stempel: ${ch.title.split(' · ')[0]}`]
        .map((t, i) => `<span class="reward" style="--i:${i}">${t}</span>`).join('');
      $('chest-sub').textContent = r.world ? AP_T`${th.title} is helemaal opgelost. Wat een speurder.` : AP_T('Goed werk, Rekruut. Dit is van jou.');
      Sound.play('win');
      if (typeof Board !== 'undefined' && Board.buzz) Board.buzz(30);
      if (typeof Board !== 'undefined' && Board.confetti) { try { Board.confetti(); } catch (e) { /* alleen op het resultaatscherm */ } }
    } else {
      $('chest-rewards').innerHTML = `<span class="reward" style="--i:0">${AP_T('Al geopend')}</span>`;
    }
    $('chest-rewards').hidden = false;
    const next = Campaign.nextChapter(key);
    const btnNext = $('btn-chest-next');
    btnNext.hidden = !next;
    if (next) { btnNext.textContent = `▶ ${next.title}`; btnNext.onclick = () => { this.hideModal('chest-modal'); this.startCampaignCase(next.key, 0); }; }
    $('btn-chest-map').onclick = () => { this.hideModal('chest-modal'); this.openMap(ch.theme); };
    $('chest-actions').hidden = false;
    this.updateBoardStats();
    this.renderHome();
  },

  // ══════════════════════════════════════════════════════════
  //  WINKEL: Crimson Pass, hints, wereldpakketten, bordthema's
  // ══════════════════════════════════════════════════════════
  // reden: 'hint' | 'world:<id>' | 'cosmetics' | null — bepaalt de kop en welke rij oplicht
  openStore(reason = null) {
    this.storeReason = reason;
    if (typeof Meting !== 'undefined') Meting.send('store_open', String(reason || 'menu').split(':')[0]);
    this.renderStore();
    this.showModal('store-modal');
    Store.loadPrices().then(() => this.renderStore());
  },
  // 1.6 (paywalls review): the Pass screen shows what is behind the door before it asks. A closed world opens with its
  // banner, its cast and what waits after part I (the cliffhanger of part I is the reason to go on); the Pass card shows
  // every world it opens with its cases, and the worlds one by one as an anchor next to "Open alles". "Niet nu" closes.
  renderStore() {
    const $ = id => document.getElementById(id);
    if (!$('store-rows')) return;
    const reason = this.storeReason, pass = Store.hasPass();
    const world = reason && reason.startsWith('world:') ? Themes.get(reason.slice(6)) : null;
    const lead = $('store-lead');
    const leadText = reason === 'hint' ? AP_T`Je gratis hints voor vandaag zijn op. Morgen krijg je er weer ${Store.FREE_HINTS_PER_DAY}. Los een campagnezaak op met drie sterren en je verdient er één.`
      : world ? AP_T`${world.title} zit in de Crimson Pass. Of ontgrendel alleen deze wereld.`
      : reason === 'cosmetics' ? AP_T('Bordthema\'s en portretlijsten zitten in de Crimson Pass. Of ontgrendel alleen de thema\'s en lijsten.') : '';
    lead.textContent = leadText; lead.hidden = !leadText;
    const door = $('store-door');
    if (door) {
      door.hidden = !world || Store.ownsWorld(world.id);
      door.innerHTML = door.hidden ? '' : this.storeDoor(world);
    }
    const card = $('pass-card');
    card.classList.toggle('owned', pass);
    const paid = Store.paidWorlds(), cases = paid.reduce((n, id) => n + Campaign.worldTotal(id), 0);
    const strip = $('pass-worlds');
    if (strip) {
      strip.hidden = pass;
      strip.innerHTML = pass ? '' : `<p class="pass-worlds-cap">${AP_T`${paid.length} werelden, ${cases} zaken`}</p>` +
        `<div class="pass-strip" role="list">${(world && paid.includes(world.id) ? [world.id, ...paid.filter(id => id !== world.id)] : paid).map(id => {
          const t = Themes.get(id), n = Campaign.worldTotal(id);
          return `<div class="pass-tile${Store.ownsWorld(id) ? ' owned' : ''}${world && world.id === id ? ' hl' : ''}" role="listitem"><div class="pass-tile-art">${MapArt.banner(id)}</div>` +
            `<b>${t.icon} ${t.short}</b><small>${Store.ownsWorld(id) ? AP_T('✓ Van jou') : AP_T`${n} {0|one:zaak|other:zaken}`}</small></div>`;
        }).join('')}</div>`;
    }
    const anchor = $('pass-anchor'), apart = pass ? null : Store.worldsApart();
    if (anchor) { anchor.hidden = !apart; anchor.textContent = apart ? AP_T`${apart.count} werelden los: ${apart.total}` : ''; }
    $('btn-buy-pass').textContent = pass ? AP_T('✓ Je hebt de Crimson Pass') : AP_T`Open alles · ${Store.price(Store.IDS.pass)}`;
    $('btn-buy-pass').disabled = pass;
    const close = $('btn-close-store'), later = $('btn-store-later');
    if (close) close.textContent = pass ? AP_T('Sluiten') : AP_T('Niet nu');
    if (later) later.hidden = pass;
    const row = (icon, title, sub, productId, owned, hl, key) => `<div class="store-row${owned ? ' owned' : ''}${hl ? ' hl' : ''}">
      <span class="store-icon">${icon}</span><span class="store-text"><b>${title}</b><small>${sub}</small></span>
      <button type="button" class="btn ${owned ? 'btn-ghost' : 'btn-primary'}" data-product="${productId}" ${owned ? 'disabled' : ''}>${owned ? AP_T('✓ Van jou') : Store.price(productId)}</button></div>`;
    // a closed world: its own row comes straight under the Pass, so "or just this world" needs no scrolling
    const first = world && Store.isPaidWorld(world.id) && !Store.ownsWorld(world.id) ? world.id : null;
    let html = first ? row(world.icon, world.title, AP_T`${Campaign.worldTotal(first)} zaken in ${Campaign.chaptersFor(first).length} delen · ${world.tagline}`, Store.worldId(first), false, true) : '';
    html += `<p class="store-head">${AP_T('Extra\'s')}</p>`;
    html += row('💡', AP_T`${Store.HINT_PACK} hints`, pass ? AP_T('Met de Pass zijn hints onbeperkt.') : AP_T`Je hebt er nu ${Store.hintLabel()}. Elke dag krijg je ${Store.FREE_HINTS_PER_DAY} gratis.`, Store.IDS.hints, pass, reason === 'hint');
    html += row('🎨', AP_T('Bordthema\'s en lijsten'), AP_T('Nacht, sepia en kraftpapier; gouden, zilveren en crimson lijst.'), Store.IDS.cosmetics, Store.ownsCosmetics(), reason === 'cosmetics');
    html += `<p class="store-head">${AP_T('Werelden')}</p>`;
    Store.paidWorlds().filter(id => id !== first).forEach(id => {
      const t = Themes.get(id);
      html += row(t.icon, t.title, AP_T`${Campaign.worldTotal(id)} zaken in ${Campaign.chaptersFor(id).length} delen · ${t.tagline}`, Store.worldId(id), Store.ownsWorld(id), reason === 'world:' + id);
    });
    $('store-rows').innerHTML = html;
    $('store-rows').querySelectorAll('[data-product]').forEach(b => b.addEventListener('click', () => this.buy(b.dataset.product)));
    $('btn-buy-pass').onclick = () => this.buy(Store.IDS.pass);
    const hl = !world && $('store-rows').querySelector('.store-row.hl');
    if (hl && hl.scrollIntoView) { try { hl.scrollIntoView({ block: 'nearest' }); } catch (e) { /* oud */ } }
  },
  // behind the door of a closed world: banner, its suspects, and the parts and cases after part I
  storeDoor(th) {
    const chs = Campaign.chaptersFor(th.id), rest = chs.filter(c => c.part > 1);
    const n = rest.reduce((m, c) => m + c.cases.length, 0), p1 = chs[0] ? chs[0].title.split(' · ')[0] : '';
    const text = chs[0] && Campaign.chapterDone(chs[0].key)
      ? AP_T`Je hebt ${p1} opgelost. Daarna wachten nog ${rest.length} {1|one:deel|other:delen} met ${n} {2|one:zaak|other:zaken}.`
      : AP_T`${p1} staat al open. Daarna wachten nog ${rest.length} {1|one:deel|other:delen} met ${n} {2|one:zaak|other:zaken}.`;
    const faces = th.suspects.slice(0, 6).map(s => `<img src="${s.portrait}" alt="" loading="lazy" draggable="false">`).join('');
    return `<div class="store-door-art">${MapArt.banner(th.id)}<div class="store-door-cast" aria-hidden="true">${faces}</div></div>` +
      `<div class="store-door-text"><b>${th.icon} ${th.title}</b><span>${text}</span></div>`;
  },
  // 1.6: buy_tap (a price button) and buy_cancel (Apple's sheet closed without buying) next to store_open and purchase,
  // so the counters show whether players stop at our offer or at the price in the Apple sheet
  async buy(productId) {
    if (!Store.available()) return this.showToast('🛒', AP_T('Aankopen werken alleen in de app uit de App Store of Google Play.'));
    const what = Store.label(productId), count = (e, a) => { if (typeof Meting !== 'undefined') Meting.send(e, a); };
    count('buy_tap', what);
    const r = await Store.buy(productId);
    if (r.ok) {
      count('purchase', what);
      if (productId === Store.IDS.pass) Progress.setFreezes(Progress.freezes() + 2);
      Sound.play('win');
      this.showToast('🎉', productId === Store.IDS.hints ? AP_T`${Store.HINT_PACK} hints erbij. Veel speurplezier!` : productId === Store.IDS.pass ? AP_T('Welkom bij de Crimson Pass: alles staat open.') : AP_T('Gekocht! Veel speurplezier.'));
      this.onStoreChange();
    } else if (r.state === 'cancelled') count('buy_cancel', what);
    else if (r.state === 'pending') this.showToast('⏳', AP_T('De aankoop wacht op goedkeuring (bijvoorbeeld van een ouder).'));
    else this.showToast('⚠️', AP_T('De aankoop is niet gelukt. Probeer het later nog eens.'));
  },
  async restorePurchases() {
    if (!Store.available()) return this.showToast('🛒', AP_T('Herstellen werkt alleen in de app uit de App Store of Google Play.'));
    const before = JSON.stringify(Store.state());
    const st = await Store.restore();
    this.onStoreChange();
    this.showToast(JSON.stringify(st) !== before || st.pass ? '✓' : 'ℹ️', st.pass || (st.worlds || []).length || st.cosmetics ? AP_T('Je aankopen zijn hersteld.') : AP_T('Geen eerdere aankopen gevonden voor dit account.'));
  },
  // na een aankoop of herstel: alles wat van bezit afhangt opnieuw tekenen
  onStoreChange() {
    Store.applyLook();
    this.renderStore();
    this.renderLook();
    this.updateBoardStats();
    if (this.currentScreen === 'campaign') this.renderMap();
    if (typeof Board !== 'undefined' && Board.updateTools && Board.puzzle) Board.updateTools();
  },
  // uiterlijk in de instellingen: bordthema en portretlijst
  renderLook() {
    const skins = document.getElementById('look-skins'), frames = document.getElementById('look-frames');
    if (!skins || !frames) return;
    const owns = Store.ownsCosmetics();
    const opt = (kind, it, on) => `<button type="button" class="look-opt${on ? ' on' : ''}${Store.canUse(it) ? '' : ' locked'}" data-${kind}="${it.id}"><i></i>${Store.canUse(it) ? '' : '🔒 '}${AP_T(it.name)}</button>`;
    skins.innerHTML = Store.SKINS.map(it => opt('skin', it, Store.skin() === it.id)).join('');
    frames.innerHTML = Store.FRAMES.map(it => opt('frame', it, Store.frame() === it.id)).join('');
    const note = document.getElementById('look-note');
    if (note) note.textContent = owns ? AP_T('Bordthema en lijst om je rang') : AP_T('Bordthema\'s en lijsten zitten in de Crimson Pass');
    skins.querySelectorAll('.look-opt').forEach(b => b.addEventListener('click', () => { if (!Store.setSkin(b.dataset.skin)) return this.openStore('cosmetics'); this.renderLook(); }));
    frames.querySelectorAll('.look-opt').forEach(b => b.addEventListener('click', () => { if (!Store.setFrame(b.dataset.frame)) return this.openStore('cosmetics'); this.renderLook(); }));
  },
  bindStore() {
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('btn-close-store', () => this.hideModal('store-modal'));
    on('btn-store-later', () => this.hideModal('store-modal'));
    const storeModal = document.getElementById('store-modal');
    if (storeModal) storeModal.addEventListener('click', e => { if (e.target === storeModal) this.hideModal('store-modal'); });
    on('btn-store-restore', () => this.restorePurchases());
    on('btn-restore', () => this.restorePurchases());
    on('btn-open-store', () => { this.hideModal('settings-modal'); this.openStore(null); });
    // taalkeuze: elke taal in haar eigen schrift; kiezen = onthouden en herladen
    const langSel = document.getElementById('lang-select');
    if (langSel && typeof I18n !== 'undefined') {
      langSel.innerHTML = I18n.LANGS.map(([code, name, dir]) => `<option value="${code}" lang="${code}" dir="${dir}"${code === I18n.lang ? ' selected' : ''}>${name}</option>`).join('');
      langSel.addEventListener('change', () => I18n.set(langSel.value));
    }
    Store.applyLook();
    this.renderLook();
    Store.refresh().then(st => { if (st) this.onStoreChange(); });
    // een ingewisselde code of een goedgekeurde aankoop terwijl de app open is: zelfde welkom als na de koopknop
    Store.listen(news => {
      if (news.pass) Progress.setFreezes(Progress.freezes() + 2);
      if (news.pass || news.hints) {
        Sound.play('win');
        this.showToast('🎉', news.pass ? AP_T('Welkom bij de Crimson Pass: alles staat open.') : AP_T`${Store.HINT_PACK} hints erbij. Veel speurplezier!`);
      }
      this.onStoreChange();
    });
  },

  // ══════════════════════════════════════════════════════════
  //  THUISSCHERM: dagelijkse zaak, weekstrook, zaak van de week
  // ══════════════════════════════════════════════════════════
  bindHome() {
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('btn-free', () => this.navigateTo('free'));
    on('btn-free-back', () => this.navigateTo('menu'));
    on('btn-awards', () => this.openAwards());
    on('btn-awards-back', () => this.navigateTo('menu'));
    on('menu-rank', () => this.openAwards());
    on('btn-week', () => this.startWeekly());
    on('btn-week-share', () => this.shareAny(Progress.weekShare()));
    on('btn-map', () => { if (Board.campaignCase) this.openMap(Board.campaignCase.theme); else this.navigateTo('menu'); });
    document.querySelectorAll('.awards-tab').forEach(t => t.addEventListener('click', () => this.showAwardsTab(t.dataset.tab)));
  },
  renderHome() {
    const set = (id, t) => { const el = document.getElementById(id); if (el) el.textContent = t; };
    if (!document.getElementById('daily-title')) return;
    const dayNo = this.getDayNumber(), theme = Themes.forDay(dayNo);
    const done = this.storageGet('crimson-board-daily-done') === new Date().toDateString();
    set('daily-title', AP_T`Zaak van vandaag: ${Progress.dailyTitle(dayNo)}`);
    set('daily-text', AP_T`${theme.icon} ${theme.title}. ${theme.tagline}`);
    set('daily-bonus', done ? AP_T('✓ Vandaag opgelost') : AP_T`🪙 +${Progress.DAILY_BONUS} punten`);
    set('btn-board-daily', done ? AP_T('Nog een zaak') : AP_T('Speel'));
    const starter = document.getElementById('daily-starter');
    if (starter) starter.hidden = done || !this.dailyCase().starter;   // 1.7: eerste week, makkelijkere dagzaak
    this.renderWeek();
    const w = Progress.weekly(), wdone = Progress.weekDone(), wt = Themes.get(w.theme);
    set('week-title', w.title);
    set('week-text', wdone
      ? AP_T`Opgelost! Week ${w.week} · ${wt.icon} ${wt.title}. Volgende week ligt er een nieuwe zaak.`
      : AP_T`Week ${w.week} · ${wt.icon} ${wt.title} · ${DIFFICULTY.meester.label}. Elke week één speciale zaak op meesterniveau; iedereen speelt dezelfde. Deel je resultaat met andere speurders.`);
    set('week-bonus', wdone ? AP_T('✓ Opgelost') : AP_T`🪙 +${Progress.WEEK_BONUS} punten`);
    set('btn-week', wdone ? AP_T('Nog eens') : AP_T('Start'));
    const ws = document.getElementById('btn-week-share');
    if (ws) ws.hidden = !wdone;
    this.updateCampaignProgress();
  },
  renderWeek() {
    // letter in het rondje: de korte dagletter van de taal zelf (Intl: "ح" in het Arabisch, "月" in het
    // Japans), anders de eerste lettergreep van het label (Urdu heeft geen korte vorm in Intl)
    const locale = typeof I18n !== 'undefined' ? I18n.locale() : 'nl-NL';
    const latin = typeof I18n === 'undefined' || ['nl', 'en', 'de', 'es', 'fr', 'id', 'it', 'pt', 'tr', 'vi'].includes(I18n.lang);
    const firstLetter = (t, i) => {
      try {
        const n = new Intl.DateTimeFormat(locale, { weekday: 'narrow' }).format(new Date(2026, 9, 5 + i));   // 5 okt 2026 is een maandag
        if (n && (latin || !/^[A-Za-z]+$/.test(n))) return n;
      } catch (e) { /* oude browser */ }
      try { return [...new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(t)][0].segment; } catch (e) { return Array.from(t)[0] || ''; }
    };
    const strip = document.getElementById('week-strip');
    if (!strip) return;
    const days = Progress.week();
    // gemist (1.6): stippellijn, tik = alsnog spelen; laat gespeeld: goud vinkje, telt niet voor de streak
    strip.innerHTML = days.map((d, i) => `<span class="wday${d.played ? ' played' : ''}${d.late ? ' late' : ''}${d.missed ? ' missed' : ''}${d.today ? ' today' : ''}${d.future ? ' future' : ''}${d.reward ? ' reward' : ''}"${d.missed ? ` data-missed="${d.key}" role="button" tabindex="0" aria-label="${d.label} · ${AP_T('Gemist')}"` : ''}><i>${d.played || d.late ? '✓' : d.reward ? '🏅' : firstLetter(d.label, i)}</i>${d.label}</span>`).join('');
    this.renderMissed();
    const note = document.getElementById('streak-note');
    const today = days.find(d => d.today);
    const playedToday = !!(today && today.played);
    const count = this.streak.count || 0, freezes = Progress.freezes();
    // na vijf uur 's middags en nog niet gespeeld: de streak loopt gevaar
    const risk = !playedToday && count >= 2 && new Date().getHours() >= 17;
    if (note) {
      note.textContent = playedToday ? AP_T('Vandaag gespeeld. Tot morgen!')
        : risk ? (freezes ? AP_T`Nog niet gespeeld. Een vrije dag vangt het op, maar liever niet.` : AP_T`Je streak van ${count} dagen loopt vanavond af. Speel één zaak.`)
        : count >= 2 ? AP_T`Speel vandaag om je streak van ${count} dagen te houden` : AP_T('Speel vandaag om je streak te houden');
      note.classList.toggle('risk', risk);
    }
    const pill = document.getElementById('freeze-pill');
    if (pill) {
      pill.hidden = freezes === 0;
      pill.textContent = AP_T`🧊 ${freezes} {0|one:vrije dag|other:vrije dagen}`;
      pill.title = AP_T('Mis je een dag, dan vult een vrije dag het gat en blijft je streak staan.');
    }
    this.renderQuests();
  },
  // ── Gemiste dagzaken (1.6) ────────────────────────────────
  // Onder de weekstrook: de dagzaken van de afgelopen zeven dagen die je miste, met de wereld van die dag.
  // Naspelen telt als opgeloste zaak en voor medailles, niet voor de streak (zie Progress.missedDays).
  renderMissed() {
    const row = document.getElementById('missed-row'), list = document.getElementById('missed-list');
    if (!row || !list || !Progress.missedDays) return;
    const missed = Progress.missedDays();
    row.hidden = !missed.length;
    const locale = typeof I18n !== 'undefined' ? I18n.locale() : 'nl-NL';
    list.innerHTML = missed.map(m => {
      const c = this.dailyCase(m.date), th = Themes.get(c.theme);
      let day = m.key;
      try { day = m.date.toLocaleDateString(locale, { weekday: 'short', day: 'numeric' }); } catch (e) { /* oude browser */ }
      return `<button type="button" class="missed-chip" data-missed="${m.key}" aria-label="${day} · ${th.title} · ${AP_T('Gemist')}"><span class="missed-world">${th.icon}</span><span class="missed-day">${day}</span></button>`;
    }).join('');
  },
  startMissedDaily(key) {
    const m = Progress.missedDays().find(x => x.key === key);
    if (!m) { this.renderHome(); return false; }
    const c = this.dailyCase(m.date);   // een gemiste dag uit je eerste week: ook dan de startersversie van die dag
    const ok = Board.start(c.difficulty, c.seed, false, c.theme, null, { missed: { key, dayNo: c.dayNo, title: c.title } });
    if (ok) this.navigateTo('board');
    else this.showToast('⚠️', AP_T('Kon geen plattegrond genereren, probeer opnieuw.'));
    return ok;
  },

  // opdrachten van vandaag op het startscherm
  renderQuests() {
    const list = document.getElementById('quest-list');
    if (!list || typeof Progress === 'undefined' || !Progress.questsFor) return;
    const st = Progress.questState(), quests = Progress.questsFor();
    list.innerHTML = quests.map(q => {
      const n = Progress.questProgress(q, st), done = n >= q.goal;
      return `<div class="quest${done ? ' done' : ''}" data-quest="${q.id}">
        <span class="quest-icon">${done ? '✅' : q.icon}</span>
        <span class="quest-text">${q.text}<span class="quest-bar"><i style="width:${Math.round(n / q.goal * 100)}%"></i></span></span>
        <span class="quest-count">${done ? `+${Progress.QUEST_POINTS}` : `${n}/${q.goal}`}</span>
      </div>`;
    }).join('');
    const reward = document.getElementById('quest-reward');
    if (reward) {
      const all = st.all || quests.every(q => Progress.questDone(q, st));
      reward.textContent = all ? AP_T('🎁 Alles klaar! Tot morgen.') : AP_T`🎁 Alle drie: +${Progress.QUEST_ALL_POINTS} punten en een vrije dag`;
      reward.classList.toggle('done', all);
    }
  },
  startWeekly() {
    const w = Progress.weekly();
    if (Board.start(w.difficulty, w.seed, false, w.theme, null, { weekly: w })) this.navigateTo('board');
    else this.showToast('⚠️', AP_T('Kon geen plattegrond genereren, probeer opnieuw.'));
  },

  // ══════════════════════════════════════════════════════════
  //  VITRINE & BUREAU: onderscheidingen en bewijsstukken
  // ══════════════════════════════════════════════════════════
  openAwards() { this.renderAwards(); this.navigateTo('awards'); },
  showAwardsTab(tab) {
    document.querySelectorAll('.awards-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    document.getElementById('awards-medals').hidden = tab !== 'medals';
    document.getElementById('awards-vitrine').hidden = tab !== 'vitrine';
  },
  renderAwards() {
    const have = Progress.medals(), n = Progress.MEDALS.filter(m => have[m.id]).length;   // alleen bestaande onderscheidingen tellen
    document.getElementById('awards-points').textContent = AP_T`🪙 ${Progress.points()} punten`;
    document.getElementById('medal-count').textContent = n;
    document.getElementById('awards-medals').innerHTML =
      `<div class="medals-head"><h3>${AP_T('Medailleoverzicht')}</h3><span>${AP_T`${n} van de ${Progress.MEDALS.length} behaald`}</span></div>` +
      Progress.MEDALS.map(m => `<div class="medal${have[m.id] ? ' got' : ''}"><span class="medal-icon">${m.icon}</span><span class="medal-body"><span class="medal-title">${m.title}</span><span class="medal-sub">${have[m.id] ? AP_T`Behaald op ${Progress.formatDate(have[m.id])}` : m.hint}</span></span></div>`).join('');
    const total = Progress.evidenceCount();
    document.getElementById('awards-vitrine').innerHTML =
      `<div class="medals-head"><h3>${AP_T('Bewijsstukken')}</h3><span>${AP_T`${total} van de ${Campaign.total()} verzameld`}</span></div>` +
      Themes.list().map(t => {
        const ev = Progress.evidence(t.id), got = ev.filter(e => e.got).length;
        const stamps = Campaign.chaptersFor(t.id).map(ch => `<span class="stamp${Campaign.chestOpened(ch.key) ? ' got' : ''}" title="${ch.title}">${ch.icon || '🏅'}</span>`).join('');
        return `<div class="shelf-world"><h4>${t.icon} ${t.title} <small>${got}/${ev.length}</small></h4><div class="stamps" aria-label="Stempels">${stamps}</div><div class="shelf">${ev.map(e =>
          `<span class="ev${e.got ? '' : ' miss'}" title="${e.title}"><i>${e.icon}</i><b>${e.got ? e.name : AP_T('Gesloten')}</b></span>`).join('')}</div><div class="shelf-bar"><i style="width:${Math.round(got / ev.length * 100)}%"></i></div></div>`;
      }).join('');
  },
  medalQueue: [],
  medalShowing: false,
  showMedal(m) { this.medalQueue.push(m); if (!this.medalShowing) this.pumpMedals(); },
  pumpMedals() {
    const m = this.medalQueue.shift(), t = document.getElementById('medal-toast');
    if (!m || !t) { this.medalShowing = false; return; }
    this.medalShowing = true;
    document.getElementById('medal-toast-icon').textContent = m.icon;
    document.getElementById('medal-toast-text').textContent = AP_T`Nieuwe trofee: “${m.title}” ontgrendeld.`;
    t.classList.add('show');
    Sound.play('medal');
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => this.pumpMedals(), 400); }, 2800);
  },

  // ══════════════════════════════════════════════════════════
  //  MELDINGEN (alleen in de app: lokale meldingen, @capacitor/local-notifications 7)
  //  Het hele plan wordt opnieuw gezet bij elke opening (start en terugkeer uit de achtergrond), na de dagzaak
  //  en na "Over een uur": eerst alles annuleren, dan plannen. Van Dam is de afzender (titel), nooit de appnaam.
  //   dag       op het herinneringsuur (gewone speeluur + 1, anders 18:30): vandaag als de dagzaak nog open
  //             staat, en 1, 2 en 5 dagen na de laatste opening; na 3 dagen een rustige "terug"-tekst
  //   redder    21:30 op elke avond waarop een streak van 2+ dagen nog te houden is en de dagzaak nog open
  //             staat, met "Speel nu" en "Over een uur"; vervalt zodra de dagzaak is opgelost
  //   later     de redder nog één keer, een uur na "Over een uur" (één keer per avond)
  //   afscheid  7 dagen na de laatste opening precies één bericht; daarna niets tot de speler terugkomt
  // Teksten wisselen per dag (NOTIFY_TEXTS) en noemen de zaak van die dag; geen schuldgevoel, geen verliesdreiging.
  // ══════════════════════════════════════════════════════════
  NOTIFY: {
    IDS: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],   // alles wat we ooit plannen (1-5 was de reeks tot en met 1.5)
    DAY_IDS: 1,           // dag d na vandaag: id 1 + d (d = 0..6); het afscheid op dag 7 is id 8
    RESCUE_IDS: 11,       // redder op dag d: id 11 + d (d = 0..2)
    LATER_ID: 14,
    REMIND_DAYS: [0, 1, 2, 3, 5], FAREWELL_DAY: 7,
    RESCUE_AT: [21, 30], LATER_MIN: 60,
    // een gewone herinnering die later valt dan 19:30 wijkt op een redderavond voor de redder
    QUIET_BEFORE_RESCUE: 120,
    IMAGE: 'res:///assets/vandam.jpg',   // Van Dam als afbeelding (iOS kopieert een bijlage uit de app-bundel)
    THREAD: 'crimson-dossier'
  },
  // Teksten per soort. Elke variant is een eigen AP_T-sjabloon, zodat de vertaalroute ze vindt.
  NOTIFY_TEXTS: {
    dag: [
      (title, world) => AP_T`De zaak van vandaag heet “${title}”. Een paar minuten, meer vraag ik niet.`,
      (title, world) => AP_T`Nieuw dossier: “${title}”. Plaats delict: ${world}.`,
      (title, world) => AP_T`“${title}” ligt klaar. Een handvol verdachten, één waarheid. Kijk je even mee?`,
      (title, world) => AP_T`De koffie staat klaar, het dossier ook: “${title}”.`,
      (title, world) => AP_T`Ik heb een zaak voor je: “${title}”. De vraag is kort: wie was waar?`,
      (title, world) => AP_T`${world} · “${title}”. Ik ben benieuwd wat jij ziet.`
    ],
    terug: [
      title => AP_T`Het archief loopt niet weg. Vandaag ligt “${title}” klaar, als je zin hebt.`,
      title => AP_T`Een rustige dag op het bureau. “${title}” wacht geduldig op een frisse blik.`,
      title => AP_T`Geen haast. Als het uitkomt: “${title}” ligt bovenop de stapel.`,
      title => AP_T`Ik heb je dossierkast netjes bijgehouden. Bovenop vandaag: “${title}”.`,
      title => AP_T`Voor een kort moment tussendoor: “${title}”. Drie minuten en een kop thee.`
    ],
    redder: [
      (n, title) => AP_T`Je streak staat op ${n} dagen. De zaak van vandaag ligt nog open: “${title}”.`,
      (n, title) => AP_T`${n} dagen op rij. Eén zaak vanavond en het worden er ${n + 1}.`,
      (n, title) => AP_T`Nog een kort verhoor voor het slapengaan? “${title}” houdt je streak van ${n} dagen heel.`,
      (n, title) => AP_T`🔥 ${n} dagen. Het vuur brandt nog; één zaak houdt het aan.`,
      (n, title) => AP_T`Om middernacht sluit het dossier van vandaag. Tijd genoeg voor “${title}” en dag ${n + 1} van je streak.`,
      (n, title) => AP_T`Rustig avondwerk: “${title}”. Daarmee komt je streak op ${n + 1} dagen.`
    ],
    later: [
      (n, title) => AP_T`Het uur is om. “${title}” ligt nog op je bureau.`,
      (n, title) => AP_T`Zoals afgesproken: “${title}”. Daarna laat ik je met rust.`,
      (n, title) => AP_T`Een uur later, zelfde dossier: “${title}”. Je streak van ${n} dagen wacht.`,
      (n, title) => AP_T`Hier ben ik weer. Eén zaak, en je streak gaat naar ${n + 1} dagen.`,
      (n, title) => AP_T`Afspraak is afspraak: “${title}”, nog vóór middernacht.`
    ],
    afscheid: [() => AP_T('De dossiers wachten op je. Ik stuur je geen herinneringen meer.')]
  },
  notif() {
    try { const P = window.Capacitor && window.Capacitor.Plugins; return (P && P.LocalNotifications) || null; } catch (e) { return null; }
  },
  reminderEnabled() { return this.storageGet('crimson-reminder') === '1'; },
  async setReminder(on) {
    const LN = this.notif();
    if (!LN) return false;
    if (!on) {
      this.storageSet('crimson-reminder', '0');
      try { await LN.cancel({ notifications: this.NOTIFY.IDS.map(id => ({ id })) }); } catch (e) { /* niets gepland */ }
      return false;
    }
    try {
      const perm = await LN.requestPermissions();
      this.notifPerm = perm && perm.display;
      if (perm.display !== 'granted') { this.showToast('🔕', AP_T('Meldingen staan uit. Zet ze aan bij Instellingen › Crimson Ledger.')); return false; }
    } catch (e) { return false; }
    this.storageSet('crimson-reminder', '1');
    if (typeof Meting !== 'undefined') Meting.send('reminder_on');
    await this.scheduleReminder();
    this.renderReminderLabel();
    return true;
  },
  // ── Herinnering vragen (1.7) ──────────────────────────────
  // Meting 1-14 november 2026: 1% van de nieuwe spelers zette de herinnering aan; de enige ingang was een knop onder het
  // resultaat. Nu vraagt Van Dam het zelf, na de eerste goed opgeloste zaak (minstens twee sterren, niet de oefenzaak), en
  // pas bij "Ja, graag" komt de vraag van iOS. "Niet nu": nog één keer na minstens REMIND_ASK_GAP_DAYS dagen en
  // REMIND_ASK_GAP_CASES zaken meer, daarna nooit. Nooit na dezelfde zaak als de vraag om een beoordeling: deze vraag gaat
  // voor, de beoordeling (maybeAskReview) wacht dan op een latere zaak. Teller reminder_ask: a = shown/yes/no, n = de hoeveelste vraag.
  REMIND_ASK_KEY: 'crimson-remind-ask',
  REMIND_ASK_GAP_DAYS: 3,
  REMIND_ASK_GAP_CASES: 5,
  REMIND_ASK_MAX: 2,
  remindAskDue: null,
  remindAskState() {
    try { const s = JSON.parse(this.storageGet(this.REMIND_ASK_KEY) || 'null'); if (s && typeof s === 'object') return s; } catch (e) { /* kapot: opnieuw */ }
    return { n: 0 };
  },
  // Na het oplossen (Board.finish): true als Van Dam na deze zaak vraagt; het vel zelf komt na de ceremonie (showReminderAsk)
  maybeAskReminder(ctx = {}, now = Date.now()) {
    this.remindAskDue = null;
    if (ctx.tutorial || (ctx.stars || 0) < 2 || !this.notif() || this.reminderEnabled() || this.notifPerm === 'denied') return false;
    const st = this.remindAskState(), n = st.n || 0, solvedN = Board.loadStats().solved || 0;
    if (st.a === 'yes' || n >= this.REMIND_ASK_MAX) return false;
    if (n && (now - (st.t || 0) < this.REMIND_ASK_GAP_DAYS * 864e5 || solvedN - (st.s || 0) < this.REMIND_ASK_GAP_CASES)) return false;
    this.remindAskDue = { n: n + 1, t: now, s: solvedN };
    return true;
  },
  // Board.flushMedals roept dit aan als de ceremonie klaar is; alleen nog op het resultaatscherm en zonder ander venster
  // (de bewijskist gaat voor). Pas hier telt de vraag als gesteld.
  showReminderAsk() {
    const due = this.remindAskDue;
    this.remindAskDue = null;
    if (!due || this.currentScreen !== 'results' || document.querySelector('.modal-overlay.active')) return false;
    this.storageSet(this.REMIND_ASK_KEY, JSON.stringify({ n: due.n, t: due.t, s: due.s, a: 'shown' }));
    if (typeof Meting !== 'undefined') Meting.send('reminder_ask', 'shown', due.n);
    const note = document.getElementById('remind-note');
    if (note) note.textContent = AP_T`Rond ${this.clock(this.reminderTime())}. Uitzetten kan altijd in Instellingen.`;
    this.showModal('remind-modal');
    const yes = document.getElementById('btn-remind-yes');
    if (yes && yes.focus) try { yes.focus({ preventScroll: true }); } catch (e) { /* oude webview */ }
    return true;
  },
  async answerReminderAsk(yes) {
    const modal = document.getElementById('remind-modal');
    if (!modal || !modal.classList.contains('active')) return false;
    this.hideModal('remind-modal');
    const st = this.remindAskState();
    this.storageSet(this.REMIND_ASK_KEY, JSON.stringify({ ...st, a: yes ? 'yes' : 'no' }));
    if (typeof Meting !== 'undefined') Meting.send('reminder_ask', yes ? 'yes' : 'no', st.n || 1);
    const rb = document.getElementById('btn-remind');
    if (!yes) { if (rb) rb.hidden = true; return false; }   // "Niet nu": op dit scherm ook de knop niet meer
    const on = await this.setReminder(true);   // nu pas de vraag van iOS
    if (on) {
      if (rb) rb.hidden = true;
      this.showToast('🔔', AP_T`Ingesteld: elke dag om ${this.clock(this.reminderTime())} een herinnering.`);
    }
    return on;
  },
  // het uur van de gewone herinnering: een uur ná je gebruikelijke speeluur (tussen 9 en 21 uur), anders 18:30
  reminderTime() {
    const usual = Progress.usualHour();
    return usual === null ? { h: 18, m: 30 } : { h: Math.min(21, Math.max(9, usual + 1)), m: 0 };
  },
  // een tijdstip zoals de taal het schrijft ("19:00", "7:00 PM", "오후 7:00" …)
  clock(t) {
    const d = t instanceof Date ? t : new Date(2026, 0, 1, t.h, t.m);
    try { return d.toLocaleTimeString(typeof I18n !== 'undefined' ? I18n.locale() : 'nl-NL', { hour: 'numeric', minute: '2-digit' }); }
    catch (e) { return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
  },
  renderReminderLabel() {
    const el = document.getElementById('reminder-label');
    if (el) el.textContent = AP_T`🔔 Dagelijkse herinnering (${this.clock(this.reminderTime())})`;
  },
  // Het plan vanaf `now`: een lijst meldingen voor LocalNotifications.schedule (leeg als herinneringen uit staan).
  // Zonder bijwerkingen, zodat de test elk tijdstip kan nabootsen.
  reminderPlan(now = new Date()) {
    if (!this.reminderEnabled()) return [];
    const N = this.NOTIFY, X = this.NOTIFY_TEXTS;
    const on = (d, h, m) => { const x = new Date(now); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x; };
    const soon = now.getTime() + 60000;   // iOS bezorgt een melding in het verleden meteen: nooit plannen
    const doneToday = this.storageGet('crimson-board-daily-done') === now.toDateString();
    // de streak is op dag d (vanaf vandaag) nog te houden als je die dag speelt: de laatste dag was de dag ervoor,
    // of twee dagen ervoor met een vrije dag op voorraad (die vult het gat, zie updateStreak)
    const streak = (this.streak && this.streak.count) || 0, freezes = Progress.freezes();
    let lastOff = null;
    for (let k = 0; k >= -2 && this.streak && this.streak.lastDate; k--) if (on(k, 12, 0).toDateString() === this.streak.lastDate) { lastOff = k; break; }
    const savable = d => streak >= 2 && lastOff !== null && (d - lastOff === 1 || (d - lastOff === 2 && freezes > 0));
    const pick = (list, n) => list[((n % list.length) + list.length) % list.length];
    const caseOn = at => { const n = this.getDayNumber(at), th = Themes.forDay(n); return { n, title: Progress.dailyTitle(n), world: `${th.icon} ${th.title}` }; };
    const name = AP_T('Inspecteur Van Dam');
    const plan = [];
    const add = (id, kind, at, body) => {
      if (at.getTime() < soon) return;
      const n = { id, title: name, body, schedule: { at, allowWhileIdle: true }, threadIdentifier: N.THREAD, summaryArgument: name,
        actionTypeId: kind === 'redder' ? 'crimson-redder' : kind === 'later' ? 'crimson-later' : 'crimson-dossier',
        extra: { kind, day: Progress.dayKey(at), open: kind === 'afscheid' ? 'home' : 'daily' } };
      if (kind === 'redder' || kind === 'later' || kind === 'afscheid') n.attachments = [{ id: 'vandam', url: N.IMAGE }];
      plan.push(n);
    };
    const [rh, rm] = N.RESCUE_AT, t = this.reminderTime();
    const rescueDays = [0, 1, 2].filter(d => savable(d) && !(d === 0 && doneToday));
    for (const d of rescueDays) { const at = on(d, rh, rm), c = caseOn(at); add(N.RESCUE_IDS + d, 'redder', at, pick(X.redder, c.n)(streak, c.title)); }
    for (const d of N.REMIND_DAYS) {
      if (d === 0 && doneToday) continue;
      if (rescueDays.includes(d) && (rh * 60 + rm) - (t.h * 60 + t.m) < N.QUIET_BEFORE_RESCUE) continue;
      const at = on(d, t.h, t.m), c = caseOn(at);
      add(N.DAY_IDS + d, d === 3 ? 'terug' : 'dag', at, d === 3 ? pick(X.terug, c.n)(c.title) : pick(X.dag, c.n)(c.title, c.world));
    }
    // "Over een uur": alleen vandaag, alleen zolang de dagzaak open staat
    let later = null;
    try { later = JSON.parse(this.storageGet('crimson-notif-later') || 'null'); } catch (e) { later = null; }
    if (later && later.day === Progress.dayKey(now) && !doneToday && savable(0)) {
      const at = new Date(later.at), c = caseOn(at);
      add(N.LATER_ID, 'later', at, pick(X.later, c.n)(streak, c.title));
    }
    add(N.DAY_IDS + N.FAREWELL_DAY, 'afscheid', on(N.FAREWELL_DAY, t.h, t.m), X.afscheid[0]());
    return plan.sort((a, b) => a.schedule.at - b.schedule.at);
  },
  // Plant alles opnieuw. Aanroepen lopen achter elkaar (annuleren en plannen mogen niet door elkaar heen).
  scheduleReminder(now) {
    this.notifyQueue = (this.notifyQueue || Promise.resolve()).then(() => this.replanNotifications(now || new Date())).catch(() => {});
    return this.notifyQueue;
  },
  async replanNotifications(now) {
    const LN = this.notif();
    if (!LN || !this.reminderEnabled()) return;
    const N = this.NOTIFY, plan = this.reminderPlan(now);
    try { await LN.cancel({ notifications: N.IDS.map(id => ({ id })) }); } catch (e) { /* niets gepland */ }
    // dagzaak opgelost: een redder die al in het meldingencentrum staat, klopt niet meer
    if (this.storageGet('crimson-board-daily-done') === now.toDateString() && LN.removeDeliveredNotifications) {
      try { await LN.removeDeliveredNotifications({ notifications: [11, 12, 13, 14].map(id => ({ id })) }); } catch (e) { /* niets bezorgd */ }
    }
    // Eerst de gewone, dan die met een afbeelding: lukt de bijlage niet (bestand ontbreekt), dan zonder afbeelding.
    const plain = plan.filter(n => !n.attachments), rich = plan.filter(n => n.attachments);
    try { if (plain.length) await LN.schedule({ notifications: plain }); } catch (e) { /* geen meldingen beschikbaar */ }
    if (!rich.length) return;
    try { await LN.schedule({ notifications: rich }); }
    catch (e) {
      try { await LN.schedule({ notifications: rich.map(n => { const { attachments, ...rest } = n; return rest; }) }); } catch (e2) { /* geen meldingen beschikbaar */ }
    }
  },
  // Knoppen en het tikken op een melding. Beide knoppen openen de app: een knop die de app niet opent, komt bij een
  // gesloten app (UIScene, Capacitor start de webview dan niet) nooit in JavaScript aan, en dan zou "Over een uur"
  // stilletjes niets doen.
  bindNotifications() {
    const LN = this.notif();
    if (!LN) return;
    const hidden = AP_T('Een bericht van Inspecteur Van Dam');
    const play = { id: 'play', title: AP_T('Speel nu'), foreground: true };
    try {
      const r = LN.registerActionTypes({ types: [
        { id: 'crimson-redder', actions: [play, { id: 'later', title: AP_T('Over een uur'), foreground: true }], iosHiddenPreviewsBodyPlaceholder: hidden },
        { id: 'crimson-later', actions: [play], iosHiddenPreviewsBodyPlaceholder: hidden },
        { id: 'crimson-dossier', actions: [], iosHiddenPreviewsBodyPlaceholder: hidden }
      ] });
      if (r && r.catch) r.catch(() => {});
      const l = LN.addListener('localNotificationActionPerformed', a => this.onNotificationAction(a));
      if (l && l.catch) l.catch(() => {});
      // 1.7: zei iemand al nee tegen iOS, dan vraagt Van Dam het niet (iOS toont zijn vraag maar één keer)
      const p = LN.checkPermissions && LN.checkPermissions();
      if (p && p.then) p.then(r => { this.notifPerm = r && r.display; }, () => {});
    } catch (e) { /* geen meldingen */ }
    // terug uit de achtergrond telt als opening: het plan (en de grens van 7 dagen) schuift mee
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.scheduleReminder(); });
  },
  onNotificationAction(a, now = new Date()) {
    const x = (a && a.notification && a.notification.extra) || {};
    if (!x.kind) return;   // niet van ons
    if (typeof Meting !== 'undefined') Meting.send('notif', `${x.kind}.${a.actionId}`);
    if (a.actionId === 'dismiss' || x.day !== Progress.dayKey(now)) return;   // een melding van een andere dag: alleen de app openen
    if (a.actionId === 'later') { this.snoozeRescue(now); return; }
    if (x.open === 'daily') this.openDailyFromNotification(now);
  },
  // "Over een uur": de redder komt nog één keer, een uur later. Zelfde dag, en per avond maar één keer.
  snoozeRescue(now = new Date()) {
    if (this.storageGet('crimson-board-daily-done') === now.toDateString()) return;
    const today = Progress.dayKey(now), at = new Date(now.getTime() + this.NOTIFY.LATER_MIN * 60000);
    if (Progress.dayKey(at) !== today) { this.showToast('🌙', AP_T('Over een uur is het al morgen. De zaak van vandaag staat nog klaar.')); return; }
    let prev = null;
    try { prev = JSON.parse(this.storageGet('crimson-notif-later') || 'null'); } catch (e) { prev = null; }
    const when = prev && prev.day === today ? new Date(prev.at) : at;
    this.storageSet('crimson-notif-later', JSON.stringify({ day: today, at: when.getTime() }));
    this.scheduleReminder(now);
    this.showToast('🔔', AP_T`Goed. Om ${this.clock(when)} meld ik me nog één keer.`);
  },
  // "Speel nu" of tikken: meteen de dagzaak, behalve midden in een andere zaak of vóór de oefenzaak
  openDailyFromNotification(now = new Date()) {
    if (!this.storageGet('crimson-board-tutorial-done') || this.currentScreen === 'board') return;
    if (this.storageGet('crimson-board-daily-done') === now.toDateString()) return;
    const btn = document.getElementById('btn-board-daily');
    if (btn) btn.click();
  },
  // De widget "Zaak van vandaag" (iOS, ios/App/CrimsonLiveActivity/DailyCaseWidget.swift) opent crimsonledger://daily;
  // DailyWidgetPlugin.swift meldt dat als 'open', ook bij een koude start. Dan dezelfde regels als een tik op de melding.
  // Meting telt het als notif "widget.daily": de teller kent geen eigen gebeurtenis voor de widget.
  bindWidget() {
    try {
      const C = window.Capacitor, W = C && C.Plugins && C.Plugins.DailyWidget;
      if (!W || typeof W.addListener !== 'function') return;
      const l = W.addListener('open', x => {
        if (!x || x.route !== 'daily') return;
        if (typeof Meting !== 'undefined') Meting.send('notif', 'widget.daily');
        this.openDailyFromNotification();
      });
      if (l && l.catch) l.catch(() => {});
    } catch (e) { /* geen widget */ }
  },

  // ══════════════════════════════════════════════════════════
  //  GELUID + PWA
  // ══════════════════════════════════════════════════════════
  bindSound() {
    const btn = document.getElementById('btn-sound');
    if (!btn) return;
    Sound.init(this.storageGet('crimson-sound'));
    const label = () => { btn.textContent = Sound.enabled ? AP_T('🔊 Geluid aan') : AP_T('🔇 Geluid uit'); };
    label();
    btn.addEventListener('click', () => { Sound.toggle(); this.storageSet('crimson-sound', Sound.enabled ? '1' : '0'); label(); Sound.play('ui'); });
  },

  bindSettings() {
    const btn = document.getElementById('btn-settings');
    if (!btn) return;
    btn.addEventListener('click', () => { this.resetArmed = false; document.getElementById('btn-reset-progress').textContent = AP_T('Wissen'); this.showModal('settings-modal'); });
    document.getElementById('btn-close-settings').addEventListener('click', () => this.hideModal('settings-modal'));
    // "Wat kan beter?" (1.3.1): een bericht in eigen woorden, anoniem naar onze tellerserver (Meting.feedback)
    const fbText = document.getElementById('feedback-text'), fbSend = document.getElementById('btn-feedback-send');
    const fbReady = () => { fbSend.disabled = fbText.value.trim().length < 3; };
    fbText.addEventListener('input', fbReady);
    document.getElementById('btn-feedback').addEventListener('click', () => {
      this.hideModal('settings-modal'); fbReady(); this.showModal('feedback-modal');
    });
    document.getElementById('btn-feedback-close').addEventListener('click', () => this.hideModal('feedback-modal'));
    fbSend.addEventListener('click', () => {
      fbSend.disabled = true;
      (typeof Meting !== 'undefined' ? Meting.feedback(fbText.value.trim()) : Promise.resolve(false)).then(ok => {
        if (ok) { fbText.value = ''; this.hideModal('feedback-modal'); this.showToast('💌', AP_T('Bedankt! Je bericht is verstuurd.')); }
        else { this.showToast('⚠️', AP_T('Versturen lukt nu niet. Probeer het later opnieuw.')); fbReady(); }
      });
    });
    // twee tikken: eerst bevestigen, dan wissen (geen confirm(): werkt niet in elke WebView)
    document.getElementById('btn-reset-progress').addEventListener('click', e => {
      if (!this.resetArmed) { this.resetArmed = true; e.target.textContent = AP_T('Zeker? Tik nogmaals'); return; }
      this.resetProgress();
      e.target.textContent = AP_T('Gewist');
      this.resetArmed = false;
    });
    // dagelijkse herinnering: alleen tonen als de app lokale meldingen heeft (iOS)
    // rustige stand (1.3): de klok tijdens een zaak kan uit; de tijdbonus telt gewoon door
    const chkT = document.getElementById('chk-timer');
    if (chkT) { chkT.checked = this.storageGet('crimson-timer-off') !== '1';
      chkT.addEventListener('change', () => { this.storageSet('crimson-timer-off', chkT.checked ? '0' : '1'); this.applyTimerPref(); }); }
    // Live Activity tijdens een zaak (1.6): standaard aan, alleen in de iOS-app vanaf iOS 16.2
    const liveRow = document.getElementById('settings-live'), chkL = document.getElementById('chk-live'), LA = this.liveActivity();
    if (liveRow && chkL && LA) {
      LA.isAvailable().then(r => { liveRow.hidden = !(r && r.available); }).catch(() => {});
      chkL.checked = this.liveActivityOn();
      chkL.addEventListener('change', () => { this.storageSet('crimson-live-activity', chkL.checked ? '1' : '0'); this.liveCase(chkL.checked ? 'clock' : 'leave'); });
    }
    // 1.7.3: een vaste weg naar het reviewscherm in de App Store (iOS-app), ook als Apples venster niet meer komt
    // (hooguit drie keer per jaar, zie maybeAskReview). Teller cta 'rate'.
    const rate = document.getElementById('settings-rate'), C = window.Capacitor;
    if (rate && C && C.isNativePlatform && C.isNativePlatform() && C.getPlatform && C.getPlatform() === 'ios') {
      rate.hidden = false;
      rate.querySelector('a').addEventListener('click', () => { if (typeof Meting !== 'undefined') Meting.send('cta', 'rate'); });
    }
    const chkM = document.getElementById('chk-meting');
    if (chkM && typeof Meting !== 'undefined') { chkM.checked = Meting.on(); chkM.addEventListener('change', () => Meting.setOn(chkM.checked)); }
    const row = document.getElementById('settings-reminder'), chk = document.getElementById('chk-reminder');
    if (row && chk) {
      row.hidden = !this.notif();
      chk.checked = this.reminderEnabled();
      this.renderReminderLabel();
      btn.addEventListener('click', () => this.renderReminderLabel());   // het uur volgt je speeltijd: bij openen bijwerken
      chk.addEventListener('change', async () => { chk.checked = await this.setReminder(chk.checked); });
    }
    const rb = document.getElementById('btn-remind');
    if (rb) rb.addEventListener('click', async () => {
      if (await this.setReminder(true)) { rb.hidden = true; this.showToast('🔔', AP_T`Ingesteld: elke dag om ${this.clock(this.reminderTime())} een herinnering.`); }
    });
    // 1.7: het vel van Van Dam na de eerste goede zaak; naast het vel tikken telt als "Niet nu"
    const rm = document.getElementById('remind-modal');
    if (rm) {
      document.getElementById('btn-remind-yes').addEventListener('click', () => this.answerReminderAsk(true));
      document.getElementById('btn-remind-no').addEventListener('click', () => this.answerReminderAsk(false));
      rm.addEventListener('click', e => { if (e.target === rm) this.answerReminderAsk(false); });
    }
  },

  resetProgress() {
    try {
      Object.keys(localStorage).filter(k => k.startsWith('crimson-')).forEach(k => this.storageRemove(k));
    } catch (e) { /* privémodus */ }
    const P = this.prefs();
    if (P) P.keys().then(({ keys }) => (keys || []).filter(k => k.startsWith('crimson-')).forEach(k => P.remove({ key: k }).catch(() => {}))).catch(() => {});
    this.streak = { count: 0, lastDate: null };
    this.selectedTheme = 'landhuis';
    this.updateStreakDisplay();
    this.updateBoardStats();
    this.renderHome();
    this.showToast('🧹', AP_T('Alle voortgang is gewist.'));
  },

  registerServiceWorker() {
    try {
      if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) return;
      const secure = location.protocol === 'https:' || location.hostname === 'localhost';
      if (secure && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    } catch (e) { /* niet beschikbaar */ }
  },

  themeUnlocked(t) {
    if (typeof Store !== 'undefined' && Store.isPaidWorld(t.id)) return Store.ownsWorld(t.id);
    return (t.unlock || 0) <= (Board.loadStats().solved || 0);
  },
  isPaidLocked(t) { return typeof Store !== 'undefined' && Store.isPaidWorld(t.id) && !Store.ownsWorld(t.id); },
  // proeven: deel I van elke betaalde wereld is voor iedereen open; daarna de Pass of de wereld los
  isSample(themeId, part) { return part === 1 && this.isPaidLocked(Themes.get(themeId)); },

  renderThemePicker() {
    const wrap = document.getElementById('theme-picker');
    if (!wrap) return;
    const solved = Board.loadStats().solved || 0;
    if (!this.themeUnlocked(Themes.get(this.selectedTheme))) this.selectedTheme = Themes.list().find(t => this.themeUnlocked(t)).id;
    wrap.innerHTML = Themes.list().map(t => {
      const locked = !this.themeUnlocked(t);
      const need = (t.unlock || 0) - solved;
      return `
      <button type="button" class="theme-card${t.id === this.selectedTheme ? ' active' : ''}${locked ? ' locked' : ''}" data-theme="${t.id}" title="${t.tagline}">
        <span class="theme-swatches">${t.rooms.slice(0, 4).map(r => `<i style="background:${r.color}"></i>`).join('')}</span>
        <span class="theme-icon">${locked ? '🔒' : t.icon}</span>
        <span class="theme-title">${t.title}</span>
        ${locked ? (this.isPaidLocked(t) ? '<span class="theme-lock buy">Crimson Pass</span>' : `<span class="theme-lock">${AP_T`nog ${need} {0|one:zaak|other:zaken}`}</span>`) : ''}
      </button>`; }).join('');
    wrap.querySelectorAll('.theme-card').forEach(b => b.addEventListener('click', () => {
      const t = Themes.get(b.dataset.theme);
      if (this.isPaidLocked(t)) return this.openStore('world:' + t.id);
      if (!this.themeUnlocked(t)) {
        const need = (t.unlock || 0) - (Board.loadStats().solved || 0);
        return this.showToast('🔒', AP_T`Los nog ${need} {0|one:zaak|other:zaken} op om ${t.title} te openen. De dagelijkse zaak telt mee.`);
      }
      this.selectedTheme = t.id;
      this.storageSet('crimson-theme', this.selectedTheme);
      this.renderThemePicker();
    }));
    this.renderDifficultyPreviews();
  },

  // ── Moeilijkheidskiezer: mini-plattegrond in het gekozen thema ──
  // Vaste seeds per niveau, zodat het voorbeeld rustig blijft; de echte
  // zaak gebruikt een andere seed, dus het voorbeeld verklapt niets.
  PREVIEW_SEEDS: { makkelijk: 1301, gemiddeld: 2402, moeilijk: 3503, meester: 4604 },
  previewCache: {},
  renderDifficultyPreviews() {
    if (typeof FloorPlan === 'undefined' || typeof Themes === 'undefined') return;
    const theme = Themes.get(this.selectedTheme);
    if (!theme) return;
    Object.keys(this.PREVIEW_SEEDS).forEach(d => {
      const prev = document.querySelector(`.difficulty-preview[data-preview="${d}"]`);
      const meta = document.querySelector(`.difficulty-meta[data-meta="${d}"]`);
      if (!prev || !meta) return;
      const cacheKey = `${theme.id}:${d}`;
      let puzzle = this.previewCache[cacheKey];
      if (!puzzle) {
        const base = this.PREVIEW_SEEDS[d];
        for (let i = 0; i < 8 && !puzzle; i++) puzzle = FloorPlan.generate(base + i * 7919, d, theme);
        if (puzzle) this.previewCache[cacheKey] = puzzle;
      }
      const cfg = FloorPlan.DIFF[d] || FloorPlan.DIFF.gemiddeld;
      prev.innerHTML = puzzle ? this.previewSvg(puzzle) : '';
      const dots = theme.suspects.slice(0, cfg.suspects).map(su => `<i style="background:${su.color}"></i>`).join('');
      meta.innerHTML = `${dots}<span>${cfg.cols}×${cfg.rows}</span>`;
      meta.title = AP_T`${cfg.suspects} verdachten · ${cfg.cols} bij ${cfg.rows} vakjes`;
    });
  },
  previewSvg(p) {
    const C = 10, W = p.cols * C, H = p.rows * C;
    const roomAt = (x, y) => FloorPlan.roomOf(p.rooms, x, y);
    let cells = '', walls = '';
    for (let y = 0; y < p.rows; y++) for (let x = 0; x < p.cols; x++) {
      const room = roomAt(x, y);
      cells += `<rect x="${x * C}" y="${y * C}" width="${C}" height="${C}" fill="${room.color}"/>`;
      cells += `<rect x="${x * C}" y="${y * C}" width="${C}" height="${C}" fill="${(x + y) % 2 === 0 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.3)'}"/>`;
      const r = roomAt(x + 1, y), b = roomAt(x, y + 1);
      if (r && r.id !== room.id) walls += `M${(x + 1) * C} ${y * C}v${C}`;
      if (b && b.id !== room.id) walls += `M${x * C} ${(y + 1) * C}h${C}`;
    }
    let people = '';
    p.suspects.forEach((su, i) => {
      const c = p.solution[i];
      people += `<circle cx="${c.x * C + C / 2}" cy="${c.y * C + C / 2}" r="${C * 0.33}" fill="${su.color}" stroke="#1A1108" stroke-width="0.9"/>`;
    });
    const v = p.victim;
    people += `<path d="M${v.x * C + 3} ${v.y * C + 3}l4 4m0-4l-4 4" stroke="#B3261E" stroke-width="1.4" stroke-linecap="round" fill="none"/>`;
    return `<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${cells}<path d="${walls}" stroke="#1A1108" stroke-width="1.1" fill="none"/>` +
           `<rect x="0.7" y="0.7" width="${W - 1.4}" height="${H - 1.4}" fill="none" stroke="#1A1108" stroke-width="1.4"/>${people}</svg>`;
  },

  // ── Rang: zichtbare voortgang in het menu en op het resultaatscherm ──
  RANKS: [[0, 'Rekruut'], [3, 'Speurder'], [8, 'Rechercheur'], [15, 'Inspecteur'], [25, 'Hoofdinspecteur'], [40, 'Meesterdetective']],
  rankFor(solved) {
    let idx = 0;
    this.RANKS.forEach(([at], i) => { if (solved >= at) idx = i; });
    const [at, title] = this.RANKS[idx];
    const nx = this.RANKS[idx + 1];
    const next = nx ? { at: nx[0], title: nx[1] } : null;
    return { title, level: idx, next, progress: next ? (solved - at) / (next.at - at) : 1 };
  },

  updateBoardStats() {
    this.renderThemePicker();
    this.renderHome();
    const el = document.getElementById('board-stats');
    const dateEl = document.getElementById('board-daily-date');
    if (!el) return;
    const st = Board.loadStats();
    const rankEl = document.getElementById('menu-rank');
    if (rankEl) {
      const solved = st.solved || 0, r = this.rankFor(solved);
      const left = r.next ? r.next.at - solved : 0;
      rankEl.innerHTML = `<span class="rank-title">🎖 ${r.title}</span>` + (r.next
        ? `<span class="rank-bar"><i style="width:${Math.round(r.progress * 100)}%"></i></span><span class="rank-next">${AP_T`nog ${left} {0|one:zaak|other:zaken} tot ${r.next.title}`}</span>`
        : `<span class="rank-next">${AP_T('hoogste rang bereikt')}</span>`);
    }
    const done = this.storageGet('crimson-board-daily-done') === new Date().toDateString();
    if (dateEl) dateEl.textContent = done ? AP_T('Vandaag opgelost ✓') : AP_T`Vandaag: ${Themes.forDay(this.getDayNumber()).title}`;
    if (!st.solved) { el.textContent = AP_T('Nog geen zaak opgelost. Vandaag de eerste?'); return; }
    const best = Object.entries(st.best || {}).map(([d, sec]) => `${(DIFFICULTY[d] || {}).label || d} ${Board.formatTime(sec)}`).join(' · ');
    el.textContent = AP_T`${st.solved} {0|one:zaak|other:zaken} opgelost` + (st.clean ? AP_T` · ${st.clean} zonder hint` : '') + (best ? AP_T` · beste: ${best}` : '');
  },

  // ══════════════════════════════════════════════════════════
  //  NAVIGATIE
  // ══════════════════════════════════════════════════════════
  navigateTo(screenId) {
    const current = document.querySelector('.screen.active');
    const next = document.getElementById(`screen-${screenId}`);
    if (!next || current === next) return;

    current.classList.add('fade-out');
    setTimeout(() => {
      current.classList.remove('active', 'fade-out');
      next.classList.add('active');
      this.currentScreen = screenId;
      // het bord kan pas passend gemaakt worden als het scherm in beeld is
      if (screenId === 'board' && typeof Board !== 'undefined') Board.fitBoard();
      if (screenId === 'menu') this.streakIgnite();
    }, 250);
  },

  bindNavigation() {
    // Splash → Menu
    document.getElementById('btn-splash-start').addEventListener('click', () => {
      if (this.storageGet('crimson-board-tutorial-done')) {
        this.navigateTo('menu');
      } else {
        Board.startTutorial();   // eerste keer: meteen spelen, niet lezen
        this.navigateTo('board');
      }
    });

    // Oefenzaak opnieuw (bord) en klassieke raster-oefenzaak
    document.getElementById('btn-tutorial').addEventListener('click', () => {
      Board.startTutorial();
      this.navigateTo('board');
    });
    document.getElementById('btn-grid-tutorial').addEventListener('click', () => {
      this.startTutorial();
    });
    document.getElementById('btn-tutorial-skip').addEventListener('click', () => {
      this.endTutorial();
      this.stopTimer();
      this.navigateTo('menu');
    });

    // Menu → Dagelijkse zaak
    document.getElementById('btn-daily').addEventListener('click', () => {
      this.isTutorial = false;
      this.isDaily = true;
      this.setupCase('gemiddeld', this.getDailySeed());
      this.navigateTo('intro');
    });

    // Menu → Vrij spel
    document.getElementById('btn-freeplay').addEventListener('click', () => {
      this.isTutorial = false;
      this.isDaily = false;
      this.setupCase(this.selectedDifficulty);
      this.navigateTo('intro');
    });

    // Intro → Game
    document.getElementById('btn-start-case').addEventListener('click', () => {
      this.startGame();
      this.navigateTo('game');
    });

    // Terug-knoppen
    document.getElementById('btn-back-menu').addEventListener('click', () => {
      this.navigateTo('menu');
    });
    document.getElementById('btn-back-menu2').addEventListener('click', () => {
      this.stopTimer();
      if (this.isTutorial) this.endTutorial();
      this.navigateTo('menu');
    });

    // Hoe werkt het
    document.getElementById('btn-how').addEventListener('click', () => {
      this.showModal('how-modal');
    });
    document.getElementById('btn-close-how').addEventListener('click', () => {
      this.hideModal('how-modal');
    });

    // Hint modal
    document.getElementById('btn-close-hint').addEventListener('click', () => {
      this.hideModal('hint-modal');
    });

    // Terug: na de oefenzaak op het bord meteen de kaart in, anders het menu
    document.getElementById('btn-play-again').addEventListener('click', () => {
      if (this.isTutorial) this.endTutorial();
      if (document.getElementById('btn-play-again').dataset.to === 'map') this.openMap('landhuis');
      else this.navigateTo('menu');
    });

    // Deel resultaat
    document.getElementById('btn-share').addEventListener('click', () => {
      this.shareResult();
    });
    // 1.7: na de dagzaak een vriend uitdagen (zelfde deelvenster, telt als share en share_done met a = challenge)
    const ch = document.getElementById('btn-challenge');
    if (ch) ch.addEventListener('click', () => this.shareAny(Board.challengeText(), 'challenge'));
  },

  // ══════════════════════════════════════════════════════════
  //  MOEILIJKHEID
  // ══════════════════════════════════════════════════════════
  bindDifficultySelector() {
    const buttons = document.querySelectorAll('.difficulty-btn');
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        buttons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.selectedDifficulty = btn.dataset.difficulty;
      });
    });
  },

  // ══════════════════════════════════════════════════════════
  //  ZAAK OPZETTEN
  // ══════════════════════════════════════════════════════════
  setupCase(difficultyId, seed) {
    this.caseConfig = buildCase(difficultyId);
    const gen = new PuzzleGenerator(
      this.caseConfig.numCategories,
      this.caseConfig.numItems,
      difficultyId
    );
    const result = gen.generate(seed);
    this.solution = result.solution;
    this.clues = result.clues;

    // Genereer aanwijzingstekst
    this.clues.forEach(clue => {
      clue.text = ClueFormatter.format(clue, this.caseConfig.categories);
    });

    // Vul intro-scherm
    this.populateIntro();
  },

  populateIntro() {
    const theme = this.caseConfig.theme;
    document.getElementById('intro-label').textContent =
      `Zaak — ${theme.title} · ${this.caseConfig.difficulty.label}`;
    document.getElementById('intro-title').textContent = theme.title;

    const textEl = document.getElementById('intro-text');
    textEl.innerHTML = '';
    theme.intro.long.forEach(text => {
      const p = document.createElement('p');
      p.textContent = text;
      textEl.appendChild(p);
    });

    // Verdachtenchips
    const suspectsEl = document.getElementById('intro-suspects');
    suspectsEl.innerHTML = '';
    const suspectCat = this.caseConfig.categories.find(c => c.type === 'suspect');
    if (suspectCat) {
      suspectCat.items.forEach(item => {
        const chip = document.createElement('span');
        chip.className = 'intro-suspect-chip';
        chip.innerHTML = `<span class="intro-suspect-dot" style="background:${item.color}"></span>${item.label}`;
        suspectsEl.appendChild(chip);
      });
    }
  },

  // ══════════════════════════════════════════════════════════
  //  SPEL STARTEN
  // ══════════════════════════════════════════════════════════
  startGame() {
    this.playerGrid = new LogicGrid(
      this.caseConfig.numCategories,
      this.caseConfig.numItems
    );
    this.hintsUsed = 0;
    this.attempts = 0;
    this.solved = false;

    // Update topbar
    const theme = this.caseConfig.theme;
    document.getElementById('game-title').textContent =
      this.isTutorial && theme.subtitle ? theme.subtitle : theme.title;
    document.getElementById('game-diff-tag').textContent = this.caseConfig.difficulty.label;
    this.updateHintButton();

    // Reset timer
    this.timer.seconds = 0;
    this.updateTimerDisplay();
    this.startTimer();

    // Render
    this.renderGrid();
    this.renderClues();
    this.updateCheckButton();

    document.body.classList.toggle('tutorial-mode', this.isTutorial);
    document.getElementById('tutorial-coach').hidden = !this.isTutorial;

    // Eerste keer: korte uitleg tonen (niet tijdens de oefenzaak)
    if (!this.isTutorial && !this.storageGet('crimson-seen-how')) {
      this.storageSet('crimson-seen-how', '1');
      this.showModal('how-modal');
    }
  },

  // ══════════════════════════════════════════════════════════
  //  OEFENZAAK — begeleide tutorial
  // ══════════════════════════════════════════════════════════
  startTutorial() {
    this.isTutorial = true;
    this.isDaily = false;
    this.tutorialStep = 0;
    this.caseConfig = buildCase('tutorial');
    this.solution = TUTORIAL_CASE.solution;
    this.clues = TUTORIAL_CASE.clues.map(clue => ({
      ...clue,
      text: ClueFormatter.format(clue, this.caseConfig.categories)
    }));
    this.storageSet('crimson-seen-how', '1'); // de oefenzaak vervangt de uitleg
    this.startGame();
    this.showTutorialStep();
    this.navigateTo('game');
  },

  endTutorial() {
    this.isTutorial = false;
    this.storageSet('crimson-tutorial-done', '1');
    document.body.classList.remove('tutorial-mode');
    document.getElementById('tutorial-coach').hidden = true;
  },

  showTutorialStep() {
    const steps = TUTORIAL_CASE.steps;
    const step = steps[this.tutorialStep];
    if (!step) return;

    document.getElementById('tutorial-coach-step').textContent =
      `Stap ${this.tutorialStep + 1} van ${steps.length}`;
    document.getElementById('tutorial-coach-text').textContent = step.text;

    // Markeer de cel en de aanwijzing van deze stap
    document.querySelectorAll('.grid-cell.hint-highlight').forEach(c => c.classList.remove('hint-highlight'));
    document.querySelectorAll('.clue-item').forEach(c => c.classList.remove('clue-active'));
    if (step.cell) {
      const { catI, catJ, itemI, itemJ } = step.cell;
      const cell = this.findCell(catI, catJ, itemI, itemJ);
      if (cell) cell.classList.add('hint-highlight');
    }
    if (step.clue !== undefined) {
      const clueEl = document.querySelectorAll('.clue-item')[step.clue];
      if (clueEl) clueEl.classList.add('clue-active');
    }
    this.updateCheckButton();
  },

  /** Verwerk een tik tijdens de oefenzaak. Geeft true terug als de tik is toegestaan. */
  tutorialAllowsClick(ri, ci, ii, ij) {
    const step = TUTORIAL_CASE.steps[this.tutorialStep];
    if (!step || !step.cell) return false;
    const c = step.cell;
    const same = (c.catI === ri && c.catJ === ci && c.itemI === ii && c.itemJ === ij)
              || (c.catI === ci && c.catJ === ri && c.itemI === ij && c.itemJ === ii);
    if (!same) this.showToast('👆', 'Tik op de gemarkeerde cel.');
    return same;
  },

  tutorialAfterClick(newState) {
    const step = TUTORIAL_CASE.steps[this.tutorialStep];
    const wanted = step.mark === 'v' ? CELL_CONFIRMED : CELL_ELIMINATED;
    if (newState === wanted) {
      this.tutorialStep++;
      this.showTutorialStep();
    }
  },

  // ══════════════════════════════════════════════════════════
  //  DEDUCTIERASTER RENDEREN
  // ══════════════════════════════════════════════════════════
  // Inhoud van een cel: bij ✓ verschijnt het portret van het rij-item
  // (de persoon stapt het vakje in), bij ✗ alleen het kruis.
  // Let op: de tekstinhoud blijft exact '✓' / '✗' / '' voor de tests.
  cellInner(state, rowCat, i) {
    if (state === CELL_CONFIRMED) {
      const cat = this.caseConfig.categories[rowCat];
      return `<span class="cell-portrait">${Avatars.tile(cat.type, cat.items[i], i)}</span>` +
             `<span class="cell-mark cell-mark-v">✓</span>`;
    }
    if (state === CELL_ELIMINATED) {
      return `<span class="cell-mark cell-mark-x">✗</span>`;
    }
    return '';
  },

  // Kruisdraad: markeer rij + kolom en de bijbehorende portretkoppen
  setCrosshair(cell) {
    this.clearCrosshair();
    if (!cell) return;
    const { ri, ci, ii, ij } = cell.dataset;
    document.querySelectorAll(`.grid-cell[data-ri="${ri}"][data-ii="${ii}"]`)
      .forEach(c => c.classList.add('cross-row'));
    document.querySelectorAll(`.grid-cell[data-ci="${ci}"][data-ij="${ij}"]`)
      .forEach(c => c.classList.add('cross-col'));
    document.querySelectorAll(`.row-label[data-hcat="${ri}"][data-hitem="${ii}"], .item-header[data-hcat="${ci}"][data-hitem="${ij}"]`)
      .forEach(h => h.classList.add('hdr-active'));
    cell.classList.add('cross-focus');
  },

  clearCrosshair() {
    document.querySelectorAll('.cross-row, .cross-col, .cross-focus')
      .forEach(c => c.classList.remove('cross-row', 'cross-col', 'cross-focus'));
    document.querySelectorAll('.hdr-active').forEach(h => h.classList.remove('hdr-active'));
  },

  renderGrid() {
    const cats = this.caseConfig.categories;
    const N = this.caseConfig.numItems;
    const numCats = this.caseConfig.numCategories;

    // Voor 3 categorieën (0, 1, 2):
    // Kolommen: cat1-items, separator, cat2-items (als numCats > 2)
    // Rijen: cat0-items, separator, cat2-items in rijen met cat1-kolommen

    const colCats = []; // Categorieën langs de bovenkant
    for (let c = 1; c < numCats; c++) colCats.push(c);

    const rowSections = [{ cat: 0, label: cats[0].name }];
    if (numCats > 2) {
      // Onderste secties: cat2 × cat1
      for (let c = numCats - 1; c >= 2; c--) {
        rowSections.push({ cat: c, label: cats[c].name });
      }
    }

    let html = `<table class="deduction-table grid-n${N}">`;

    // ── Koprij 1: categorie-namen ──
    html += '<thead><tr><td class="corner"></td><td class="corner"></td>';
    colCats.forEach((cc, idx) => {
      html += `<th colspan="${N}" class="cat-header">${cats[cc].name}</th>`;
      if (idx < colCats.length - 1) html += '<td class="sep-col"></td>';
    });
    html += '</tr>';

    // ── Koprij 2: item-namen ──
    html += '<tr><td class="corner"></td><td class="corner"></td>';
    colCats.forEach((cc, idx) => {
      for (let j = 0; j < N; j++) {
        const hIt = cats[cc].items[j];
        html += `<th class="item-header" data-hcat="${cc}" data-hitem="${j}">` +
                `<span class="hdr-tile">${Avatars.tile(cats[cc].type, hIt, j)}</span>` +
                `<span class="hdr-label"><span>${hIt.label}</span></span></th>`;
      }
      if (idx < colCats.length - 1) html += '<td class="sep-col"></td>';
    });
    html += '</tr></thead><tbody>';

    // ── Rij-secties ──
    rowSections.forEach((section, sIdx) => {
      const rowCat = section.cat;

      for (let i = 0; i < N; i++) {
        html += '<tr>';

        // Categorie-label (alleen bij eerste rij van sectie)
        if (i === 0) {
          html += `<td class="cat-row-label" rowspan="${N}">${section.label}</td>`;
        }

        // Item-label
        const rIt = cats[rowCat].items[i];
        html += `<td class="row-label" data-hcat="${rowCat}" data-hitem="${i}">` +
                `<span class="row-label-inner"><span class="hdr-label">${rIt.label}</span>` +
                `<span class="hdr-tile">${Avatars.tile(cats[rowCat].type, rIt, i)}</span></span></td>`;

        // Cellen per kolom-categorie
        colCats.forEach((colCat, cIdx) => {
          // Bepaal welke subgrid dit is
          // Voor sectie 0 (rowCat=0): cat0 × colCat
          // Voor sectie 1 (rowCat=2): cat2 × cat1
          // Maar alleen de relevante kolom-categorieën tonen

          // Als rowCat === colCat: geen subgrid (skip)
          if (rowCat === colCat) {
            // Geen deelraster voor een categorie tegen zichzelf: één leeg blok
            html += `<td class="blank-block" colspan="${N}"></td>`;
          } else {
            for (let j = 0; j < N; j++) {
              const state = this.playerGrid.get(rowCat, colCat, i, j);
              const cls = state === CELL_CONFIRMED ? 'confirmed' : state === CELL_ELIMINATED ? 'eliminated' : '';
              const inner = this.cellInner(state, rowCat, i);
              html += `<td class="grid-cell ${cls}" data-ri="${rowCat}" data-ci="${colCat}" data-ii="${i}" data-ij="${j}">${inner}</td>`;
            }
          }

          if (cIdx < colCats.length - 1) html += '<td class="sep-col"></td>';
        });

        html += '</tr>';
      }

      // Separator rij tussen secties
      if (sIdx < rowSections.length - 1) {
        const totalCols = 2 + colCats.length * N + (colCats.length - 1);
        html += `<tr class="sep-row"><td colspan="${totalCols}"></td></tr>`;
      }
    });

    html += '</tbody></table>';
    document.getElementById('grid-wrapper').innerHTML = html;

    // Bind click handlers
    document.querySelectorAll('.grid-cell[data-ri]').forEach(cell => {
      cell.addEventListener('click', () => this.onCellClick(cell));
      cell.addEventListener('pointerenter', () => this.setCrosshair(cell));
    });
    const wrap = document.getElementById('grid-wrapper');
    if (wrap && !wrap.dataset.crossBound) {
      wrap.dataset.crossBound = '1';
      wrap.addEventListener('pointerleave', () => this.clearCrosshair());
    }
  },

  // ══════════════════════════════════════════════════════════
  //  CEL KLIK — wissel: leeg → ✗ → ✓ → leeg
  // ══════════════════════════════════════════════════════════
  onCellClick(cellEl) {
    if (this.solved) return;

    const ri = parseInt(cellEl.dataset.ri);
    const ci = parseInt(cellEl.dataset.ci);
    const ii = parseInt(cellEl.dataset.ii);
    const ij = parseInt(cellEl.dataset.ij);

    if (this.isTutorial && !this.tutorialAllowsClick(ri, ci, ii, ij)) return;

    const current = this.playerGrid.get(ri, ci, ii, ij);
    let next;

    if (current === CELL_EMPTY) {
      next = CELL_ELIMINATED;
    } else if (current === CELL_ELIMINATED) {
      next = CELL_CONFIRMED;
    } else {
      next = CELL_EMPTY;
    }

    this.playerGrid.set(ri, ci, ii, ij, next);

    // Update cel visueel (zonder volledige re-render)
    cellEl.innerHTML = this.cellInner(next, ri, ii);
    cellEl.className = 'grid-cell'; // wist ook hint-highlight/error
    if (next === CELL_CONFIRMED) {
      cellEl.classList.add('cell-pop');
      setTimeout(() => cellEl.classList.remove('cell-pop'), 320);
    }
    if (next === CELL_CONFIRMED) cellEl.classList.add('confirmed');
    if (next === CELL_ELIMINATED) cellEl.classList.add('eliminated');

    // Re-add data attributes
    cellEl.dataset.ri = ri;
    cellEl.dataset.ci = ci;
    cellEl.dataset.ii = ii;
    cellEl.dataset.ij = ij;

    this.updateCheckButton();
    if (this.isTutorial) this.tutorialAfterClick(next);
  },

  // ══════════════════════════════════════════════════════════
  //  AANWIJZINGEN RENDEREN
  // ══════════════════════════════════════════════════════════
  renderClues() {
    const list = document.getElementById('clue-list');
    list.innerHTML = '';
    this.clues.forEach((clue, idx) => {
      const li = document.createElement('li');
      li.className = 'clue-item';
      li.textContent = clue.text;
      li.addEventListener('click', () => {
        // Highlight de gerelateerde clue
        document.querySelectorAll('.clue-item').forEach(c => c.classList.remove('clue-active'));
        li.classList.add('clue-active');
      });
      list.appendChild(li);
    });
  },

  // ══════════════════════════════════════════════════════════
  //  CONTROLEER ANTWOORD
  // ══════════════════════════════════════════════════════════
  bindGameControls() {
    document.getElementById('btn-check').addEventListener('click', () => {
      this.checkSolution();
    });
    document.getElementById('btn-hint').addEventListener('click', () => {
      this.showHint();
    });
    document.getElementById('btn-reset').addEventListener('click', () => {
      this.resetGrid();
    });
  },

  updateCheckButton() {
    // Enable "Controleer" als er minstens numItems bevestigde cellen zijn
    const N = this.caseConfig.numItems;
    let confirmedCount = 0;
    for (let i = 0; i < this.caseConfig.numCategories; i++) {
      for (let j = i + 1; j < this.caseConfig.numCategories; j++) {
        const g = this.playerGrid.cells[`${i}-${j}`];
        for (let r = 0; r < N; r++) {
          for (let c = 0; c < N; c++) {
            if (g[r][c] === CELL_CONFIRMED) confirmedCount++;
          }
        }
      }
    }
    // Minimaal numItems bevestigingen per subgrid nodig
    const minNeeded = this.caseConfig.numItems;
    let enabled = confirmedCount >= minNeeded;
    if (this.isTutorial) {
      const step = TUTORIAL_CASE.steps[this.tutorialStep];
      enabled = enabled && !!step && !step.cell; // pas bij de laatste stap
    }
    document.getElementById('btn-check').disabled = !enabled;
  },

  checkSolution() {
    this.attempts++;
    const N = this.caseConfig.numItems;
    const numCats = this.caseConfig.numCategories;
    let allCorrect = true;
    let missing = 0; // juiste ✓'s die nog ontbreken
    const errorCells = [];
    const correctCells = [];

    // Bouw oplossings-lookup
    const solutionLookup = {};
    for (let ci = 0; ci < numCats; ci++) {
      for (let cj = ci + 1; cj < numCats; cj++) {
        solutionLookup[`${ci}-${cj}`] = {};
        for (const group of this.solution) {
          solutionLookup[`${ci}-${cj}`][group[ci]] = group[cj];
        }
      }
    }

    // Controleer elke bevestigde cel
    for (let ci = 0; ci < numCats; ci++) {
      for (let cj = ci + 1; cj < numCats; cj++) {
        const g = this.playerGrid.cells[`${ci}-${cj}`];
        const sol = solutionLookup[`${ci}-${cj}`];

        for (let r = 0; r < N; r++) {
          for (let c = 0; c < N; c++) {
            if (g[r][c] === CELL_CONFIRMED) {
              if (sol[r] === c) {
                correctCells.push({ ri: ci, ci: cj, ii: r, ij: c });
              } else {
                allCorrect = false;
                errorCells.push({ ri: ci, ci: cj, ii: r, ij: c });
              }
            }
          }

          // Check of de juiste cel bevestigd is
          const correctCol = sol[r];
          if (g[r][correctCol] !== CELL_CONFIRMED) {
            allCorrect = false;
            missing++;
          }
        }
      }
    }

    if (allCorrect) {
      this.onSolved();
    } else {
      // Toon fouten
      this.highlightCells(errorCells, 'error');
      this.highlightCells(correctCells, 'correct');
      if (errorCells.length === 0) {
        this.showToast('🕵️', `Alles wat je hebt gemarkeerd klopt, maar de zaak is nog niet rond: nog ${missing} ✓ te gaan.`);
      } else {
        this.showToast('❌', `Niet helemaal juist: ${errorCells.length} ✓ klopt niet. Kijk naar de rode cellen.`);
      }

      // Verwijder highlights na 2 seconden
      setTimeout(() => {
        document.querySelectorAll('.grid-cell.error, .grid-cell.correct').forEach(cell => {
          cell.classList.remove('error', 'correct');
        });
      }, 2000);
    }
  },

  highlightCells(cells, className) {
    cells.forEach(({ ri, ci, ii, ij }) => {
      const cell = this.findCell(ri, ci, ii, ij);
      if (cell) cell.classList.add(className);
    });
  },

  /** Zoek de DOM-cel voor een categoriepaar, in beide richtingen */
  findCell(catI, catJ, itemI, itemJ) {
    return document.querySelector(
      `.grid-cell[data-ri="${catI}"][data-ci="${catJ}"][data-ii="${itemI}"][data-ij="${itemJ}"]`
    ) || document.querySelector(
      `.grid-cell[data-ri="${catJ}"][data-ci="${catI}"][data-ii="${itemJ}"][data-ij="${itemI}"]`
    );
  },

  onSolved() {
    this.solved = true;
    this.stopTimer();

    // Update streak als dagelijks
    if (this.isDaily) {
      this.updateStreak();
    }
    if (this.isTutorial) {
      this.storageSet('crimson-tutorial-done', '1');
    }

    this.showToast('🎉', 'Zaak opgelost!');
    setTimeout(() => {
      this.showResults(true);
      this.navigateTo('results');
    }, 1200);
  },

  // ══════════════════════════════════════════════════════════
  //  HINT
  // ══════════════════════════════════════════════════════════
  showHint() {
    const hint = HintEngine.getHint(
      this.playerGrid,
      this.clues,
      this.caseConfig.categories
    );

    if (!hint) {
      this.showToast('🤔', 'Geen hints beschikbaar. Probeer het raster te controleren.');
      return;
    }

    this.hintsUsed++;
    this.updateHintButton();

    // Toon hint modal
    document.getElementById('hint-text').textContent = hint.text;
    document.getElementById('hint-detail-text').textContent = hint.detail;
    document.getElementById('hint-detail').hidden = !hint.detail;
    const hc = document.getElementById('hint-clues'), ha = document.getElementById('hint-action'), hs = document.getElementById('hint-sub');
    if (hc) { hc.innerHTML = ''; hc.parentElement.hidden = true; }
    if (ha) { ha.textContent = ''; ha.parentElement.hidden = true; }
    if (hs) hs.textContent = 'Hint';
    this.showModal('hint-modal');

    // Markeer de aanwijzing waar de hint naar verwijst
    document.querySelectorAll('.clue-item').forEach(c => c.classList.remove('clue-active'));
    if (hint.clueIndex !== undefined) {
      const clueEl = document.querySelectorAll('.clue-item')[hint.clueIndex];
      if (clueEl) {
        clueEl.classList.add('clue-active');
        if (clueEl.scrollIntoView) clueEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }

    // Highlight relevante cellen
    if (hint.cells) {
      document.querySelectorAll('.grid-cell.hint-highlight').forEach(c =>
        c.classList.remove('hint-highlight')
      );
      hint.cells.forEach(({ catI, itemI, catJ, itemJ, value }) => {
        const cell = this.findCell(catI, catJ, itemI, itemJ);
        if (!cell) return;
        cell.classList.add('hint-highlight');
        if (value === CELL_EMPTY) cell.classList.add('error'); // foute markering
      });
    }
  },

  updateHintButton() {
    document.getElementById('btn-hint').textContent =
      this.hintsUsed ? `💡 Hint · ${this.hintsUsed}` : '💡 Hint';
  },

  // ══════════════════════════════════════════════════════════
  //  RESET GRID
  // ══════════════════════════════════════════════════════════
  resetGrid() {
    this.playerGrid = new LogicGrid(
      this.caseConfig.numCategories,
      this.caseConfig.numItems
    );
    this.renderGrid();
    this.updateCheckButton();
    this.showToast('↺', 'Raster gereset');
  },

  // ══════════════════════════════════════════════════════════
  //  RESULTATEN
  // ══════════════════════════════════════════════════════════
  showResults(isCorrect) {
    this.mode = 'grid';
    const outro = isCorrect ? this.caseConfig.theme.outro.correct : this.caseConfig.theme.outro.incorrect;

    document.getElementById('results-icon').textContent = isCorrect ? '✓' : '✗';
    document.getElementById('results-stamp').style.borderColor =
      isCorrect ? 'var(--success)' : 'var(--error)';
    document.getElementById('results-headline').textContent = outro.headline;
    document.getElementById('results-verdict').textContent = outro.sub;
    document.getElementById('results-description').textContent = outro.text;

    // Oplossing tonen
    const solEl = document.getElementById('results-solution');
    solEl.innerHTML = '<span class="label">De Oplossing</span>';
    const cats = this.caseConfig.categories;
    this.solution.forEach(group => {
      const row = document.createElement('div');
      row.className = 'results-solution-row';
      const suspectCat = cats[0];
      const color = suspectCat.items[group[0]].color || 'var(--accent)';
      row.innerHTML = `<span class="results-solution-dot" style="background:${color}"></span>`;
      const parts = group.map((itemIdx, catIdx) => cats[catIdx].items[itemIdx].label);
      row.innerHTML += parts.join(' — ');
      solEl.appendChild(row);
    });

    document.getElementById('btn-play-again').textContent =
      this.isTutorial ? 'Naar het hoofdmenu' : 'Naar het menu';
    document.getElementById('btn-play-again').dataset.to = 'menu';
    document.getElementById('btn-next-case').hidden = true;
    document.getElementById('results-stars').hidden = true;
    document.getElementById('btn-remind').hidden = true;
    ['results-panel', 'results-mentor', 'btn-map', 'results-afloop', 'btn-challenge'].forEach(id => { const el = document.getElementById(id); if (el) el.hidden = true; });
    const shareBtn = document.getElementById('btn-share');
    shareBtn.classList.remove('btn-ghost'); shareBtn.classList.add('btn-secondary');
    document.getElementById('confetti').innerHTML = '';
    document.getElementById('results-stamp').classList.remove('pending');

    // Stats
    document.getElementById('stat-time').textContent = this.formatTime(this.timer.seconds);
    document.getElementById('stat-difficulty').textContent = this.caseConfig.difficulty.label;
    document.getElementById('stat-hints').textContent = this.hintsUsed;
    document.getElementById('stat-attempts').textContent = this.attempts;
  },

  // ══════════════════════════════════════════════════════════
  //  DEEL RESULTAAT
  // ══════════════════════════════════════════════════════════
  shareResult() {
    const diff = this.caseConfig ? this.caseConfig.difficulty : { icon: '', label: '' };
    const dayStr = this.isDaily ? ` Dag #${this.getDayNumber()}` : '';
    const text = this.mode === 'board' ? Board.shareText() : [
      `🔍 Crimson Ledger${dayStr}`,
      `${diff.icon} ${diff.label} · ⏱ ${this.formatTime(this.timer.seconds)} · 💡 ${this.hintsUsed} hints`,
      ``,
      this.generateEmojiGrid(),
      ``,
      this.isDaily && this.streak.count > 1 ? `🔥 ${this.streak.count} dagen streak!` : '',
    ].filter(Boolean).join('\n');

    this.shareAny(text);
  },
  // kind (1.7): '' of 'challenge' (Daag een vriend uit); share telt de tik (a = kind), share_done het echte delen
  // (a = soort app, bij een uitdaging "challenge.<soort app>")
  shareAny(text, kind = '') {
    if (!text) return;
    if (typeof Meting !== 'undefined') Meting.send('share', kind);
    // Eerst het deelvenster (WhatsApp, Berichten …): in de app via @capacitor/share, op het web via navigator.share.
    // Het klembord is alleen de terugval; voorheen kwam dat eerst en ging het deelvenster in de app nooit open.
    // Wie het venster zelf sluit, krijgt geen melding.
    const C = window.Capacitor;
    const native = C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.Share;
    const cancelled = e => /cancel|abort/i.test(`${e && e.name} ${e && e.message}`);
    const viaShare = () => native ? native.share({ text })
      : navigator.share ? navigator.share({ text })
      : Promise.reject(new Error('no share'));
    const viaClipboard = () => navigator.clipboard
      ? navigator.clipboard.writeText(text).then(() => this.showToast('📋', AP_T('Resultaat gekopieerd naar klembord!')))
      : Promise.reject(new Error('no clipboard'));

    // 1.6: share_done when the sheet really shared (the tap alone is 'share'), with the kind of app it went to
    viaShare()
      .then(r => { const via = this.shareVia(r); if (typeof Meting !== 'undefined') Meting.send('share_done', kind ? [kind, via].filter(Boolean).join('.') : via); },
        e => cancelled(e) ? null : viaClipboard())
      .catch(() => this.showToast('⚠️', AP_T('Delen wordt niet ondersteund in deze browser.')));
  },
  // iOS names the target (activityType, e.g. net.whatsapp.WhatsApp.ShareExtension); the counter keeps only a coarse kind
  shareVia(r) {
    const t = String((r && r.activityType) || '').toLowerCase();
    if (!t) return '';
    const kinds = [['whatsapp', /whatsapp/], ['facebook', /facebook|messenger/], ['messages', /message|sms/], ['mail', /mail/], ['copy', /copy|pasteboard/],
      ['telegram', /telegra/], ['instagram', /instagram/], ['x', /twitter|\.x\b|com\.x\./], ['discord', /discord/], ['notes', /notes/]];
    const k = kinds.find(([, re]) => re.test(t));
    return k ? k[0] : 'other';
  },

  generateEmojiGrid() {
    const N = this.caseConfig.numItems;
    const numCats = this.caseConfig.numCategories;
    let emoji = '';

    // Bouw oplossings-lookup
    const solLookup = {};
    for (let ci = 0; ci < numCats; ci++) {
      for (let cj = ci + 1; cj < numCats; cj++) {
        solLookup[`${ci}-${cj}`] = {};
        for (const group of this.solution) {
          solLookup[`${ci}-${cj}`][group[ci]] = group[cj];
        }
      }
    }

    // Eerste subgrid als emoji
    const g = this.playerGrid.cells[`0-1`];
    const sol = solLookup[`0-1`];
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if (g[r][c] === CELL_CONFIRMED) {
          emoji += sol[r] === c ? '🟩' : '🟥';
        } else if (g[r][c] === CELL_ELIMINATED) {
          emoji += '⬛';
        } else {
          emoji += '⬜';
        }
      }
      emoji += '\n';
    }

    return emoji.trim();
  },

  // ══════════════════════════════════════════════════════════
  //  DAGELIJKSE ZAAK & STREAK
  // ══════════════════════════════════════════════════════════
  // now: een andere dag (gemiste dagzaak naspelen), anders vandaag
  getDailySeed(now = new Date()) {
    return now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
  },

  getDayNumber(now = new Date()) {
    // Dagen sinds 1 jan 2026 (een ander tijdstip meegeven kan: de meldingen noemen de zaak van die dag)
    // 1.7: count calendar days, not 24-hour blocks. With 24-hour blocks, summer time made 00:00-01:00 still
    // show yesterday's world and title while the seed (getDailySeed) and the widget were already on today.
    const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((day - Date.UTC(2026, 0, 1)) / 86400000) + 1;
  },
  // De dagzaak van een dag: dezelfde seed, wereld en titel als die dag (zie btn-board-daily). Sinds 1.7 (Jaimy, 15 november
  // 2026: "Bouw 1 t/m 6"): valt die dag in je eerste week, dan dezelfde seed op Makkelijk in plaats van Gemiddeld, met het
  // label Startersversie. Streak, dagboek en bonus werken precies zoals bij elke dagzaak. De webdagzaak blijft Gemiddeld.
  STARTER_DAYS: 7,
  // de dag van `now` ligt minder dan STARTER_DAYS dagen na de eerste start (crimson-first-day, gezet door Meting.open;
  // nog niet gezet = vandaag is de eerste dag)
  starterDay(now = new Date()) {
    const first = this.storageGet('crimson-first-day') || Progress.dayKey(new Date());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(first)) return false;
    const d = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12) - Progress.dateOf(first)) / 864e5);
    return d >= 0 && d < this.STARTER_DAYS;
  },
  dailyCase(now = new Date()) {
    const dayNo = this.getDayNumber(now), starter = this.starterDay(now);
    return { seed: this.getDailySeed(now) * 3 + 777, dayNo, theme: Themes.forDay(dayNo).id, title: Progress.dailyTitle(dayNo),
      starter, difficulty: starter ? 'makkelijk' : 'gemiddeld' };
  },

  updateDailyDate() {
    const now = new Date();
    const options = { weekday: 'long', day: 'numeric', month: 'long' };
    document.getElementById('daily-date').textContent =
      now.toLocaleDateString(typeof I18n !== 'undefined' ? I18n.locale() : 'nl-NL', options);
  },

  // Voortgang staat in localStorage (web én app). In de iOS-app wordt elke
  // crimson-sleutel ook in de native opslag (UserDefaults) gezet: die zit in
  // de iCloud-/iTunes-back-up en overleeft het wissen van webview-data.
  // Bij het opstarten wordt een lege webview daaruit hersteld.
  prefs() {
    try { const P = window.Capacitor && window.Capacitor.Plugins; return (P && P.Preferences) || null; } catch (e) { return null; }
  },
  applyTimerPref() { document.documentElement.dataset.timer = this.storageGet('crimson-timer-off') === '1' ? 'off' : 'on'; },
  storageGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  },
  storageSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* privémodus: negeren */ }
    const P = this.prefs();
    if (P && String(key).startsWith('crimson-')) P.set({ key, value: String(value) }).catch(() => {});
  },
  storageRemove(key) {
    try { localStorage.removeItem(key); } catch (e) { /* negeren */ }
    const P = this.prefs();
    if (P) P.remove({ key }).catch(() => {});
  },
  async restoreFromNative() {
    const P = this.prefs();
    if (!P) return;
    try {
      let hasLocal = false;
      try { for (let i = 0; i < localStorage.length; i++) if (String(localStorage.key(i)).startsWith('crimson-')) { hasLocal = true; break; } } catch (e) { /* geen localStorage */ }
      if (hasLocal) return;
      const { keys } = await P.keys();
      for (const key of (keys || []).filter(k => k.startsWith('crimson-'))) {
        const { value } = await P.get({ key });
        if (value !== null && value !== undefined) { try { localStorage.setItem(key, value); } catch (e) { /* negeren */ } }
      }
    } catch (e) { /* geen native opslag */ }
  },

  loadStreak() {
    try {
      const saved = this.storageGet('crimson-streak');
      if (saved) this.streak = JSON.parse(saved);
    } catch (e) { /* ignore */ }
  },

  updateStreak() {
    const today = new Date().toDateString();
    const yesterday = new Date(Date.now() - 86400000).toDateString();
    const dayBefore = new Date(Date.now() - 2 * 86400000).toDateString();

    if (this.streak.lastDate === today) return; // Al gespeeld

    this.freezeUsed = false;
    if (this.streak.lastDate === yesterday) {
      this.streak.count++;
    } else if (this.streak.lastDate === dayBefore && this.streak.count > 0 && Progress.freezes() > 0) {
      // één dag gemist: een vrije dag vult het gat en de streak blijft staan
      Progress.setFreezes(Progress.freezes() - 1);
      this.streak.count++;
      this.freezeUsed = true;
      this.storageSet('crimson-freeze-used', '1');
    } else {
      // the very first streak starts with two free days, so one missed day early on does not reset it (Duolingo: two beat one)
      if (!this.streak.lastDate && !this.storageGet('crimson-freeze-starter')) { Progress.setFreezes(Math.max(Progress.freezes(), 2)); this.storageSet('crimson-freeze-starter', '1'); }
      this.streak.count = 1;
    }
    this.streak.lastDate = today;
    // elke vijf dagen op rij: een vrije dag erbij (maximaal twee op voorraad)
    this.freezeEarned = this.streak.count > 0 && this.streak.count % 5 === 0 && Progress.addFreeze();

    this.storageSet('crimson-streak', JSON.stringify(this.streak));
    // 7 en 30 dagen op rij: een betaalde wereld cadeau
    this.giftWorld = typeof Store !== 'undefined' ? Store.giftForStreak(this.streak.count) : null;
    if (this.giftWorld && typeof Meting !== 'undefined') Meting.send('purchase', 'gift.' + this.giftWorld, this.streak.count);
    Progress.logDaily();
    this.updateStreakDisplay();
  },
  // meldingen over de streak, ná de ceremonie op het resultaatscherm
  streakToasts() {
    if (this.freezeUsed) { this.showToast('🧊', AP_T`Vrije dag gebruikt: je streak van ${this.streak.count} dagen is gered.`); this.freezeUsed = false; }
    if (this.giftWorld) { const w = Themes.get(this.giftWorld); this.showToast('🎁', AP_T`${this.streak.count} dagen op rij! Cadeau: ${w.title} staat nu voor je open.`); this.giftWorld = null; if (this.onStoreChange) this.onStoreChange(); }
    else if (this.freezeEarned) { this.showToast('🧊', AP_T`${this.streak.count} dagen op rij! Je hebt een vrije dag verdiend voor als je een dag mist.`); this.freezeEarned = false; }
  },
  // opdracht klaar: kort melden (de punten zijn al bijgeschreven)
  questToast(done) {
    const all = done.find(q => q.all), q = done.find(x => !x.all);
    if (all) this.showToast('🎁', all.text);
    else if (q) this.showToast(q.icon, AP_T`Opdracht klaar: ${q.text.toLowerCase()} (+${Progress.QUEST_POINTS} punten)`);
    this.renderQuests();
  },

  updateStreakDisplay() {
    const n = this.streak.count, title = document.getElementById('streak-title');
    title.innerHTML = `<span class="streak-flame">🔥</span> ${AP_T('{1} {0|one:dag|other:dagen} streak', n, `<span id="streak-count">${n}</span>`)}`;
    // 1.6: de levende Rive-vlam (rive-art.js) neemt de plek van het icoon over; brandt alleen als de streak leeft
    if (typeof StreakFlame !== 'undefined') StreakFlame.render(title, this.streakAlive());
    this.renderWeek();
  },
  // leeft de streak nog: vandaag of gisteren gespeeld, of eergisteren met een vrije dag die het gat opvangt
  streakAlive() {
    const s = this.streak || {};
    if (!s.count || !s.lastDate) return false;
    const day = k => new Date(Date.now() - k * 86400000).toDateString();
    if (s.lastDate === day(0) || s.lastDate === day(1)) return true;
    return s.lastDate === day(2) && Progress.freezes() > 0;
  },
  // 1.6: the streak flame ignites on the home screen when the streak grew since the player last saw it
  streakIgnite() {
    const n = this.streak.count || 0, seen = this.storageGet('crimson-streak-seen');
    this.storageSet('crimson-streak-seen', String(n));
    if (seen === null || !(n > +seen) || typeof Motion === 'undefined') return;
    const count = document.getElementById('streak-count'), today = document.querySelector('#week-strip .wday.today');
    // 1.6: met Rive ontsteekt de levende vlam; anders (beperkte beweging, geen Rive) de Web Animation op het icoon
    if (typeof StreakFlame !== 'undefined' && StreakFlame.ignite(count, +seen, n, today)) return;
    Motion.flame(document.querySelector('#streak-title .streak-flame'), count, +seen, n, today);
  },

  // ══════════════════════════════════════════════════════════
  //  LIVE ACTIVITY (1.6, alleen in de iOS-app)
  // ══════════════════════════════════════════════════════════
  // De lopende zaak (campagne, dagelijkse zaak, zaak van de week) op het toegangsscherm en in het Dynamic Island:
  // ios/App/App/LiveActivityPlugin.swift en ios/App/CrimsonLiveActivity. De klok loopt daar vanzelf; de app stuurt
  // alleen iets als de klok start, als het aantal geplaatste verdachten verandert en aan het eind. Teksten gaan vertaald mee.
  liveActivity() {
    try { const C = window.Capacitor; return (C && C.isNativePlatform && C.isNativePlatform() && C.getPlatform && C.getPlatform() === 'ios' && C.Plugins && C.Plugins.LiveActivity) || null; } catch (e) { return null; }
  },
  liveActivityOn() { return this.storageGet('crimson-live-activity') !== '0'; },
  // event: clock (Board.startTimer) | progress (Board.after) | solved (Board.finish) | leave (terug naar het menu)
  liveCase(event) {
    const LA = this.liveActivity(), B = typeof Board !== 'undefined' ? Board : null;
    if (!LA || !B) return;
    const id = B.puzzle ? B.resumeId() : null, cur = this.live;
    if (event === 'solved' || event === 'leave') {
      if (!cur) return;
      this.live = null;
      const t = B.formatTime(B.elapsed || 0), solved = event === 'solved' && cur.id === id;
      LA.end(solved ? { solved, timeText: t, resultText: AP_T`Opgelost in ${t}` } : { solved: false }).catch(() => {});
      return;
    }
    if (!id || B.solved || !this.liveActivityOn()) return;
    const placed = B.placements.filter(Boolean).length, total = B.placements.length, startedAt = B.startTime;
    const state = { placed, total, startedAt, showClock: this.storageGet('crimson-timer-off') !== '1', progressText: AP_T`${placed} van ${total} verdachten geplaatst` };
    if (cur && cur.id === id) {
      if (cur.placed === placed && Math.abs(cur.startedAt - startedAt) < 1500) return;
      Object.assign(cur, { placed, startedAt });
      LA.update(state).catch(() => {});
      return;
    }
    if (event !== 'clock') return;   // een zaak begint met de klok
    const c = B.campaignCase, th = B.theme || {}, archive = !!c && typeof Campaign !== 'undefined' && c.chapter === Campaign.ARCHIVE;
    this.live = { id, placed, startedAt };
    LA.start(Object.assign({
      id, kind: c ? (archive ? 'archive' : 'campaign') : B.isWeekly ? 'weekly' : 'daily',
      label: c ? (archive ? AP_T('Archief') : AP_T`Zaak ${c.idx + 1}`) : B.isWeekly ? AP_T`Week ${B.weekly.week}` : AP_T('Vandaag'),
      title: c ? c.title : B.isWeekly ? B.weekly.title : Progress.dailyTitle(this.getDayNumber()), world: th.title || '', icon: th.icon || '',
      tapText: AP_T('Tik om verder te spelen'), closedText: AP_T('Zaak gesloten')
    }, state)).then(r => { if (!r || !r.started) this.live = null; }).catch(() => { this.live = null; });
  },

  // ══════════════════════════════════════════════════════════
  //  TIMER
  // ══════════════════════════════════════════════════════════
  startTimer() {
    if (this.timer.running) return;
    this.timer.running = true;
    this.timer.interval = setInterval(() => {
      this.timer.seconds++;
      this.updateTimerDisplay();
    }, 1000);
  },

  stopTimer() {
    this.timer.running = false;
    if (this.timer.interval) {
      clearInterval(this.timer.interval);
      this.timer.interval = null;
    }
  },

  updateTimerDisplay() {
    document.getElementById('game-timer').textContent =
      this.formatTime(this.timer.seconds);
  },

  formatTime(seconds) {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  },

  // ══════════════════════════════════════════════════════════
  //  UI HULPMIDDELEN
  // ══════════════════════════════════════════════════════════
  showModal(id) { document.getElementById(id).classList.add('active'); },
  hideModal(id) {
    document.getElementById(id).classList.remove('active');
    if (id === 'briefing-modal' && typeof LiveMentor !== 'undefined') LiveMentor.hide();
  },

  showToast(icon, text) {
    document.getElementById('toast-icon').textContent = icon;
    document.getElementById('toast-text').textContent = text;
    const toast = document.getElementById('toast');
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 3000);
  }
};


// ── Opstarten ────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  App.restoreFromNative().then(() => App.init(), () => App.init());
  setTimeout(() => App.hideNativeSplash(), 5000);   // vangnet: nooit blijven hangen op het native laadscherm
});
