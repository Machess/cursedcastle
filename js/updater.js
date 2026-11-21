/* UPDATER — keeps the game up to date when it is played from the web (GitHub Pages), which is also where the
   Android app gets it from (the app starts at boot.html, which comes here).

   How it works:
   - version.json (made by tools-src/make_manifest.py) lists the version, a line of news, and every file with its
     fingerprint (part of its SHA-1) and size.
   - Every file of the installed version is kept in the browser cache 'cc-live', with that version's list beside it.
     sw.js serves the game from there, so it plays without internet too.
   - On every start: fetch version.json. Same version: start. Newer: show the update pop-up, download only the files
     whose fingerprint changed, check each one, then swap them in and reload. No internet, or anything goes wrong:
     start the version already installed. A half-downloaded update is never used.
   - Saves from the app's old home (the copy of the game inside the APK) arrive in the address (#import=...) from
     boot.html and are merged in here, before the game reads its saves.
   Opened straight from files (file://: the tests, the APK's own fallback copy) it does nothing at all.
   main.js waits for window.CC_UPDATE before it shows the title screen's buttons. */
(function () {
  const web = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!web || !('caches' in window) || !('serviceWorker' in navigator)) { window.CC_UPDATE = Promise.resolve(); return; }

  const LIVE = 'cc-live', STAGE = 'cc-stage', LIST = '__installed.json';
  const BASE = new URL('./', location.href);                 // the game's folder (…/cursedcastle/)
  const at = (p) => new URL(p, BASE).href;
  let params = new URLSearchParams(location.search);
  const app = params.has('app') || sessionStorage.getItem('cc-app') === '1';   // opened by the Android app
  try { if (app) sessionStorage.setItem('cc-app', '1'); } catch (e) {}

  /* ---------- saves from the app's old home ---------- */
  (function importSaves() {
    const m = location.hash.match(/import=([^&]+)/); if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);          // never import the same thing twice
    let data; try { data = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(m[1]))))); } catch (e) { return; }
    const PROF = 'cursedcastle.profiles.v1', SET = 'cursedcastle.settings.v1', DONE = 'cursedcastle.imported.v1';
    const get = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
    const put = (k, v) => { try { localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } catch (e) {} };
    const theirs = data[PROF] ? JSON.parse(data[PROF]) : null; if (!theirs || !theirs.list) return;
    const mine = get(PROF) || { list: [], last: null }, done = get(DONE) || {};
    let took = 0;
    for (const p of theirs.list) {
      const have = mine.list.find((q) => q.id === p.id), save = data['cursedcastle.save.' + p.id];
      if (!save || (done[p.id] && done[p.id] >= p.played)) continue;           // brought over before (and maybe deleted here since)
      if (have && have.played >= p.played) { done[p.id] = p.played; continue; } // the copy here is newer
      if (mine.list.length >= 5 && !have) continue;                             // no room for another hero
      mine.list = mine.list.filter((q) => q.id !== p.id).concat([p]); put('cursedcastle.save.' + p.id, save);
      done[p.id] = p.played; took++;
    }
    if (took && (!mine.last || !mine.list.some((q) => q.id === mine.last))) mine.last = theirs.last;
    put(PROF, mine); put(DONE, done);
    if (data[SET] && !localStorage.getItem(SET)) put(SET, data[SET]);
  })();

  /* ---------- the offline helper ---------- */
  const swReady = navigator.serviceWorker.register('sw.js').catch(() => null);

  /* ---------- talking to the web ---------- */
  const timeout = (ms) => new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms));
  const fetchJson = (url, ms) => Promise.race([fetch(url, { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }), timeout(ms)]);
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  async function installed() { try { const r = await (await caches.open(LIVE)).match(at(LIST)); return r ? await r.json() : null; } catch (e) { return null; } }

  /* ---------- the pop-up (in the title screen, the game's own framed pop-up) ---------- */
  const FUNNY = ['Feeding the castle mice…', 'Polishing Sir Sneezalot’s armour (achoo!)…', 'Teaching Pip three new words…',
    'Untangling Wanda’s broom bristles…', 'Counting the cheese in the vault…', 'Waking up the forest spirits…', 'Mopping up after Mildred…',
    'Shuffling every card in the deck…', 'Dusting the cobwebs (the spiders said it was fine)…', 'Hiding the trap door again…',
    'Asking the troll to move off the bridge…', 'Lighting the torches, one by one…', 'Oiling the squeaky drawbridge…',
    'Brushing the bear’s honey off the walls…', 'Popping a few stray curse bubbles…', 'Sweeping the burrow for lost buttons…',
    'Telling the skeleton a joke (he laughed his head off)…', 'Winding up the cuckoo clock…'];
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const mb = (n) => (n / 1048576 < 1 ? '<1' : Math.round(n / 1048576)) + ' MB';
  let box, funnyTimer;
  function popup() {
    const wrap = el('div', '', ''); wrap.id = 'updWrap';
    box = el('div', '', `<div class="upd-title"></div><img class="upd-pip" src="assets/img/intro/pip-happy.webp" alt="Pip">
      <div class="upd-body"><div class="upd-sub"></div><div class="upd-news"></div>
      <div class="upd-bar hidden"><i></i></div><div class="upd-funny"></div><div class="upd-btns"></div></div>`);
    box.id = 'updBox'; wrap.appendChild(box); (document.getElementById('app') || document.body).appendChild(wrap);
  }
  const $ = (s) => box.querySelector(s);
  function say(title, sub, news) { $('.upd-title').textContent = title; $('.upd-sub').innerHTML = sub || ''; $('.upd-news').innerHTML = news || ''; $('.upd-news').classList.toggle('hidden', !news); }
  function buttons(list) { const b = $('.upd-btns'); b.innerHTML = ''; for (const [label, cls, fn] of list) { const x = el('button', 'btn big ' + cls, label); x.addEventListener('click', fn); b.appendChild(x); } }
  function funny(on) {
    clearInterval(funnyTimer); const f = $('.upd-funny'); if (!on) { f.textContent = ''; return; }
    const pick = FUNNY.slice().sort(() => Math.random() - 0.5); let k = 0;
    const next = () => { f.classList.remove('in'); void f.offsetWidth; f.textContent = pick[k++ % pick.length]; f.classList.add('in'); };
    next(); funnyTimer = setInterval(next, 2600);
  }
  function bar(p) { const b = $('.upd-bar'); b.classList.remove('hidden'); b.firstChild.style.width = Math.max(2, Math.round(p * 100)) + '%'; }
  const close = () => { clearInterval(funnyTimer); const w = document.getElementById('updWrap'); if (w) w.remove(); };
  const loadingText = (t) => { const e = document.querySelector('#menuLoading .ml-text'); if (e) e.textContent = t; };

  /* ---------- download, check, swap in ---------- */
  async function download(remote, mine) {
    const files = remote.files, old = (mine && mine.files) || {};
    const todo = Object.keys(files).filter((p) => !old[p] || old[p].h !== files[p].h);
    const total = todo.reduce((n, p) => n + files[p].s, 0) || 1;
    let got = 0;
    await caches.delete(STAGE); const stage = await caches.open(STAGE);
    const one = async (p) => {
      const r = await fetch(at(p) + '?__cc=' + files[p].h, { cache: 'no-store' });   // (__cc: the offline helper lets this through)
      if (!r.ok) throw new Error(p + ': ' + r.status);
      const buf = await r.arrayBuffer();
      if (hex(await crypto.subtle.digest('SHA-1', buf)).slice(0, files[p].h.length) !== files[p].h) throw new Error(p + ': not the expected file yet');
      await stage.put(at(p), new Response(buf, { headers: { 'Content-Type': r.headers.get('Content-Type') || '' } }));
      got += files[p].s; bar(got / total);
    };
    const queue = todo.slice(), workers = [];
    for (let i = 0; i < 4; i++) workers.push((async () => { while (queue.length) await one(queue.shift()); })());
    await Promise.all(workers);
    // everything arrived and checked out: swap it in (the list of files goes in last, so a stop half-way is redone next time)
    const live = await caches.open(LIVE);
    for (const p of todo) await live.put(at(p), await stage.match(at(p)));
    for (const p in old) if (!files[p]) await live.delete(at(p));
    await live.put(at(LIST), new Response(JSON.stringify(remote), { headers: { 'Content-Type': 'application/json' } }));
    await caches.delete(STAGE);
  }

  function offer(remote, mine) {
    return new Promise((done) => {
      const first = !mine, files = remote.files, old = (mine && mine.files) || {};
      const size = Object.keys(files).filter((p) => !old[p] || old[p].h !== files[p].h).reduce((n, p) => n + files[p].s, 0);
      popup();
      if (first) say('Packing the castle!', `Pip is packing the whole castle into your ${app ? 'tablet' : 'browser'}, so you can play it anywhere, even without internet.<br><b>${mb(size)}</b> to fetch. This happens only once.`, '');
      else say('A new adventure has arrived!', `Version <b>${mine.version}</b> → <b>${remote.version}</b> • ${mb(size)} to fetch`, remote.notes ? `<b>What’s new:</b> ${remote.notes}` : '');
      let n = 5, timer;
      const go = async () => {
        clearInterval(timer); buttons([]); funny(true); bar(0);
        try {
          await download(remote, mine);
          funny(false); bar(1); $('.upd-funny').textContent = 'All done! Opening the castle gates…';
          setTimeout(() => location.reload(), 1200);
        } catch (e) {
          funny(false); console.warn('update failed', e);
          say('The messenger got lost!', 'Pip could not bring the whole update this time. No harm done: we’ll try again next time you start.', '');
          $('.upd-bar').classList.add('hidden');
          let w = 5; const play = () => { clearInterval(t2); close(); done(); };             // carries on by itself: no tap needed
          buttons([[`Play anyway (${w})`, 'gold', play]]);
          const t2 = setInterval(() => { w--; const b = box.querySelector('.upd-btns .btn'); if (b) b.textContent = `Play anyway (${w})`; if (w <= 0) play(); }, 1000);
        }
      };
      const label = () => `Update! (${n})`;
      buttons([[label(), 'gold', go]]);
      timer = setInterval(() => { n--; const b = box.querySelector('.upd-btns .btn'); if (b) b.textContent = label(); if (n <= 0) go(); }, 1000);
    });
  }

  /* ---------- on every start ---------- */
  window.CC_UPDATE = (async () => {
    try {
      loadingText('Peeking over the castle wall for news…');
      const [remote, mine] = await Promise.all([fetchJson(at('version.json') + '?t=' + Date.now(), 6000), installed()]);
      if (!remote || !remote.files) return;
      if (mine && mine.version === remote.version) return;           // up to date
      if (!mine && !app) {                                            // a first visit in a browser: pack quietly in the background
        swReady.then(() => download(remote, null)).catch(() => {}); return;
      }
      await offer(remote, mine);                                      // reloads when done; only comes back if it failed
    } catch (e) { /* no internet, or the news did not come: play what is installed */ }
    finally { loadingText('Opening the castle gates…'); }
  })();
})();
