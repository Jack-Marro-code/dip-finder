// Dip Finder — single-page app. All prices are end-of-day (last market close).
const $ = s => document.querySelector(s), V = () => $('#v');
const L = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
            set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} } };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f2 = n => n == null ? '–' : Number(n).toFixed(2);
const pc = n => n == null ? '–' : (n > 0 ? '+' : '') + Number(n).toFixed(2) + '%';
const usd = n => n == null ? '–' : '$' + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cls = n => n > 0 ? 'up' : n < 0 ? 'dn' : '';
const SIG = { ma20: '20-day avg', ma30: '30-day avg', ma50: '50-day avg', ma100: '100-day avg', ma200: '200-day avg', hi52: '52-week high' };
const DEF = { tiers: [-1.5, -2, -2.5], rearm: -1, rsiStrong: 30, signals: ['ma50', 'ma100', 'ma200', 'hi52'], notify: 'all' };
const D = {};

// ---------- data ----------
async function load(p, d) {
  try { const r = await fetch('data/' + p + '?v=' + Date.now()); if (!r.ok) throw 0; return D[p] = await r.json() }
  catch { return D[p] = d }
}
// Your own files are read straight from the repo: the GitHub Pages copy lags behind a save.
const decode = b => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, '')), c => c.charCodeAt(0))));
async function loadMine(file, d) {
  const c = cfg();
  if (c.token && c.owner && c.repo) {
    try { await queue; const cur = await gh('contents/data/' + file); if (cur) return D[file] = decode(cur.content) } catch {}
  }
  return load(file, d);
}
const base = () => Promise.all([loadMine('watchlist.json', { tickers: [] }), loadMine('settings.json', DEF),
  load('summary.json', { stocks: {} }), load('indexes.json', {}), load('alerts.json', [])]);
const settings = () => ({ ...DEF, ...D['settings.json'] });

// ---------- GitHub saving (your token never leaves this phone except to api.github.com) ----------
function cfg() {
  const c = L.get('cfg', {}), h = location.hostname;
  return { owner: c.owner || (h.endsWith('github.io') ? h.split('.')[0] : ''), repo: c.repo || location.pathname.split('/')[1] || '',
           token: c.token || '', theme: c.theme || 'auto', scheme: c.scheme || 'teal' };
}
async function gh(path, method = 'GET', body) {
  const c = cfg();
  if (!c.token || !c.owner || !c.repo) throw Error('Add your GitHub token, user and repo in Settings first.');
  const r = await fetch(`https://api.github.com/repos/${c.owner}/${c.repo}/${path}`, { method, body: body && JSON.stringify(body), cache: 'no-store',
    headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json' } });
  if (method === 'GET' && r.status === 404) return null;
  if (!r.ok) throw Object.assign(Error(r.status === 401 ? 'GitHub token is invalid or expired.' : 'GitHub error ' + r.status), { status: r.status });
  return r.status === 204 ? null : r.json();
}
// Saves run one at a time, and each applies its change to the newest copy in the repo.
let queue = Promise.resolve();
function save(file, change, msg) {
  const job = queue.then(async () => {
    for (let tries = 1; ; tries++) {
      const cur = await gh('contents/data/' + file);
      const obj = change(cur ? decode(cur.content) : null);
      try {
        await gh('contents/data/' + file, 'PUT', { message: msg, sha: cur?.sha,
          content: btoa(unescape(encodeURIComponent(JSON.stringify(obj, null, 2)))) });
      } catch (e) { if (tries < 3 && (e.status === 409 || e.status === 422)) continue; throw e }
      D[file] = obj;
      return toast('Saved. Numbers update at the next scheduled run.');
    }
  });
  queue = job.catch(() => {});
  return job;
}
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3000) }
const SCHEMES = { teal: ['Teal ledger', '#0f766e', '#f3f5f7'], midnight: ['Midnight terminal', '#38bdf8', '#0a0f1a'], graphite: ['Graphite and amber', '#f59e0b', '#111111'],
  navy: ['Navy broadsheet', '#1d4ed8', '#f4f6fa'], plum: ['Plum and mint', '#7c3aed', '#f8f6fb'] };
function theme() {
  const c = cfg(), r = document.documentElement;
  r.dataset.scheme = c.scheme;
  if (c.theme === 'auto') delete r.dataset.theme; else r.dataset.theme = c.theme;
  requestAnimationFrame(() => { const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = getComputedStyle(r).getPropertyValue('--bg').trim() });
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', theme);

// ---------- shared pieces ----------
const tierBadge = t => t ? `<span class="badge t${t}">Tier ${t}</span>` : '';
const strongBadge = s => s ? ' <span class="badge st">Strong</span>' : '';
const when = iso => iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
const asofNote = (a, up) => `<p class="mu">Prices are from the last market close${a ? ' (' + esc(a) + ')' : ''}. Not live.${up ? '<br>Last updated ' + esc(when(up)) : ''}</p>`;
const alertRow = a => `<a class="row" href="#stock/${esc(a.ticker)}"><div class="grow">
  <b>${esc(a.ticker)}</b> ${tierBadge(a.tier)}${strongBadge(a.strong)}
  <div class="mu">${SIG[a.signal]}: ${pc(a.gapPct)} away, z ${f2(a.z)}</div>
  <div class="mu">${a.at ? 'Fired ' + esc(when(a.at)) : esc(a.date)}</div>
  ${a.ctx ? `<div class="mu">${esc(a.ctx)}</div>` : ''}</div><span class="chev">›</span></a>`;
function collapsible(el) { el.querySelectorAll('details[data-k]').forEach(d => d.addEventListener('toggle', () => { const u = L.get('ui', {}); u[d.dataset.k] = !d.open; L.set('ui', u) })) }

// ---------- Dashboard ----------
async function dash() {
  await base();
  const s = D['summary.json'], wl = D['watchlist.json'].tickers, ui = L.get('ui', {}), sort = ui.sort || 'custom';
  const cleared = new Set(L.get('cleared', [])), act = D['alerts.json'].filter(a => !cleared.has(a.id)).slice(0, 25);
  const rows = wl.map((w, i) => ({ ...w, i, ...(s.stocks?.[w.t] || {}) }));
  const sorters = { custom: (a, b) => a.i - b.i, alpha: (a, b) => a.t.localeCompare(b.t),
    price: (a, b) => (b.price ?? 0) - (a.price ?? 0), change: (a, b) => (a.chgPct ?? 0) - (b.chgPct ?? 0), tier: (a, b) => (b.maxTier ?? 0) - (a.maxTier ?? 0) };
  rows.sort(sorters[sort] || sorters.custom);
  const idx = D['indexes.json'];
  V().innerHTML = `<h1>Dashboard</h1>${asofNote(s.asof, s.updated)}
  <div class="grid three">${['S&P 500', 'Nasdaq', 'Dow'].map(k => { const x = idx[k] || {}; return `<div class="stat"><span class="mu">${k}</span>
    <b>${x.price ? Math.round(x.price).toLocaleString() : '–'}</b><span class="${cls(x.chgPct)} num" style="font-size:14px">${pc(x.chgPct)}</span></div>` }).join('')}</div>
  <details class="card" data-k="ca" ${ui.ca ? '' : 'open'}><summary><h2>New alerts <span class="badge">${act.length}</span></h2></summary>
    ${act.length ? act.map(alertRow).join('') + '<button id="clr" style="width:100%;margin-top:8px">Clear all from dashboard</button>'
      : '<p class="mu">Nothing unusually cheap right now. Full history is in the Alerts tab.</p>'}</details>
  <details class="card" data-k="cw" ${ui.cw ? '' : 'open'}><summary><h2>Watchlist</h2></summary>
    <div class="chips">${[['custom', 'My order'], ['tier', 'Biggest discount'], ['change', 'Today ↓'], ['alpha', 'A–Z'], ['price', 'Price']]
      .map(([k, l]) => `<button class="chip ${k === sort ? 'on' : ''}" data-sort="${k}">${l}</button>`).join('')}</div>
    ${rows.map(r => `<a class="row" href="#stock/${esc(r.t)}"><div class="grow"><b>${esc(r.t)}</b> ${tierBadge(r.maxTier)}${strongBadge(r.strong && r.maxTier)}
      <div class="mu trunc">${esc(r.n || r.name)}</div></div>
      <div class="r num"><div>${r.price != null ? usd(r.price) : '<span class="mu">pending</span>'}</div><div class="${cls(r.chgPct)}" style="font-size:14px">${pc(r.chgPct)}</div></div>
      <span class="chev">›</span></a>`).join('') || '<p class="mu">Add stocks in the Watchlist tab.</p>'}</details>`;
  collapsible(V());
  V().querySelectorAll('[data-sort]').forEach(b => b.onclick = () => { L.set('ui', { ...L.get('ui', {}), sort: b.dataset.sort }); dash() });
  const c = $('#clr'); if (c) c.onclick = () => { L.set('cleared', [...cleared, ...act.map(a => a.id)]); dash() };
}

// ---------- Watchlist ----------
async function watch() {
  await base();
  const rowsHtml = () => D['watchlist.json'].tickers.map(w => `<div class="row" data-t="${esc(w.t)}"><span class="handle">≡</span>
    <a class="grow" href="#stock/${esc(w.t)}"><b>${esc(w.t)}</b><div class="mu trunc">${esc(w.n)}</div></a>
    <button class="del" data-del="${esc(w.t)}" aria-label="Remove ${esc(w.t)}">✕</button></div>`).join('') || '<p class="mu">Your list is empty. Search above to add a stock.</p>';
  V().innerHTML = `<h1>Watchlist</h1><p class="mu">Search by ticker or company name. Drag ≡ to reorder.</p>
  <input id="q" placeholder="Search e.g. AAPL or Apple" autocomplete="off" autocapitalize="characters" enterkeyhint="search">
  <div id="sg" class="card sugg" hidden></div>
  <div class="card" id="list">${rowsHtml()}</div>`;
  // Redraw only the list, so a search you're typing isn't wiped when a save finishes.
  const listEl = $('#list'), redraw = () => { listEl.innerHTML = rowsHtml() };
  const list = await load('tickers.json', []), q = $('#q'), sg = $('#sg');
  q.oninput = () => {
    const s = q.value.trim().toUpperCase(); if (!s) { sg.hidden = true; return }
    const hits = list.filter(([t]) => t.startsWith(s)).slice(0, 6);
    if (hits.length < 8) hits.push(...list.filter(([t, n]) => !t.startsWith(s) && n.toUpperCase().includes(s)).slice(0, 8 - hits.length));
    sg.hidden = false;
    sg.innerHTML = hits.map(([t, n]) => `<div class="row" data-add="${esc(t)}" data-n="${esc(n)}"><div class="grow"><b>${esc(t)}</b><div class="mu trunc">${esc(n)}</div></div><span style="color:var(--ac);font-size:24px">＋</span></div>`).join('')
      || `<p class="mu">No match. ${list.length ? '' : 'The ticker list appears after the first update runs.'}</p>`;
  };
  const edit = async (fn, msg) => {
    try { await save('watchlist.json', cur => ({ tickers: fn(cur?.tickers || []) }), msg) } catch (err) { toast(err.message) }
    redraw();
  };
  sg.onclick = e => {
    const r = e.target.closest('[data-add]'); if (!r) return;
    const t = r.dataset.add, n = r.dataset.n;
    if (D['watchlist.json'].tickers.some(w => w.t === t)) return toast(t + ' is already on your list.');
    toast('Saving ' + t + '…');
    edit(l => l.some(w => w.t === t) ? l : [...l, { t, n }], 'Add ' + t);
  };
  listEl.onclick = e => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Remove?'; b.style.fontSize = '14px'; return }  // tap twice to confirm
    const t = b.dataset.del;
    edit(l => l.filter(w => w.t !== t), 'Remove ' + t);
  };
  dragList(listEl, order => {
    if (order.join() === D['watchlist.json'].tickers.map(w => w.t).join()) return;
    const pos = w => { const i = order.indexOf(w.t); return i < 0 ? order.length : i };
    edit(l => [...l].sort((x, y) => pos(x) - pos(y)), 'Reorder watchlist');
  });
}
// Touch-friendly drag (iOS Safari doesn't support HTML5 drag-and-drop)
function dragList(el, done) {
  let it = null;
  el.addEventListener('pointerdown', e => { const h = e.target.closest('.handle'); if (!h) return; it = h.closest('.row'); it.classList.add('drag'); h.setPointerCapture(e.pointerId) });
  el.addEventListener('pointermove', e => {
    if (!it) return; const o = document.elementFromPoint(e.clientX, e.clientY)?.closest('.row');
    if (o && o !== it && o.parentNode === el) { const b = o.getBoundingClientRect(); el.insertBefore(it, e.clientY < b.top + b.height / 2 ? o : o.nextSibling) }
  });
  const end = () => { if (!it) return; it.classList.remove('drag'); it = null; done([...el.querySelectorAll('.row')].map(r => r.dataset.t)) };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}

// ---------- Alerts history ----------
async function alerts() {
  await base();
  const all = D['alerts.json'], f = { tk: '', tier: '', sig: '', strong: false, days: '30', ...L.get('af', {}) };
  const opt = (k, v, l) => `<option value="${v}" ${f[k] === v ? 'selected' : ''}>${l}</option>`;
  const tickers = [...new Set(all.map(a => a.ticker))].sort();
  V().innerHTML = `<h1>Alerts</h1><p class="mu">Every alert ever sent. Nothing here is deleted.</p>
  <div class="card"><div class="grid">
    <div><label>Stock</label><select data-f="tk">${opt('tk', '', 'All')}${tickers.map(t => opt('tk', t, t)).join('')}</select></div>
    <div><label>Tier</label><select data-f="tier">${opt('tier', '', 'All')}${[1, 2, 3].map(t => opt('tier', String(t), 'Tier ' + t + '+')).join('')}</select></div>
    <div><label>Signal</label><select data-f="sig">${opt('sig', '', 'All')}${Object.entries(SIG).map(([k, l]) => opt('sig', k, l)).join('')}</select></div>
    <div><label>Period</label><select data-f="days">${[['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['365', '1 year'], ['', 'All time']].map(([v, l]) => opt('days', v, l)).join('')}</select></div>
  </div><button class="chip ${f.strong ? 'on' : ''}" id="fs" style="margin-top:10px">Strong only</button></div>
  <div class="card" id="al"></div>`;
  const draw = () => {
    const cut = f.days ? Date.now() - f.days * 864e5 : 0;
    const rows = all.filter(a => (!f.tk || a.ticker === f.tk) && (!f.tier || a.tier >= +f.tier) && (!f.sig || a.signal === f.sig)
      && (!f.strong || a.strong) && new Date(a.date).getTime() >= cut);
    $('#al').innerHTML = `<p class="mu">${rows.length} alert${rows.length === 1 ? '' : 's'}</p>` + rows.slice(0, 300).map(alertRow).join('');
    L.set('af', f);
  };
  V().querySelectorAll('[data-f]').forEach(s => s.onchange = () => { f[s.dataset.f] = s.value; draw() });
  $('#fs').onclick = e => { f.strong = !f.strong; e.target.classList.toggle('on', f.strong); draw() };
  draw();
}

// ---------- Settings ----------
async function settingsView() {
  await base();
  const s = settings(), c = cfg();
  V().innerHTML = `<h1>Settings</h1>
  <div class="card"><h2>Appearance</h2>
    ${Object.entries(SCHEMES).map(([k, [n, ac, bg]]) => `<button class="lrow srow" data-sch="${k}"><span class="sw" style="background:${bg};border-color:${ac}"><i style="background:${ac}"></i></span><span>${n}</span><span class="r" style="color:var(--ac);font-size:18px">${c.scheme === k ? '✓' : ''}</span></button>`).join('')}
    <label>Light or dark</label><div class="chips">${['auto', 'light', 'dark'].map(t => `<button class="chip ${c.theme === t ? 'on' : ''}" data-th="${t}">${t === 'auto' ? 'Match iPhone' : t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div></div>
  <div class="card"><h2>Alert rules</h2>
    <p class="mu">Thresholds are z-scores: how unusual today's gap is for this stock. −2 means twice as far below as it normally gets.</p>
    <div class="grid three">${[1, 2, 3].map(i => `<div><label>Tier ${i}</label><input type="number" step="0.1" inputmode="decimal" id="t${i}" value="${s.tiers[i - 1]}"></div>`).join('')}</div>
    <div class="grid"><div><label>Re-arm above</label><input type="number" step="0.1" inputmode="decimal" id="ra" value="${s.rearm}"></div>
    <div><label>Strong if RSI ≤</label><input type="number" step="1" inputmode="numeric" id="rs" value="${s.rsiStrong}"></div></div>
    <label>Signals that can alert</label>${Object.entries(SIG).map(([k, l]) => `<label style="display:flex;gap:10px;align-items:center;margin:6px 0;color:var(--tx)"><input type="checkbox" data-sig="${k}" ${s.signals.includes(k) ? 'checked' : ''} style="width:22px;min-height:22px">${l}</label>`).join('')}
    <label>Send a push for</label><select id="nm">${[['all', 'All tiers'], ['tier2', 'Tier 2 and deeper'], ['strong', 'Strong alerts only']].map(([v, l]) => `<option value="${v}" ${s.notify === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <button class="p" id="sv" style="margin-top:12px">Save alert rules</button></div>
  <div class="card"><h2>GitHub connection</h2><p class="mu">Lets the app save your watchlist and settings to your repo. Stored only on this phone.</p>
    <label>GitHub username</label><input id="ow" value="${esc(c.owner)}" autocapitalize="off">
    <label>Repository name</label><input id="rp" value="${esc(c.repo)}" autocapitalize="off">
    <label>Token</label><input id="tk" type="password" value="${esc(c.token)}" placeholder="github_pat_…" autocapitalize="off">
    <button class="p" id="sc" style="margin-top:12px">Save connection</button>
    <button id="run" style="width:100%;margin-top:8px">Run data update now</button></div>
  <div class="card"><h2>Notifications</h2><p class="mu">Install the free ntfy app, tap ＋ and subscribe to your private topic name (the same one saved as the NTFY_TOPIC secret in your repo). You'll get one summary each weekday evening when something is cheap.</p></div>`;
  V().querySelectorAll('[data-th]').forEach(b => b.onclick = () => { L.set('cfg', { ...L.get('cfg', {}), theme: b.dataset.th }); theme(); settingsView() });
  V().querySelectorAll('[data-sch]').forEach(b => b.onclick = () => { L.set('cfg', { ...L.get('cfg', {}), scheme: b.dataset.sch }); theme(); settingsView() });
  $('#sc').onclick = () => { L.set('cfg', { ...L.get('cfg', {}), owner: $('#ow').value.trim(), repo: $('#rp').value.trim(), token: $('#tk').value.trim() }); toast('Connection saved on this phone.') };
  $('#sv').onclick = async () => {
    const tiers = [1, 2, 3].map(i => parseFloat($('#t' + i).value)), rearm = parseFloat($('#ra').value), rsiStrong = parseFloat($('#rs').value);
    if (tiers.some(isNaN) || !(tiers[0] > tiers[1] && tiers[1] > tiers[2] && tiers[0] < 0)) return toast('Tiers must be negative and get deeper: e.g. −1.5, −2, −2.5.');
    if (isNaN(rearm) || rearm <= tiers[0]) return toast('Re-arm level must be above Tier 1 (e.g. −1.0).');
    const signals = [...V().querySelectorAll('[data-sig]:checked')].map(x => x.dataset.sig);
    try { const next = { tiers, rearm, rsiStrong, signals, notify: $('#nm').value }; await save('settings.json', () => next, 'Update alert settings') } catch (e) { toast(e.message) }
  };
  $('#run').onclick = async () => { try { await gh('actions/workflows/nightly.yml/dispatches', 'POST', { ref: 'main' }); toast('Update started. Refresh in ~2 minutes.') } catch (e) { toast(e.message) } };
}

// ---------- Bottom sheet (explanations open here so the page never jumps) ----------
function sheet(title, html) {
  document.querySelector('.sheet-bg')?.remove();
  const o = document.createElement('div'); o.className = 'sheet-bg';
  o.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="grab"></div><h2>${esc(title)}</h2>${html}<button class="p" style="margin-top:16px">Done</button></div>`;
  document.body.appendChild(o); document.body.classList.add('locked');
  requestAnimationFrame(() => o.classList.add('open'));
  const s = o.querySelector('.sheet'), close = () => { o.classList.remove('open'); document.body.classList.remove('locked'); setTimeout(() => o.remove(), 260) };
  o.onclick = e => { if (e.target === o || e.target.matches('button.p')) close() };
  let y0 = null, dy = 0;   // swipe down to close
  s.addEventListener('touchstart', e => { if (s.scrollTop <= 0) { y0 = e.touches[0].clientY; s.style.transition = 'none' } }, { passive: true });
  s.addEventListener('touchmove', e => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); s.style.transform = `translateY(${dy}px)` }, { passive: true });
  s.addEventListener('touchend', () => { if (y0 == null) return; s.style.transition = ''; s.style.transform = ''; y0 = null; if (dy > 90) close(); dy = 0 });
}

// ---------- Stock detail ----------
const LAD = [['ma20', '20-day avg'], ['ma30', '30-day avg'], ['ma50', '50-day avg'], ['ma100', '100-day avg'], ['ma200', '200-day avg'], ['hi52', '52-week high'], ['y1', '1-year avg price']];
const MA_STYLE = { 20: ['#a855f7', '2 3'], 30: ['#ec4899', '8 3 2 3'], 50: ['var(--mu)', ''], 100: ['#06b6d4', '10 4'], 200: ['var(--wa)', '6 4'] };
const PERIODS = { '1M': 21, '3M': 63, '6M': 126, '1Y': 252, '5Y': 1260 };
const WIN_NAMES = { '1M': '1 month', '3M': '3 months', '6M': '6 months', '1Y': '1 year', '5Y': '5 years' };
const lvlOf = (z, s) => z == null ? 0 : s.tiers.filter(t => z <= t).length;
const tierColor = l => l >= 2 ? 'var(--dn)' : l === 1 ? 'var(--wa)' : 'var(--mu)';
const rareText = p => p == null ? '' : `${p <= 10 ? 'Rare' : p <= 30 ? 'Uncommon' : 'Fairly normal'}: only ${p}% of days in the past 5 years were this low or lower.`;

function lineChart(a, mas, period) {
  const ch = a.chart, n0 = Math.max(0, ch.c.length - (PERIODS[period] || 252)), cut = k => (ch[k] || []).slice(n0);
  const c = cut('c'), d = cut('d'), lines = mas.map(m => [m, cut('m' + m)]);
  const vals = c.concat(...lines.map(l => l[1])).filter(v => v != null);
  const W = 340, H = 180, P = 4, mn = Math.min(...vals), mx = Math.max(...vals), n = c.length;
  const X = i => P + i * (W - 2 * P) / Math.max(1, n - 1), Y = v => H - P - (v - mn) / ((mx - mn) || 1) * (H - 2 * P);
  const path = arr => arr.map((v, i) => v == null ? '' : `${i && arr[i - 1] != null ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Price chart, ${period}">
    ${lines.map(([m, v]) => `<path d="${path(v)}" fill="none" stroke="${MA_STYLE[m][0]}" stroke-width="1.5" stroke-dasharray="${MA_STYLE[m][1]}"/>`).join('')}
    <path d="${path(c)}" fill="none" stroke="var(--ac)" stroke-width="2" stroke-linejoin="round"/></svg>
    <div class="legend"><span><i style="background:var(--ac)"></i>Price</span>${mas.map(m => `<span><i style="background:${MA_STYLE[m][0]}"></i>${m}-day</span>`).join('')}</div>
    <div class="legend" style="justify-content:space-between"><span>${esc(d[0])}</span><span>${usd(mn)} – ${usd(mx)}</span><span>${esc(d[n - 1])}</span></div>`;
}
function histogram(h, today, fmt, label) {
  const W = 340, H = 110, n = h.counts.length, top = Math.max(1, ...h.counts), bw = W / n, lo = h.edges[0], hi = h.edges[n];
  const tx = Math.max(1, Math.min(W - 1, (today - lo) / ((hi - lo) || 1) * W));
  return `<svg viewBox="0 0 ${W} ${H + 16}" role="img" aria-label="Histogram of ${esc(label)} with today marked">
    ${h.counts.map((c, i) => { const below = h.edges[i] < today; return `<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - c / top * H).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${(c / top * H).toFixed(1)}" rx="2" fill="${below ? 'var(--ac)' : 'var(--mu)'}" opacity="${below ? .75 : .3}"/>` }).join('')}
    <line x1="${tx}" x2="${tx}" y1="0" y2="${H}" stroke="var(--tx)" stroke-width="2"/>
    <text x="${tx}" y="${H + 13}" text-anchor="${tx < 70 ? 'start' : tx > W - 70 ? 'end' : 'middle'}" font-size="11" fill="var(--tx)">today ${fmt(today)}</text></svg>
    <div class="legend" style="justify-content:space-between"><span>${fmt(lo)}</span><span>${esc(label)}</span><span>${fmt(hi)}</span></div>
    <p class="mu" style="margin:6px 0 0">Colored bars are days that were lower than today. The smaller that colored area, the rarer today is.</p>`;
}
function zMeter(z, s) {
  const lo = -3.5, hi = 1.5, P = v => ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * 100).toFixed(1) + '%';
  return `<div class="bar">${s.tiers.map((t, i) => `<div class="mk" style="left:${P(t)};background:var(--mu);width:2px"><b class="bot mu">T${i + 1}</b></div>`).join('')}
    <div class="mk" style="left:${P(0)};background:var(--bd);width:2px"><b class="bot mu">0</b></div>
    <div class="mk" style="left:${P(z)};background:var(--ac);width:5px"><b class="top" style="color:var(--ac)">z ${f2(z)}</b></div></div>`;
}
const ladItem = (a, k) => k === 'y1' ? a.y1 : a.sig[k];
function ladder(a, s) {
  return `<div class="lrow head mu"><span>Compared with</span><span></span><span class="r">z</span><span class="r">≤ today</span></div>` +
    LAD.map(([k, l]) => { const g = ladItem(a, k); if (!g) return ''; const z = g.z ?? 0, lv = lvlOf(g.z, s), w = Math.min(50, Math.abs(z) / 3 * 50);
      return `<button class="lrow" data-lad="${k}"><span>${l}</span><span class="zt"><span class="zb" style="${z < 0 ? 'right' : 'left'}:50%;width:${w.toFixed(1)}%;background:${tierColor(lv)}"></span></span>
        <span class="r num" style="color:${tierColor(lv)}">${f2(g.z)}</span><span class="r num mu">${g.rarity ?? '–'}%</span></button>` }).join('');
}
function ladSheet(a, k, s) {
  const g = ladItem(a, k), name = LAD.find(x => x[0] === k)[1], lv = lvlOf(g.z, s), hi = k === 'hi52', y1 = k === 'y1';
  const calc = y1 ? `z = (price − 1-year average) ÷ 1-year std dev\n  = (${f2(a.price)} − ${f2(a.mean52)}) ÷ ${f2(a.std52)} = ${f2(g.z)}`
    : `${hi ? 'Drop from high' : 'Gap'} = (price − ${hi ? 'high' : 'average'}) ÷ ${hi ? 'high' : 'average'}\n  = (${f2(a.price)} − ${f2(g.ref)}) ÷ ${f2(g.ref)} = ${pc(g.gap)}\n\nz = (today's ${hi ? 'drop' : 'gap'} − usual ${hi ? 'drop' : 'gap'}) ÷ typical swing\n  = (${f2(g.gap)} − ${f2(g.gMean)}) ÷ ${f2(g.gStd)} = ${f2(g.z)}`;
  const what = y1 ? "How far today's price is from its own 1-year average, measured in standard deviations (the stock's typical distance from that average)."
    : hi ? 'How far the price has fallen from its highest close of the past year, compared with how far below its high it has usually been over the last 5 years.'
    : `How far the price is from its ${name} (the average close of the last ${k.slice(2)} trading days), compared with how far from it the price usually is over the past year.`;
  const status = lv ? `Tier ${lv} reading.${s.signals.includes(k) ? '' : " This one is for information and doesn't send alerts."}` : g.z != null && g.z <= s.rearm ? 'Below normal, but not at alert level.' : 'Within its normal range.';
  sheet(`${name}: z ${f2(g.z)}`, `<p>${what}</p>${zMeter(g.z ?? 0, s)}<p>${status}</p>
    ${y1 ? '' : `<div class="grid"><div class="stat"><span class="mu">${hi ? '52-week high' : name}</span><b>${usd(g.ref)}</b></div><div class="stat"><span class="mu">${hi ? 'Below high' : 'Gap'}</span><b class="${cls(g.gap)}">${pc(g.gap)}</b></div></div>`}
    <h3>Calculation</h3><div class="calc">${calc}</div>
    ${!y1 ? `<p class="mu">Usual ${hi ? 'drop' : 'gap'} and typical swing are the average and standard deviation over the last ${g.days} trading days.</p>` : ''}
    <h3>How rare is this?</h3><p>${rareText(g.rarity)}</p>
    ${histogram(g.hist, hi ? g.gap : g.z, hi ? pc : f2, hi ? 'drop from high, 5 years' : 'z-score, 5 years')}`);
}
function windowsCard(a) {
  return Object.entries(a.windows).map(([k, w]) => `<button class="lrow wrow" data-win="${k}"><span>${WIN_NAMES[k]}</span>
    <span class="wt"><i style="width:${((a.price - w.lo) / ((w.hi - w.lo) || 1) * 100).toFixed(1)}%"></i></span><span class="r num">${w.pct}%</span></button>`).join('');
}
function winSheet(a, k) {
  const w = a.windows[k];
  sheet(`Price percentile, ${WIN_NAMES[k]}`, `<p class="big">${w.pct}%</p>
    <p>Today's price (${usd(a.price)}) is higher than ${w.pct}% of closing prices in the last ${WIN_NAMES[k]}. Lower = cheaper compared with that period. A stock can be cheap for the year but still expensive compared with 5 years ago.</p>
    <h3>Calculation</h3><div class="calc">Percentile = days with a lower close ÷ all days\n  = ${w.below} ÷ ${w.n} = ${w.pct}%</div>
    <p class="mu">Range in this period: ${usd(w.lo)} to ${usd(w.hi)}. The bar shows where today sits in that range.</p>`);
}
function returnsCard(a, t) {
  const R = ['1W', '1M', '3M', '6M', 'YTD', '1Y'];
  return `<div class="lrow rrow head mu"><span>Period</span><span class="r">${esc(t)}</span><span class="r">S&amp;P 500</span><span class="r">Difference</span></div>` +
    R.filter(k => a.returns[k] != null).map(k => { const s = a.returns[k], m = a.spxReturns?.[k], d = m == null ? null : s - m;
      return `<div class="lrow rrow"><span>${k}</span><span class="r num ${cls(s)}">${pc(s)}</span><span class="r num ${cls(m)}">${pc(m)}</span><span class="r num ${cls(d)}">${pc(d)}</span></div>` }).join('');
}
function rareCard(a, k) {
  const z50 = a.sig.ma50;
  const H = {
    price: [histogram(a.priceHist, a.price, usd, 'closing price, past year'), `Today's price is higher than ${a.pctile}% of closes in the past year.`],
    z: [histogram(z50.hist, z50.z, f2, '50-day z-score, 5 years'), rareText(z50.rarity)],
    ret: [histogram(a.retHist, a.ret1d, pc, 'daily return, past year'), `Today's move of ${pc(a.ret1d)}: ${a.retRarity}% of days in the past year were this bad or worse.`],
    drop: [histogram(a.sig.hi52.hist, a.sig.hi52.gap, pc, 'drop from 52-week high, 5 years'), rareText(a.sig.hi52.rarity)] }[k];
  return `<p style="margin:4px 0 8px">${H[1]}</p>${H[0]}`;
}
function tiles(a, s) {
  return [
    ['RSI (14 day)', a.rsi ?? '–', `Compares the size of up days to down days over the last 14 trading days, on a 0 to 100 scale. Under 30 = oversold (sharp recent selling); over 70 = overbought. At or below ${s.rsiStrong}, alerts get the Strong badge.`, `RSI = 100 − 100 ÷ (1 + avg gain ÷ avg loss)\n    = ${a.rsi ?? '–'}`],
    ['Volatility (yearly)', (a.vol ?? '–') + '%', 'How much the stock typically swings over a year. Higher = a bumpier ride, so bigger dips are more normal for it.', `daily std dev × √252\n  = ${f2(a.dailyStd)}% × 15.87 = ${a.vol}%`],
    ['Typical up day', pc(a.avgUp), 'The average size of a day that closed higher, over the past year.', ''],
    ['Typical down day', pc(a.avgDn), 'The average size of a day that closed lower, over the past year. Compare it with the typical up day: if down days are bigger, drops tend to be sharp and rallies slow.', ''],
    ['Skewness', f2(a.skew), 'Whether big moves tend to be up or down. Negative = sudden drops are more common than sudden jumps. Near 0 = balanced.', ''],
    ['Kurtosis (excess)', f2(a.kurt), 'How often extreme days happen compared with a normal bell curve. Above 0 = more surprise days than "normal"; above 3 = very jumpy. High kurtosis means the rarity percentages matter more than z-scores alone.', '']];
}
async function stock(t) {
  await base();
  const s = settings(); let a;
  try { if (D['watchlist.json'].tickers.some(w => w.t === t) && !D['summary.json'].stocks?.[t]) throw 0;
    const r = await fetch(`data/stocks/${encodeURIComponent(t)}.json?v=${Date.now()}`); if (!r.ok) throw 0; a = await r.json() }
  catch { V().innerHTML = `<h1>${esc(t)}</h1><div class="card">No data yet for ${esc(t)}. It appears after the next update runs (Settings → Run data update now).</div>`; return }
  const pos = v => ((v - a.lo52) / ((a.hi52 - a.lo52) || 1) * 100).toFixed(1) + '%';
  const enabled = s.signals.filter(k => a.sig[k]), T = tiles(a, s);
  const mas = L.get('chartMA', [50, 200]), per = L.get('chartP', '1Y'), hsel = L.get('hsel', 'z');
  V().innerHTML = `<p style="margin:8px 0 0"><a href="#dash" style="color:var(--ac)">‹ Dashboard</a></p>
  <h1>${esc(t)}</h1><div class="mu">${esc(a.name)}</div>
  <p style="margin:6px 0 0"><span style="font-size:28px;font-weight:600" class="num">${usd(a.price)}</span>
  <span class="${cls(a.chg)} num"> ${a.chg > 0 ? '+' : ''}${f2(a.chg)} (${pc(a.chgPct)})</span></p>${asofNote(a.asof, a.updated)}

  <div class="card"><h2>${esc(a.label)} ${tierBadge(a.maxTier)}${strongBadge(a.strong && a.maxTier)}</h2>
    <div class="ctx"><b>${a.fired.length} of ${enabled.length}</b> alert signals are at alert level${a.fired.length ? ': ' + a.fired.map(k => SIG[k]).join(', ') : ''}.
    <div class="mu">${esc(a.labelDesc)}</div></div>${a.market ? `<p class="mu">${esc(a.market)}</p>` : ''}
    <details class="ex"><summary>How to read this</summary><p>The label counts how many of your alert signals are at alert level. Mild discount = only some of them. Broad discount = at least half (and 2 or more). Full discount = all of them (3 or more selected). The tier shows how deep the discount is. "Market-wide weakness" means the S&amp;P 500 is also below its 50-day average, so the whole market is down, not just this stock. Strong means RSI is ${s.rsiStrong} or lower: the drop happened fast. A discount is a prompt to look closer, not a signal to buy.</p></details></div>

  <div class="card"><h2>52-week range</h2>
    <div class="bar"><div class="fill" style="width:${pos(a.price)}"></div>
    <div class="mk" style="left:${pos(a.price)};background:var(--ac);width:5px"><b class="top" style="color:var(--ac);${parseFloat(pos(a.price)) < 18 ? 'left:0;transform:none' : parseFloat(pos(a.price)) > 82 ? 'left:auto;right:0;transform:none' : ''}">Now ${usd(a.price)}</b></div>
    <div class="mk" style="left:${pos(a.mean52)};background:var(--mu)"></div><div class="mk" style="left:${pos(a.median52)};background:var(--wa)"></div></div>
    <div class="ends"><span>Low ${usd(a.lo52)}</span><span>High ${usd(a.hi52)}</span></div>
    <div class="legend" style="margin-top:14px"><span><i style="background:var(--mu)"></i>Average ${usd(a.mean52)}</span><span><i style="background:var(--wa)"></i>Median ${usd(a.median52)}</span></div>
    <p>Today's price is higher than <b>${a.pctile}%</b> of closing prices over the past year.</p>
    <details class="ex"><summary>How this is calculated</summary><div class="calc">Percentile = days with a lower close ÷ all days\n  = ${a.windows['1Y'].below} ÷ ${a.windows['1Y'].n} = ${a.pctile}%</div>
    <p>The shaded part of the bar shows how far today's price is above the 52-week low. The average adds up every close and divides by the number of days. The median is the middle close when they're sorted, so one spike doesn't distort it.</p></details></div>

  <div class="card"><h2>Discount by time frame</h2><p class="mu" style="margin:2px 0 6px">z = how unusual today's gap is. "≤ today" = share of the past 5 years at or below this reading: smaller is rarer. Tap a row for the calculation.</p>${ladder(a, s)}</div>

  <div class="card"><h2>Price percentile by window</h2><p class="mu" style="margin:2px 0 6px">Share of closes below today's price. Lower = cheaper for that period.</p>${windowsCard(a)}</div>

  <div class="card"><h2>Price chart</h2>
    <div class="chips">${['1M', '3M', '6M', '1Y', '5Y'].map(p => `<button class="chip ${p === per ? 'on' : ''}" data-per="${p}">${p}</button>`).join('')}</div>
    <div class="chips">${[20, 30, 50, 100, 200].map(m => `<button class="chip ${mas.includes(m) ? 'on' : ''}" data-ma="${m}">${m}-day</button>`).join('')}</div>
    <div id="chart">${lineChart(a, mas, per)}</div>
    <details class="ex"><summary>How to read this</summary><p>Each moving average is the average close of the last N trading days, recalculated daily, so it smooths out noise. When the price line drops well below an average line, the stock is trading below its norm for that time frame. Shorter averages react quickly; the 200-day shows the long-term trend.</p></details></div>

  <div class="card"><h2>How rare is today?</h2>
    <div class="chips">${[['price', 'Price'], ['z', 'Z-score (50-day)'], ['ret', "Today's move"], ['drop', 'Drop from high']].map(([k, l]) => `<button class="chip ${k === hsel ? 'on' : ''}" data-h="${k}">${l}</button>`).join('')}</div>
    <div id="rh">${rareCard(a, hsel)}</div></div>

  <div class="card"><h2>Returns vs. S&amp;P 500</h2>${returnsCard(a, t)}
    <p class="mu">If the stock is down but the S&amp;P is down just as much, the discount is market-wide. A big negative difference means it's this stock specifically.</p></div>

  <div class="card"><h2>Statistics</h2><p class="mu" style="margin:2px 0 6px">Tap any box for an explanation.</p><div class="grid">
    ${T.map(([l, v], i) => `<button class="stat tap" data-tile="${i}"><span class="mu">${l}<span>ⓘ</span></span><b>${v}</b></button>`).join('')}</div></div>`;

  V().onclick = e => {
    const b = e.target.closest('[data-lad],[data-win],[data-tile],[data-ma],[data-per],[data-h]'); if (!b) return;
    const d = b.dataset;
    if (d.lad) ladSheet(a, d.lad, s);
    else if (d.win) winSheet(a, d.win);
    else if (d.tile) { const [l, v, ex, calc] = T[+d.tile]; sheet(l, `<p class="big">${v}</p><p>${ex}</p>${calc ? `<h3>Calculation</h3><div class="calc">${calc}</div>` : ''}`) }
    else if (d.h) { L.set('hsel', d.h); b.parentNode.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)); $('#rh').innerHTML = rareCard(a, d.h) }
    else {
      if (d.per) { L.set('chartP', d.per); b.parentNode.querySelectorAll('.chip').forEach(x => x.classList.toggle('on', x === b)) }
      if (d.ma) { const m = +d.ma, cur = L.get('chartMA', [50, 200]), next = cur.includes(m) ? cur.filter(x => x !== m) : [...cur, m].sort((x, y) => x - y); L.set('chartMA', next); b.classList.toggle('on', next.includes(m)) }
      $('#chart').innerHTML = lineChart(a, L.get('chartMA', [50, 200]), L.get('chartP', '1Y'));
    }
  };
}

// ---------- router ----------
const views = { dash, watch, alerts, settings: settingsView, stock };
async function route() {
  const [h, arg] = (location.hash.slice(1) || 'dash').split('/');
  V().onclick = null; document.querySelector('.sheet-bg')?.remove(); document.body.classList.remove('locked');
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.t === h));
  try { await (views[h] || dash)(decodeURIComponent(arg || '')) }
  catch (e) { V().innerHTML = `<div class="card">Couldn't load this page: ${esc(e.message || e)}. Pull down to refresh.</div>` }
  scrollTo(0, 0);
}
addEventListener('hashchange', route);
theme(); route();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});