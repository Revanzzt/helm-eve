// HELM (Heathen EVE Logistics & Markets) — Market: full item index, recorded prices, fees, page state, controls, search, landing, item page, hub comparison and all price charts.
// Files load in the order index.html lists them (core, market, appraisal … app) and share one global scope.

// ---------- full item index ----------
const CAT = new Map(ITEMS.map(i => [i.id, i.c]));
const IDX = { list: null, map: null, busy: false };
const ago = t => {
  if (!t) return 'never';
  const d = (Date.now() - t) / 864e5;
  return d < 1 / 24 ? 'just now' : d < 1 ? Math.round(d * 24) + 'h ago' : Math.round(d) + 'd ago';
};
function setIdx(raw) {
  IDX.list = raw
    .split('\n')
    .map(l => {
      const t = l.indexOf('\t');
      return { id: +l.slice(0, t), n: l.slice(t + 1) };
    })
    .filter(x => x.id && x.n);
  IDX.list.forEach(x => (x.l = x.n.toLowerCase()));
  IDX.map = new Map(IDX.list.map(x => [x.id, x.n]));
}
function idxNote() {
  const m = store.get('idxMeta', null);
  const t = IDX.busy
    ? 'Building the full item index from ESI — one-time, about 30 seconds. Search uses the built-in list until it finishes.'
    : IDX.list
      ? IDX.src === 'sde'
        ? `Item index: ${int(IDX.list.length)} market items from CCP's static data${IDX.rel ? ` (game data of ${IDX.rel})` : ''}. Search covers all of them.${IDX.rebuilt ? ` Rebuilt ${ago(IDX.rebuilt)}.` : ''}`
        : `Item index: ${int(IDX.list.length)} items traded in The Forge, updated ${ago(m && m.t)}. Search covers all of them.`
      : 'Item index not built yet — search uses the built-in list.';
  $('#idxNote').textContent = t;
  const hh = $('#idxHero');
  hh.hidden = !IDX.busy;
  hh.textContent = t;
}
async function namesFor(ids, out) {
  if (!ids.length) return;
  let r;
  try {
    r = await esi('/universe/names/', { method: 'POST', body: ids, ttl: 864e5 });
  } catch (e) {
    return;
  }
  if (r.notFound) {
    if (ids.length > 1) {
      const h = ids.length >> 1;
      await namesFor(ids.slice(0, h), out);
      await namesFor(ids.slice(h), out);
    }
    return;
  }
  (r.data || []).forEach(x => out.push(x));
}
async function buildIndex() {
  if (IDX.busy) return;
  IDX.busy = true;
  idxNote();
  const pr = $('#idxProg'),
    bar = pr.firstElementChild;
  pr.hidden = false;
  bar.style.width = '2%';
  try {
    let ids = [],
      pages = 1;
    for (let pg = 1; pg <= pages && pg <= 100; pg++) {
      const r = await esi(`/markets/10000002/types/?page=${pg}`, { ttl: 36e5 });
      if (r.notFound || !r.data || !r.data.length) break;
      ids = ids.concat(r.data);
      pages = r.pages || (r.data.length >= 1000 ? pg + 1 : pg);
      bar.style.width = 2 + (38 * pg) / Math.max(pages, pg) + '%';
    }
    ids = [...new Set(ids)];
    const out = [];
    for (let i = 0; i < ids.length; i += 1000) {
      await namesFor(ids.slice(i, i + 1000), out);
      bar.style.width = 40 + 60 * Math.min(1, (i + 1000) / ids.length) + '%';
    }
    if (!out.length) throw new Error('ESI returned no item names.');
    out.sort((a, b) => a.name.localeCompare(b.name));
    const raw = out.map(x => x.id + '\t' + String(x.name).replace(/[\t\n]/g, ' ')).join('\n');
    setIdx(raw);
    try {
      localStorage.setItem('emt.index', raw);
    } catch (e) {}
    store.set('idxMeta', { t: Date.now() });
  } catch (e) {
    err('Building the item index failed: ' + e.message + ' Search still works with the built-in list.');
  }
  IDX.busy = false;
  pr.hidden = true;
  idxNote();
}
async function initIndex() {
  try {
    const m = await sde('market');
    if (Array.isArray(m) && m.length) {
      setIdx(m.map(([id, n]) => id + '\t' + n).join('\n'));
      IDX.src = 'sde';
      idxNote();
      return;
    }
  } catch (e) {}
  initIndexEsi();
}
function initIndexEsi() {
  IDX.src = 'esi';
  let raw = null;
  try {
    raw = localStorage.getItem('emt.index');
  } catch (e) {}
  if (raw) setIdx(raw);
  const m = store.get('idxMeta', null);
  if (!raw || !m || Date.now() - m.t > 7 * 864e5) buildIndex();
  else idxNote();
}
// The static-data index reloads in a blink, so the button says what it's doing and what it got.
$('#idxRebuild').onclick = async () => {
  if (IDX.src === 'sde') {
    const b = $('#idxRebuild'),
      t0 = Date.now();
    b.disabled = true;
    b.textContent = 'Rebuilding…';
    delete SDE.p.market;
    delete SDE.p.meta;
    try {
      await initIndex();
      const m = await sde('meta').catch(() => null),
        d = m && m.source && Date.parse(m.source.releaseDate);
      IDX.rel = d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      IDX.rebuilt = Date.now();
    } catch (e) {
      err('Rebuilding the item index failed: ' + e.message);
    }
    await sleep(Math.max(0, 600 - (Date.now() - t0))); // long enough to see it happen
    b.disabled = false;
    b.textContent = 'Rebuild item index';
    idxNote();
    return;
  }
  cache.forEach((v, k) => {
    if (k.includes('/types/?page')) cache.delete(k);
  });
  buildIndex();
};

// ---------- recorded price history (this browser only) ----------
const SNAP_MAX = 2000,
  snapK = (hk, id) => 'snap.' + hk + '.' + id;
function record(h, id, b) {
  if (!b || (b.sell == null && b.buy == null)) return;
  const k = snapK(h.k, id),
    a = store.get(k, []),
    t = Math.round(Date.now() / 6e4);
  if (a.length && t - a[a.length - 1][0] < 4) return;
  a.push([t, b.sell, b.buy]);
  if (a.length > SNAP_MAX) a.splice(0, a.length - SNAP_MAX);
  if (!store.set(k, a)) {
    a.splice(0, Math.ceil(a.length / 2));
    store.set(k, a);
  } // storage full: keep the newer half
}
const isWatched = id => store.get('watch', []).some(w => w.id === id);
function spark(hk, id) {
  const a = store.get(snapK(hk, id), []),
    now = Date.now() / 6e4,
    p = a.filter(s => s[0] >= now - 1440 && s[1] != null);
  if (p.length < 2) return { svg: '<span class="mute">—</span>', ch: null };
  const W = 54,
    H = 20,
    t0 = p[0][0],
    t1 = p[p.length - 1][0],
    v = p.map(s => s[1]),
    lo = Math.min(...v),
    hi = Math.max(...v);
  const pts = p
    .map(
      s =>
        `${(((s[0] - t0) / Math.max(t1 - t0, 1)) * W).toFixed(1)},${(hi === lo ? H / 2 : H - 2 - ((s[1] - lo) / (hi - lo)) * (H - 4)).toFixed(1)}`
    )
    .join(' ');
  const ch = v[v.length - 1] / v[0] - 1;
  return {
    svg: `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="vertical-align:middle"><polyline points="${pts}" fill="none" stroke="${ch >= 0 ? '#5cc493' : '#e8795f'}" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
    ch,
  };
}
function snapKeys() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('emt.snap.')) out.push(k);
    }
  } catch (e) {}
  return out;
}
function snapNote() {
  const ks = snapKeys();
  let n = 0;
  ks.forEach(k => {
    try {
      n += JSON.parse(localStorage.getItem(k)).length;
    } catch (e) {}
  });
  const cb = $('#snapClear');
  cb.disabled = !ks.length;
  if (!clearArm) cb.textContent = ks.length ? 'Clear recorded prices' : 'No recorded prices';
  cb.title = ks.length ? '' : 'Nothing to clear yet: prices are recorded for watchlist items while this page is open.';
  $('#snapNote').textContent = ks.length
    ? `Recorded prices: ${int(n)} snapshots across ${ks.length} item–hub pairs. Recording runs every 5 minutes while this page is open, for watchlist items.`
    : 'Recorded prices: none yet. Watch items and keep this page open to start recording every 5 minutes.';
}
let clearArm = 0;
$('#snapClear').onclick = () => {
  const b = $('#snapClear');
  if (Date.now() - clearArm > 4000) {
    clearArm = Date.now();
    b.textContent = 'Click again to clear';
    setTimeout(() => {
      clearArm = 0;
      snapNote();
    }, 4000);
    return;
  }
  let n = 0;
  const ks = snapKeys();
  ks.forEach(k => {
    try {
      n += JSON.parse(localStorage.getItem(k) || '[]').length;
      localStorage.removeItem(k);
    } catch (e) {}
  });
  clearArm = 0;
  snapNote();
  $('#snapNote').textContent =
    `Cleared ${int(n)} recorded price${n === 1 ? '' : 's'} for ${int(ks.length)} item–hub pair${ks.length === 1 ? '' : 's'}. Recording starts again for watchlist items while this page is open.`;
  renderWatch(false);
  drawChart();
};

// ---------- fees ----------
// man: the user has typed their own values, so a pilot sync no longer overwrites them (see feeSrc)
const FEES_DEF = { acc: 4, br: 4, abr: 0, fs: 0, cs: 0, ov: '', man: false };
let FS = Object.assign({}, FEES_DEF, store.get('fees', {}));
// Fees at a hub. Broker fee depends on your standing with the station owner's faction and corporation, so for
// a hub other than the selected one it uses that hub's owner standings when known (HSTAND, filled on sync).
function fees(h) {
  const st = 0.075 * (1 - 0.11 * FS.acc);
  const sd = h && h.k !== state.hub && !FS.man && typeof HSTAND !== 'undefined' ? HSTAND.get(h.k) : null,
    fs = sd ? sd.fs : +FS.fs || 0,
    cs = sd ? sd.cs : +FS.cs || 0;
  // NPC station broker fee: 3% base, never below CCP's 1% floor
  const auto = Math.max(1, 3 - 0.3 * FS.br - 0.03 * fs - 0.02 * cs) / 100;
  const ov = FS.ov === '' || FS.ov == null || isNaN(+FS.ov) ? null : +FS.ov / 100;
  return { st, bf: ov ?? auto };
}
// Buy now, sell now at one place: pay the cheapest sell order, get the highest buy order less sales tax. At one
// station this is a loss whenever the book is normal (cheapest sell above highest buy) — that's the honest answer.
const flipNow = (buy, sell, h) => {
  if (!buy || !sell) return { net: null, p: null };
  const net = buy * (1 - fees(h).st) - sell;
  return { net, p: net / sell };
};
// A top buy order under a quarter of the cheapest sell order is a lowball bid (11,970 ISK for a Caracal) that no one
// fills, so a place-orders margin built on it means nothing.
const LOWBALL = 0.25;
const lowball = (buy, sell) => !!(buy && sell && buy < sell * LOWBALL);
// Placing orders instead: your buy order at the top buy price, your sell order at the lowest sell, both with broker
// fees, sales tax on the sale — what station traders earn if both orders fill.
const netMargin = (buy, sell, h) => {
  if (!buy || !sell) return { net: null, p: null };
  const f = fees(h),
    cost = buy * (1 + f.bf),
    net = sell * (1 - f.bf - f.st) - cost;
  return { net, p: net / cost };
};
['fAcc', 'fBr', 'fAbr'].forEach(
  id =>
    ($('#' + id).innerHTML = [0, 1, 2, 3, 4, 5]
      .map(l => `<option value="${l}">Level ${['0', 'I', 'II', 'III', 'IV', 'V'][l]}</option>`)
      .join(''))
);
function showFees() {
  $('#fAbr').value = FS.abr;
  $('#fAcc').value = FS.acc;
  $('#fBr').value = FS.br;
  $('#fFs').value = FS.fs;
  $('#fCs').value = FS.cs;
  $('#fOv').value = FS.ov;
  const f = fees();
  $('#fSt').textContent = (f.st * 100).toFixed(2) + '%';
  $('#fBf').textContent = (f.bf * 100).toFixed(2) + '%';
}
// A change from the user (not from a sync) switches to their own values; the override % is separate.
function onFees(e) {
  const man = FS.man || !!(e && e.target && e.target.id !== 'fOv');
  FS = {
    man,
    acc: +$('#fAcc').value,
    br: +$('#fBr').value,
    abr: +$('#fAbr').value,
    fs: Math.max(-10, Math.min(10, +$('#fFs').value || 0)),
    cs: Math.max(-10, Math.min(10, +$('#fCs').value || 0)),
    ov: $('#fOv').value.trim(),
  };
  store.set('fees', FS);
  const f = fees();
  $('#fSt').textContent = (f.st * 100).toFixed(2) + '%';
  $('#fBf').textContent = (f.bf * 100).toFixed(2) + '%';
  if (state.orders) renderOrders();
  paintHubs();
  renderScan();
  renderHelper();
  renderOre();
  if (AP.rows) renderAp();
  feeSrc();
}
// Where the Fees & skills values come from: the logged-in character's skills and standings, or the user.
const LVL = ['0', 'I', 'II', 'III', 'IV', 'V'];
function feeSrc() {
  const el = $('#fSrc'),
    c = typeof activeChar === 'function' ? activeChar() : null,
    api = typeof PILOT !== 'undefined' && PILOT.feeApi && c && PILOT.feeApi.id === c.id ? PILOT.feeApi : null;
  if (!el) return;
  if (!c) {
    el.textContent = 'Set by hand. Log in under My pilot to fill these from your character.';
    return;
  }
  if (!hasScope(c, 'esi-skills.read_skills.v1') && !api) {
    el.textContent = `Set by hand — ${c.name}'s login doesn't include skills access. Log in again under My pilot to allow it.`;
    return;
  }
  if (!api) {
    el.textContent = PILOT.busy
      ? `Loading ${c.name}'s skills…`
      : `Press Sync under My pilot to load ${c.name}'s skills.`;
    return;
  }
  const has = `Accounting ${LVL[api.acc]}, Broker Relations ${LVL[api.br]}, Advanced Broker Relations ${LVL[api.abr]}`;
  el.innerHTML = FS.man
    ? `Your own values. ${esc(c.name)} has ${has}. <button type="button" class="btn sm" id="fUseApi">Use ${esc(c.name)}'s skills</button>`
    : `From ${esc(c.name)}'s skills${PILOT.standApi ? ' and standings' : ''}: ${has}. Changing a value switches to your own.`;
}
$('#fSrc').addEventListener('click', e => {
  if (e.target.id !== 'fUseApi') return;
  FS.man = false;
  Object.assign(FS, { acc: PILOT.feeApi.acc, br: PILOT.feeApi.br, abr: PILOT.feeApi.abr }, PILOT.standApi || {});
  store.set('fees', FS);
  showFees();
  onFees();
});
['fAcc', 'fBr', 'fAbr', 'fFs', 'fCs', 'fOv'].forEach(id => $('#' + id).addEventListener('input', onFees));

// ---------- state ----------
const state = {
  type: null,
  info: null,
  hub: store.get('hub', 'jita'),
  scope: store.get('scope', 'station'),
  range: store.get('range', 90),
  hist: [],
  orders: null,
  hubRes: {},
  view: 'home',
};
let tok = 0;
const hub = () => HUBS.find(h => h.k === state.hub) || HUBS[0];
const inScope = (o, h) => state.scope === 'region' || o.location_id === h.s;
// Walk an order book for qty units: sell orders cheapest first, or buy orders highest first. A buy order whose
// minimum quantity is more than you can still sell into it is skipped, since EVE won't fill it.
function walkBook(list, qty) {
  let left = qty,
    gross = 0,
    last = null;
  for (const o of list || []) {
    if (left <= 0) break;
    const n = Math.min(left, o.volume_remain);
    if (o.is_buy_order && (o.min_volume || 1) > n) continue;
    gross += n * o.price;
    left -= n;
    last = o.price;
  }
  const units = qty - left;
  return { units, gross, avg: units ? gross / units : null, last, short: left > 0 };
}
// What an item has really traded at: medians of CCP's daily lowest / highest / average over the last two weeks of
// trading. Used to spot orders priced far from any real trade (a 1 ISK bid on a skill injector never fills).
const median = a => {
  const s = a.filter(x => x > 0).sort((x, y) => x - y);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
function tradedBand(hist) {
  const d = (hist || []).filter(p => p.volume > 0).slice(-14);
  if (d.length < 3) return null;
  return { lo: median(d.map(p => p.lowest)), hi: median(d.map(p => p.highest)), avg: median(d.map(p => p.average)) };
}
const best = (orders, h, stationOnly) => {
  const f = orders.filter(o => o._g || (stationOnly ? o.location_id === h.s : inScope(o, h)));
  const s = f.filter(o => !o.is_buy_order).sort((a, b) => a.price - b.price),
    b = f.filter(o => o.is_buy_order).sort((a, b) => b.price - a.price);
  return {
    sell: s.length ? s[0].price : null,
    buy: b.length ? b[0].price : null,
    sv: s.reduce((a, o) => a + o.volume_remain, 0),
    bv: b.reduce((a, o) => a + o.volume_remain, 0),
    s,
    b,
  };
};
function err(m) {
  const e = $('#err');
  e.hidden = !m;
  e.textContent = m || '';
}
function view(v) {
  state.view = v;
  countView(v);
  ['home', 'item', 'appraise', 'scan', 'mine', 'intel', 'ore', 'industry', 'pi', 'buyback', 'pilot'].forEach(
    x => ($('#v-' + x).hidden = x !== v)
  );
  document
    .querySelectorAll('.tabs a')
    .forEach(a => a.toggleAttribute('aria-current', a.dataset.v === (v === 'home' || v === 'item' ? 'market' : v)));
  document.querySelectorAll('.tabs a[aria-current]').forEach(a => a.setAttribute('aria-current', 'page'));
  {
    const t = document.querySelector('.tabs a[aria-current]'),
      n = t && t.parentElement;
    if (n && n.scrollWidth > n.clientWidth)
      n.scrollLeft = t.offsetLeft - n.offsetLeft - (n.clientWidth - t.offsetWidth) / 2;
  }
  if (v !== 'item')
    document.title = {
      home: 'HELM — Heathen EVE Logistics & Markets',
      appraise: 'Appraisal · HELM',
      scan: 'Scanner · HELM',
      mine: 'Mining · HELM',
      intel: 'Nearby kills · HELM',
      ore: 'Ore seller · HELM',
      industry: 'Industry · HELM',
      pi: 'Planetary Industry · HELM',
      buyback: 'Corp buyback · HELM',
      pilot: 'My pilot · HELM',
    }[v];
  if (v === 'pilot') renderPilotView();
  if (v === 'industry') openIndustry();
  if (v === 'pi') openPi();
  if (v === 'mine') openMine();
  if (v === 'intel') openIntel();
  if (v === 'home' && typeof openHome === 'function') openHome();
  if (v === 'item') requestAnimationFrame(drawChart);
}

// ---------- controls ----------
store.get('customHubs', []).forEach(h => {
  if (!HUBS.some(x => x.k === h.k)) HUBS.push(h);
});
if (!HUBS.some(h => h.k === state.hub)) state.hub = 'jita';
function renderHubSelect() {
  $('#hub').innerHTML =
    HUBS.map(
      h =>
        `<option value="${esc(h.k)}">${esc(h.n)} · ${esc(h.rn)}${h.struct ? ' (structure)' : h.npc ? ' (station)' : ''}</option>`
    ).join('') + '<option value="__add">＋ Add a market (NPC station or structure)…</option>';
  $('#hub').value = state.hub;
}
renderHubSelect();
$('#hub').addEventListener('change', e => {
  if (e.target.value === '__add') {
    e.target.value = state.hub;
    openSM();
    return;
  }
  state.hub = e.target.value;
  store.set('hub', state.hub);
  applyStandings();
  if (state.type) loadMarket();
  renderWatch(true);
  apHubNote();
});
function setScope(s) {
  state.scope = s;
  store.set('scope', s);
  $('#scStation').setAttribute('aria-pressed', s === 'station');
  $('#scRegion').setAttribute('aria-pressed', s === 'region');
  if (state.type && state.orders) renderOrders();
  renderWatch(false);
}
$('#scStation').onclick = () => setScope('station');
$('#scRegion').onclick = () => setScope('region');
document.querySelectorAll('#ranges button').forEach(b => {
  b.setAttribute('aria-pressed', +b.dataset.r === state.range);
  b.onclick = () => {
    state.range = +b.dataset.r;
    store.set('range', state.range);
    document.querySelectorAll('#ranges button').forEach(x => x.setAttribute('aria-pressed', x === b));
    drawChart();
  };
});
$('#cargo').value = store.get('cargo', 60000);
$('#cargo').addEventListener('input', () => {
  store.set('cargo', +$('#cargo').value || 0);
  paintHubs();
});

// ---------- search ----------
const q = $('#q'),
  dd = $('#dd');
let sel = 0,
  opts = [];
function suggest() {
  const v = q.value.trim(),
    lv = v.toLowerCase();
  if (!v) {
    ddClose();
    return;
  }
  const src = IDX.list ? IDX.list.concat(ITEMS.filter(i => !IDX.map.has(i.id))) : ITEMS,
    m = [];
  for (const i of src) {
    const l = i.l || (i.l = i.n.toLowerCase());
    if (l.includes(lv)) m.push(i);
  }
  const rank = i =>
    i.l === lv ? 0 : i.l.startsWith(lv) ? 1 : (' ' + i.l).includes(' ' + lv) || i.l.includes('-' + lv) ? 2 : 3;
  m.sort(
    (a, b) => rank(a) - rank(b) || CAT.has(b.id) - CAT.has(a.id) || a.n.length - b.n.length || (a.n < b.n ? -1 : 1)
  );
  opts = m.slice(0, 12).map(i => ({ id: i.id, n: i.n, c: CAT.get(i.id) || '' }));
  if (/^\d+$/.test(v)) opts.unshift({ id: +v, n: `Open type ID ${v}`, c: 'Type ID' });
  else if (!m.some(i => i.l === lv)) opts.push({ look: v, n: `Look up “${v}” by exact name`, c: 'ESI' });
  sel = 0;
  dd.innerHTML = opts
    .map(
      (o, i) =>
        `<button type="button" role="option" id="ddo${i}" tabindex="-1" data-i="${i}" aria-selected="${i === sel}">${o.id && !o.look ? `<img src="${IMG(o.id)}" alt="">` : '<img alt="" style="visibility:hidden">'}<span>${esc(o.n)}</span><small>${esc(o.c)}</small></button>`
    )
    .join('');
  dd.hidden = false;
  q.setAttribute('aria-expanded', 'true');
  q.setAttribute('aria-activedescendant', 'ddo0');
}
const ddClose = () => {
  dd.hidden = true;
  q.setAttribute('aria-expanded', 'false');
  q.removeAttribute('aria-activedescendant');
};
function pick(i) {
  const o = opts[i];
  if (!o) return;
  ddClose();
  q.blur();
  if (o.look) {
    err('');
    resolveNames([o.look])
      .then(m => {
        const t = m.get(o.look.toLowerCase());
        if (t) {
          q.value = t.name;
          go(t.id);
        } else err(`No market item is named “${o.look}”. Names must match the game exactly.`);
      })
      .catch(e => err(e.message));
  } else {
    q.value = o.c === 'Type ID' ? '' : o.n;
    go(o.id);
  }
}
const go = id => {
  if (location.hash === '#' + id) route();
  else location.hash = id;
};
q.addEventListener('input', suggest);
q.addEventListener('focus', suggest);
q.addEventListener('keydown', e => {
  if (dd.hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
    dd.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-selected', i === sel));
    q.setAttribute('aria-activedescendant', 'ddo' + sel);
    dd.children[sel]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    pick(sel);
  } else if (e.key === 'Escape') {
    ddClose();
  }
});
dd.addEventListener('mousedown', e => {
  const b = e.target.closest('button');
  if (b) {
    e.preventDefault();
    pick(+b.dataset.i);
  }
});
q.addEventListener('blur', () => setTimeout(ddClose, 120));

// ---------- landing ----------
const nameOf = id => ITEMS.find(i => i.id === id)?.n || IDX.map?.get(id) || 'Type ' + id;
const chip = (id, n) => `<a class="chip" href="#${id}"><img src="${IMG(id)}" alt="">${esc(n)}</a>`;
function renderLanding() {
  $('#popular').innerHTML = POPULAR.map(id => chip(id, nameOf(id))).join('');
  const rec = store.get('recent', []);
  $('#recentWrap').hidden = !rec.length;
  $('#recent').innerHTML = rec.map(r => chip(r.id, r.n)).join('');
}

// ---------- item ----------
async function openType(id) {
  const my = ++tok;
  err('');
  state.type = id;
  state.info = null;
  state.hist = [];
  state.orders = null;
  state.hubRes = {};
  view('item');
  $('#iIcon').src = IMG(id);
  $('#iName').textContent = nameOf(id).startsWith('Type ') ? 'Loading…' : nameOf(id);
  $('#iMeta').textContent = '';
  $('#stats').innerHTML = '';
  $('#sellT').innerHTML = $('#buyT').innerHTML = `<tr><td colspan="4" class="empty">Loading…</td></tr>`;
  paintHubs();
  updWatchBtn();
  drawChart();
  if (typeof mfItemLink === 'function') mfItemLink(id);
  window.scrollTo({ top: 0 });
  $('#alertForm').hidden = true;
  $('#ohOut').innerHTML = '';
  renderAlerts();
  let info;
  try {
    info = await typeInfo(id);
  } catch (e) {
    if (my === tok) {
      err(e.message);
      $('#iName').textContent = 'Unknown item';
    }
    return;
  }
  if (my !== tok) return;
  state.info = info;
  $('#iName').textContent = info.name;
  document.title = info.name + ' · HELM';
  const vol = +(info.packaged_volume || info.volume || 0);
  volCache.set(id, vol);
  const g = await groupName(info.group_id);
  if (my !== tok) return;
  $('#iMeta').textContent = [
    g,
    `Type ID ${id}`,
    vol
      ? `${vol.toLocaleString('en-US')} m³${info.packaged_volume && info.packaged_volume !== info.volume ? ' packaged' : ''}`
      : '',
    info.market_group_id ? '' : 'Not sold on the market',
  ]
    .filter(Boolean)
    .join(' · ');
  const rec = store.get('recent', []).filter(r => r.id !== id);
  rec.unshift({ id, n: info.name });
  store.set('recent', rec.slice(0, 10));
  updWatchBtn();
  paintHubs();
  loadMarket();
}
async function loadMarket() {
  const my = tok,
    h = hub(),
    id = state.type;
  err('');
  loadHelper();
  try {
    const [hist, orders] = await Promise.all([getHistory(h.r, id), getOrders(h.r, id)]);
    if (my !== tok || h !== hub()) return;
    state.hist = hist;
    state.orders = orders;
    if (isWatched(id)) record(h, id, best(orders, h, true));
    renderOrders();
    drawChart();
    drawDepth();
  } catch (e) {
    if (my === tok) err(e.message);
  }
  loadHubs(my);
}
function renderOrders() {
  const h = hub(),
    b = best(state.orders || [], h),
    hist = state.hist;
  setTimeout(drawDepth, 0);
  setTimeout(renderRepCard, 0);
  const last = hist[hist.length - 1],
    l30 = hist.slice(-30),
    l7 = hist.slice(-7);
  const avg = a => (a.length ? a.reduce((s, p) => s + p.average, 0) / a.length : null);
  const avgV = a => (a.length ? a.reduce((s, p) => s + p.volume, 0) / a.length : null);
  const ch = n => {
    const a = hist.length > n ? hist[hist.length - 1 - n].average : null;
    return last && a ? last.average / a - 1 : null;
  };
  const spread = b.sell && b.buy ? (b.sell - b.buy) / b.sell : null;
  const nm = netMargin(b.buy, b.sell),
    fl = flipNow(b.buy, b.sell);
  const scopeL = isGlobal(state.type)
    ? 'Global PLEX market'
    : state.scope === 'station'
      ? h.struct
        ? h.n
        : h.n + ' station'
      : h.rn;
  const cell = (cls, lab, val, sub) =>
    `<div class="stat ${cls}"><span>${lab}</span><b title="${val.t || ''}">${val.v}</b>${sub || ''}</div>`;
  const dlt = v => (v == null ? '' : `<i class="${v >= 0 ? 'up' : 'dn'}">${pct(v)}</i>`);
  $('#stats').innerHTML = [
    cell(
      'sell',
      'Best sell · ' + esc(scopeL),
      { v: short(b.sell) + ' ISK', t: isk(b.sell) + ' ISK' },
      `<i class="mute">${int(b.sv)} units listed</i>`
    ),
    cell(
      'buy',
      'Best buy · ' + esc(scopeL),
      { v: short(b.buy) + ' ISK', t: isk(b.buy) + ' ISK' },
      `<i class="mute">${int(b.bv)} units wanted</i>`
    ),
    cell(
      fl.net == null ? '' : fl.net > 0 ? 'pos' : 'neg',
      'Buy now, sell now',
      {
        v: fl.net == null ? '—' : (fl.net > 0 ? '+' : '') + short(fl.net) + ' ISK',
        t: `Buy from the cheapest sell order (${isk(b.sell)}), sell into the highest buy order (${isk(b.buy)}) less sales tax: ${isk(fl.net)} ISK per unit`,
      },
      fl.p == null
        ? ''
        : `<i class="${fl.p > 0 ? 'up' : 'dn'}">${pct(fl.p)}</i> <i class="mute">per unit after sales tax</i><br>${lowball(b.buy, b.sell) ? `<i class="mute">The top buy order is a lowball bid under a quarter of the cheapest sell order, so placing orders has no real margin here either.</i>` : `<i class="mute" title="Your own buy order at the top buy price and sell order at the lowest sell price, after broker fees and sales tax, if both fill">If you place orders instead: ${nm.net > 0 ? '+' : ''}${short(nm.net)} (${pct(nm.p)}), waiting for fills · ${(spread * 100).toFixed(1)}% gross spread</i>`}`
    ),
    cell(
      '',
      'Last day average',
      { v: last ? short(last.average) + ' ISK' : '—', t: last ? isk(last.average) + ' ISK' : '' },
      last ? `<i class="mute">${esc(last.date)}</i> ${dlt(ch(1))}` : ''
    ),
    cell(
      '',
      '30-day average',
      { v: short(avg(l30)) + ' ISK', t: isk(avg(l30)) },
      `<i class="mute">7d</i> ${dlt(ch(7))} <i class="mute">30d</i> ${dlt(ch(30))}`
    ),
    cell(
      '',
      'Daily volume',
      { v: last ? int(last.volume) : '—' },
      `<i class="mute">7d avg ${short(Math.round(avgV(l7)))} · 30d avg ${short(Math.round(avgV(l30)))}</i>`
    ),
  ].join('');
  const now = Date.now();
  const exp = o => {
    const d = (Date.parse(o.issued) + o.duration * 864e5 - now) / 864e5;
    return d < 1 ? Math.max(0, Math.round(d * 24)) + 'h' : Math.floor(d) + 'd';
  };
  const rng = r =>
    r === 'station'
      ? 'Station'
      : r === 'solarsystem'
        ? 'System'
        : r === 'region'
          ? 'Region'
          : +r === 1
            ? '1 jump'
            : r + ' jumps';
  const rows = (list, isBuy) => {
    if (!list.length)
      return `<tr><td colspan="4" class="empty">No ${isBuy ? 'buy' : 'sell'} orders in ${esc(scopeL)}</td></tr>`;
    return list
      .slice(0, 60)
      .map(
        (o, i) =>
          `<tr class="${i === 0 ? 'best' : ''}"><td class="num p">${isk(o.price)}</td><td class="num">${int(o.volume_remain)}</td><td class="loc">${o._g ? 'Global PLEX market' : `${isBuy ? `${rng(o.range)} · ` : ''}<span data-loc="${o.location_id}"></span>${wpBtn([o.location_id], "this order's station as your destination")}`}</td><td class="num mute">${exp(o)}</td></tr>`
      )
      .join('');
  };
  $('#sellT').innerHTML = rows(b.s, false);
  $('#buyT').innerHTML = rows(b.b, true);
  $('#sellSum').textContent = `${b.s.length} orders${b.s.length > 60 ? ' · top 60 shown' : ''}`;
  $('#buySum').textContent = `${b.b.length} orders${b.b.length > 60 ? ' · top 60 shown' : ''}`;
  resolveLocs([...b.s.slice(0, 60), ...b.b.slice(0, 60)].map(o => o.location_id));
  renderHelper();
}
async function loadHubs(my) {
  const id = state.type;
  state.hubRes = {};
  paintHubs();
  await Promise.all(
    HUBS.map(async h => {
      try {
        const o = await getOrders(h.r, id);
        if (my !== tok) return;
        state.hubRes[h.k] = best(o, h, true);
        if (isWatched(id)) record(h, id, state.hubRes[h.k]);
      } catch (e) {
        state.hubRes[h.k] = { e: 1 };
      }
      if (my === tok) paintHubs();
    })
  );
}
// Walk A's sell orders (cheapest first) against B's buy orders (highest first) until the trade stops paying or cargo is full.
function haul(A, B, cap, vol, st) {
  const s = A.s,
    b = B.b,
    maxU = vol > 0 ? Math.floor(cap / vol) : Infinity;
  let i = 0,
    j = 0,
    qa = s[0]?.volume_remain || 0,
    qb = b[0]?.volume_remain || 0,
    units = 0,
    cost = 0,
    rev = 0;
  // units you could still deliver into buy order j: cargo left, its remaining volume, and supply cheaper than it pays
  const canDeliver = pb => {
    let t = qa;
    for (let k = i + 1; k < s.length && s[k].price < pb; k++) t += s[k].volume_remain;
    return Math.min(t, qb, maxU - units);
  };
  let okJ = -1;
  while (i < s.length && j < b.length && units < maxU) {
    const ps = s[i].price,
      pb = b[j].price * (1 - st);
    if (pb <= ps) break;
    if (okJ !== j) {
      if ((b[j].min_volume || 1) > canDeliver(pb)) {
        j++;
        qb = b[j]?.volume_remain || 0;
        continue;
      }
      okJ = j;
    }
    const n = Math.min(qa, qb, maxU - units);
    units += n;
    cost += n * ps;
    rev += n * pb;
    qa -= n;
    qb -= n;
    if (!qa) {
      i++;
      qa = s[i]?.volume_remain || 0;
    }
    if (!qb) {
      j++;
      qb = b[j]?.volume_remain || 0;
    }
  }
  return { units, cost, rev, profit: rev - cost, m3: units * vol, full: units >= maxU };
}
function paintHubs() {
  const res = state.hubRes,
    f = fees();
  const done = HUBS.filter(h => res[h.k] && !res[h.k].e);
  const lo = done.filter(h => res[h.k].sell != null).sort((a, b) => res[a.k].sell - res[b.k].sell)[0];
  const hi = done.filter(h => res[h.k].buy != null).sort((a, b) => res[b.k].buy - res[a.k].buy)[0];
  $('#hubT').innerHTML = HUBS.map(h => {
    const r = res[h.k];
    if (!r) return `<tr><td class="n">${esc(h.n)}</td><td colspan="7" class="mute">Loading…</td></tr>`;
    if (r.e) return `<tr><td class="n">${esc(h.n)}</td><td colspan="7" class="mute">Couldn't load</td></tr>`;
    const sp = r.sell && r.buy ? (r.sell - r.buy) / r.sell : null,
      nm = netMargin(r.buy, r.sell, h),
      fl = flipNow(r.buy, r.sell, h);
    return `<tr class="${h.k === state.hub ? 'cur' : ''}"><td class="n">${esc(h.n)}${h === lo ? '<span class="tag s">cheapest</span>' : ''}${h === hi ? '<span class="tag b">top buy</span>' : ''}${h.s ? `<button type="button" class="wpb" data-wp="${h.s}" title="Set ${esc(h.full || h.n)} as your autopilot destination in EVE" aria-label="Set ${esc(h.n)} as autopilot destination">➜</button>` : ''}</td><td class="num" title="${isk(r.sell)}">${short(r.sell)}</td><td class="num mute">${short(r.sv)}</td><td class="num" title="${isk(r.buy)}">${short(r.buy)}</td><td class="num mute">${short(r.bv)}</td><td class="num">${sp == null ? '—' : (sp * 100).toFixed(1) + '%'}</td><td class="num ${fl.net == null ? '' : fl.net > 0 ? 'up' : 'dn'}" title="${isk(fl.net)} ISK per unit">${fl.net == null ? '—' : `${fl.net > 0 ? '+' : ''}${short(fl.net)}`}</td>${lowball(r.buy, r.sell) ? `<td class="num mute" title="The top buy order (${isk(r.buy)}) is under a quarter of the cheapest sell order: a lowball bid that won't fill, so there's no real margin here">won't fill</td>` : `<td class="num mute" title="${isk(nm.net)} ISK per unit, if your buy and sell orders both fill">${nm.p == null ? '—' : pct(nm.p)}</td>`}</tr>`;
  }).join('');
  const arb = $('#arb');
  if (!state.type) return;
  if (isGlobal(state.type)) {
    arb.textContent =
      'PLEX trades on one global market, so every hub sees the same orders and there is nothing to haul.';
    $('#haulWrap').hidden = true;
    return;
  }
  if (done.length + HUBS.filter(h => res[h.k]?.e).length < HUBS.length) {
    arb.textContent = 'Loading hubs…';
    return;
  }
  const cap = +$('#cargo').value || 0,
    vol = volCache.get(state.type) || 0,
    rank = $('#haulRank').value,
    secure = $('#routeF').value === 'secure';
  const routes = [];
  for (const a of done)
    for (const b of done) {
      if (a === b) continue;
      const r = haul(res[a.k], res[b.k], cap, vol, f.st);
      if (r.profit > 0) routes.push({ a, b, r, j: jumps(a, b), risk: hubRisk(a, b, r.cost) });
    }
  const pj = x => (x.j > 0 ? x.r.profit / x.j : null);
  routes.sort((x, y) =>
    rank === 'jump' ? (pj(y) ?? -1) - (pj(x) ?? -1) || y.r.profit - x.r.profit : y.r.profit - x.r.profit
  );
  $('#haulWrap').hidden = !routes.length;
  $('#haulT').innerHTML = routes
    .slice(0, 8)
    .map(
      (x, i) =>
        `<tr class="${i === 0 ? 'best' : ''}"><td class="n">${esc(x.a.n)} → ${esc(x.b.n)}${wpBtn([x.a.s, x.b.s], `a route: buy in ${x.a.n}, then sell in ${x.b.n}`)}</td><td class="num">${x.j === undefined ? '…' : x.j == null ? '—' : x.j}</td><td>${x.risk === undefined ? '<span class="mute">…</span>' : riskCell(x.risk)}</td><td class="num">${int(x.r.units)}</td><td class="num">${short(x.r.cost)}</td><td class="num up">+${short(x.r.profit)}</td><td class="num">${pct(x.r.profit / x.r.cost)}</td><td class="num">${pj(x) == null ? '—' : short(pj(x))}</td><td class="num mute">${vol ? short(x.r.profit / Math.max(x.r.m3, 1e-9)) : '—'}</td></tr>`
    )
    .join('');
  if (routes.length) {
    const { a, b, r, j, risk } = routes[0];
    arb.innerHTML = `${a.s && b.s ? `<button type="button" class="btn sm" style="float:right;margin-left:10px" data-wp="${a.s},${b.s}" title="Set ${esc(a.n)} then ${esc(b.n)} as autopilot waypoints">Route this haul</button>` : ''}<b class="up">Best haul${rank === 'jump' ? ' per jump' : ''}: ${esc(a.n)} → ${esc(b.n)}${j > 0 ? `, ${j} jumps${secure ? ' (high-sec)' : ''}` : ''}.</b> Buy ${int(r.units)} units for ${short(r.cost)} ISK, sell into buy orders for ${short(r.rev)} ISK after tax — <b class="up">+${short(r.profit)} ISK (${pct(r.profit / r.cost)})${j > 0 ? ` · ${short(r.profit / j)} per jump` : ''}</b>.<br><span class="mute">${vol ? `${int(r.m3)} m³ of your ${int(cap)} m³${r.full ? ' — cargo is the limit' : ' — the order books run out first'}. ${short(r.profit / Math.max(r.m3, 1e-9))} ISK per m³.` : 'Item volume unknown, so cargo is not counted.'}</span>${risk ? `<br><span class="mute">Route danger:</span> ${riskCell(risk)} <span class="mute">${esc(risk.why)}</span>` : ''}`;
  } else if (lo)
    arb.innerHTML = `Cheapest in <b>${esc(lo.n)}</b> at ${short(res[lo.k].sell)} ISK. No hub's buy orders pay more than another hub's sell orders after ${(f.st * 100).toFixed(2)}% sales tax, so there is no instant haul right now.`;
  else arb.textContent = 'No hub has sell orders for this item at its main station.';
}
const JUMPS = new Map(),
  JP = new Set();
function jumps(a, b) {
  const f = $('#routeF').value,
    k = `${a.sys}-${b.sys}-${f}`;
  if (JUMPS.has(k)) return JUMPS.get(k);
  if (!JP.has(k)) {
    JP.add(k);
    routeLen(a.sys, b.sys, f)
      .then(j => JUMPS.set(k, j))
      .catch(() => JUMPS.set(k, null))
      .finally(() => {
        JP.delete(k);
        paintHubs();
      });
  }
  return undefined;
}
// route danger for the hauling table, filled in as it arrives (same pattern as jumps)
const RISKS = new Map(),
  RP = new Set();
function hubRisk(a, b, value) {
  const f = $('#routeF').value,
    k = `${a.sys}-${b.sys}-${f}-${value >= 1e9 ? 'big' : ''}`;
  if (RISKS.has(k)) return RISKS.get(k);
  if (!RP.has(k) && a.sys && b.sys) {
    RP.add(k);
    routeRisk(a.sys, b.sys, f, value)
      .then(r => RISKS.set(k, r))
      .catch(() => RISKS.set(k, null))
      .finally(() => {
        RP.delete(k);
        paintHubs();
      });
  }
  return a.sys && b.sys ? undefined : null;
}
$('#routeF').value = store.get('routeF', 'shortest');
$('#haulRank').value = store.get('haulRank', 'profit');
['routeF', 'haulRank'].forEach(id =>
  $('#' + id).addEventListener('change', () => {
    store.set(id, $('#' + id).value);
    paintHubs();
  })
);
$('#refreshBtn').onclick = () => {
  if (!state.type) return;
  dropOrders();
  loadMarket();
};

// ---------- extra charts: depth, compare, profit over time ----------
const SVGC = { grid: '#1a2533', mute: '#93a7bb' };
const yAxis = (vals, Y, x1, fmt) =>
  vals
    .map(
      v =>
        `<line x1="0" x2="${x1}" y1="${Y(v)}" y2="${Y(v)}" stroke="${SVGC.grid}"/><text x="${x1 + 8}" y="${Y(v) + 4}" fill="${SVGC.mute}" font-size="12">${fmt(v)}</text>`
    )
    .join('');
// depth
state.depthR = store.get('depthR', 0.15);
document.querySelectorAll('#dRanges button').forEach(b => {
  b.setAttribute('aria-pressed', +b.dataset.d === state.depthR);
  b.onclick = () => {
    state.depthR = +b.dataset.d;
    store.set('depthR', state.depthR);
    document.querySelectorAll('#dRanges button').forEach(x => x.setAttribute('aria-pressed', x === b));
    drawDepth();
  };
});
const dsvg = $('#depth'),
  dtip = $('#dtip');
let DC = null;
function drawDepth() {
  const W = dsvg.clientWidth,
    H = dsvg.clientHeight;
  dtip.hidden = true;
  if (!W || !H) return;
  if (!state.orders) {
    dsvg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="${SVGC.mute}" font-size="15">Loading orders…</text>`;
    DC = null;
    return;
  }
  const b = best(state.orders, hub());
  if (!b.s.length && !b.b.length) {
    dsvg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="${SVGC.mute}" font-size="15">No orders here</text>`;
    DC = null;
    return;
  }
  // A huge gap (stray lowball bids, say) puts the halfway price where nothing trades; centre on recent trades then.
  const band = b.sell && b.buy && b.sell / b.buy > 1.5 ? tradedBand(state.hist) : null,
    mid = band && band.avg ? band.avg : b.sell && b.buy ? (b.sell + b.buy) / 2 : b.sell || b.buy,
    midTxt = band && band.avg ? 'recent trades' : 'mid',
    r = state.depthR,
    lo = mid * (1 - r),
    hi = mid * (1 + r);
  const cum = (list, keep) => {
    let c = 0,
      v = 0;
    const out = [];
    for (const o of list) {
      if (!keep(o.price)) break;
      c += o.volume_remain;
      v += o.volume_remain * o.price;
      out.push({ p: o.price, c, v });
    }
    return out;
  };
  const bu = cum(b.b, p => p >= lo),
    se = cum(b.s, p => p <= hi);
  const ymax = Math.max(1, ...bu.map(x => x.c), ...se.map(x => x.c));
  const narrow = W < 520,
    x0 = 4,
    x1 = W - (narrow ? 50 : 70),
    pt = 10,
    y1 = H - 24;
  const X = p => x0 + ((x1 - x0) * (p - lo)) / (hi - lo),
    Y = c => y1 - ((y1 - pt) * c) / ymax;
  const step = (pts, dir) => {
    if (!pts.length) return '';
    let d = `M${X(pts[0].p).toFixed(1)},${y1}`;
    let py = y1;
    pts.forEach(q => {
      const x = X(q.p).toFixed(1);
      d += `L${x},${py.toFixed(1)}L${x},${Y(q.c).toFixed(1)}`;
      py = Y(q.c);
    });
    d += `L${dir < 0 ? x0 : x1},${py.toFixed(1)}L${dir < 0 ? x0 : x1},${y1}Z`;
    return d;
  };
  const xt = ticks(lo, hi, narrow ? 3 : 6).filter(v => v >= lo && v <= hi);
  dsvg.innerHTML = `${yAxis(ticks(0, ymax, 4), Y, x1, short)}
    <path d="${step(bu, -1)}" fill="rgba(92,196,147,.22)" stroke="#5cc493" stroke-width="1.5"/>
    <path d="${step(se, 1)}" fill="rgba(232,121,95,.22)" stroke="#e8795f" stroke-width="1.5"/>
    <line x1="${X(mid)}" x2="${X(mid)}" y1="${pt}" y2="${y1}" stroke="#e2b04a" stroke-dasharray="4 4"/>
    <text x="${Math.min(X(mid) + 6, x1 - 60)}" y="${pt + 12}" fill="#e2b04a" font-size="12">${midTxt} ${short(mid)}</text>
    ${xt.map(v => `<text x="${X(v)}" y="${H - 6}" text-anchor="middle" fill="${SVGC.mute}" font-size="12">${short(v)}</text>`).join('')}
    <line id="dcx" y1="${pt}" y2="${y1}" stroke="${SVGC.mute}" stroke-dasharray="3 3" visibility="hidden"/>`;
  DC = { bu, se, X, lo, hi, x0, x1, mid };
  dsvg.setAttribute(
    'aria-label',
    `Market depth within ${Math.round(r * 100)}% of ${short(mid)} ISK: ${int(bu.length ? bu[bu.length - 1].c : 0)} units wanted, ${int(se.length ? se[se.length - 1].c : 0)} units for sale.`
  );
  $('#depthNote').textContent =
    `Within ±${Math.round(r * 100)}% of ${short(mid)}: ${int(bu.length ? bu[bu.length - 1].c : 0)} units wanted (${short(bu.length ? bu[bu.length - 1].v : 0)} ISK) and ${int(se.length ? se[se.length - 1].c : 0)} units for sale (${short(se.length ? se[se.length - 1].v : 0)} ISK). Steep walls show big orders holding the price.`;
}
dsvg.addEventListener('pointermove', e => {
  if (!DC) return;
  const r = dsvg.getBoundingClientRect(),
    mx = e.clientX - r.left,
    p = DC.lo + ((mx - DC.x0) / (DC.x1 - DC.x0)) * (DC.hi - DC.lo);
  const side = p < DC.mid ? 'b' : 's',
    arr = side === 'b' ? DC.bu : DC.se;
  let q = null;
  for (const x of arr) {
    if (side === 'b' ? x.p >= p : x.p <= p) q = x;
    else break;
  }
  const cx = dsvg.querySelector('#dcx');
  if (cx) {
    cx.setAttribute('x1', mx);
    cx.setAttribute('x2', mx);
    cx.setAttribute('visibility', 'visible');
  }
  dtip.innerHTML = `<b>${isk(p)} ISK</b><table><tr><td>${side === 'b' ? 'Demand at or above' : 'Stock at or below'}</td><td class="num">${int(q ? q.c : 0)} units</td></tr><tr><td>Worth</td><td class="num">${short(q ? q.v : 0)} ISK</td></tr></table>`;
  placeTip(dtip, mx, r.width);
});
dsvg.addEventListener('pointerleave', () => {
  dtip.hidden = true;
  dsvg.querySelector('#dcx')?.setAttribute('visibility', 'hidden');
});
const depthRO = new ResizeObserver(() => drawDepth());
depthRO.observe(dsvg);
// compare
const CMPCOL = ['#e2b04a', '#c7ccd4', '#e8795f', '#5cc493'];
state.cmp = store.get('cmp', []);
function searchItems(v, limit = 10) {
  const lv = v.toLowerCase(),
    src = IDX.list ? IDX.list.concat(ITEMS.filter(i => !IDX.map.has(i.id))) : ITEMS,
    m = [];
  for (const i of src) {
    const l = i.l || (i.l = i.n.toLowerCase());
    if (l.includes(lv)) m.push(i);
  }
  const rank = i => (i.l === lv ? 0 : i.l.startsWith(lv) ? 1 : (' ' + i.l).includes(' ' + lv) ? 2 : 3);
  return m.sort((a, b) => rank(a) - rank(b) || a.n.length - b.n.length).slice(0, limit);
}
$('#cmpIn').addEventListener('input', e => {
  const v = e.target.value.trim();
  if (v.length < 2) {
    $('#cmpList').innerHTML = '';
    return;
  }
  const hit = searchItems(v, 1)[0];
  if (hit && hit.n.toLowerCase() === v.toLowerCase()) {
    addCmp(hit);
    return;
  }
  $('#cmpList').innerHTML = searchItems(v)
    .map(i => `<option value="${esc(i.n)}">`)
    .join('');
});
$('#cmpIn').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    const h = searchItems(e.target.value.trim(), 1)[0];
    if (h) addCmp(h);
  }
});
function addCmp(i) {
  if (i.id === state.type || state.cmp.some(x => x.id === i.id)) {
    $('#cmpIn').value = '';
    return;
  }
  if (state.cmp.length >= 3) state.cmp.shift();
  state.cmp.push({ id: i.id, n: i.n });
  store.set('cmp', state.cmp);
  $('#cmpIn').value = '';
  $('#cmpList').innerHTML = '';
  renderCmpChips();
  drawChart();
}
function renderCmpChips() {
  $('#cmpChips').innerHTML = state.cmp
    .map(
      (c, i) =>
        `<span class="cchip"><i style="background:${CMPCOL[i + 1]}"></i>${esc(c.n)}<button data-cmprm="${c.id}" aria-label="Remove ${esc(c.n)}">×</button></span>`
    )
    .join('');
}
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-cmprm]');
  if (b) {
    state.cmp = state.cmp.filter(c => c.id !== +b.dataset.cmprm);
    store.set('cmp', state.cmp);
    renderCmpChips();
    drawChart();
  }
});
let cmpTok = 0;
async function drawCmp(W, H) {
  const my = ++cmpTok,
    h = hub(),
    items = [{ id: state.type, n: (state.info && state.info.name) || nameOf(state.type) }, ...state.cmp];
  $('#histNote').textContent =
    `Change in daily average price since the start of the range, ${h.struct ? h.rn + "'s region" : h.rn} history. Add up to 3 items to compare.`;
  $('#legC').innerHTML = items
    .map((it, i) => `<span><i style="background:${CMPCOL[i]}"></i>${esc(it.n)}</span>`)
    .join('');
  if (items.length < 2) {
    svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="${SVGC.mute}" font-size="15">Add an item above to compare its price trend with this one.</text>`;
    C = null;
    return;
  }
  svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="${SVGC.mute}" font-size="15">Loading histories…</text>`;
  const hs = await Promise.all(items.map(it => getHistory(h.r, it.id).catch(() => [])));
  if (my !== cmpTok) return;
  const days = state.range || Infinity,
    lastDates = hs
      .map(x => (x.length ? x[x.length - 1].date : ''))
      .filter(Boolean)
      .sort();
  if (!lastDates.length) {
    svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="${SVGC.mute}" font-size="15">No history for these items here.</text>`;
    C = null;
    return;
  }
  const end = lastDates[lastDates.length - 1],
    endD = new Date(end + 'T00:00:00Z'),
    start = isFinite(days) ? new Date(endD - days * 864e5).toISOString().slice(0, 10) : '0000';
  const ser = hs.map(x => {
    const r = x.filter(p => p.date > start && p.date <= end);
    const b0 = r.length ? r[0].average : null;
    return r.map(p => ({ d: p.date, v: b0 ? p.average / b0 - 1 : 0, a: p.average }));
  });
  const all = ser.flat();
  if (!all.length) {
    svg.innerHTML = '';
    C = null;
    return;
  }
  let lo = Math.min(0, ...all.map(p => p.v)),
    hi = Math.max(0, ...all.map(p => p.v));
  if (hi - lo < 0.02) {
    hi += 0.01;
    lo -= 0.01;
  }
  const pad = (hi - lo) * 0.08;
  lo -= pad;
  hi += pad;
  const narrow = W < 520,
    x0 = 6,
    x1 = W - (narrow ? 50 : 70),
    pt = 10,
    y1 = H - 24,
    t0 = Date.parse(
      ser
        .flat()
        .map(p => p.d)
        .sort()[0] + 'T00:00:00Z'
    ),
    t1 = Date.parse(end + 'T00:00:00Z');
  const X = d => x0 + ((x1 - x0) * (Date.parse(d + 'T00:00:00Z') - t0)) / Math.max(t1 - t0, 1),
    Y = v => pt + (y1 - pt) * (1 - (v - lo) / (hi - lo));
  const lines = ser
    .map((r, i) =>
      r.length
        ? `<path d="${r.map((p, k) => (k ? 'L' : 'M') + X(p.d).toFixed(1) + ',' + Y(p.v).toFixed(1)).join('')}" fill="none" stroke="${CMPCOL[i]}" stroke-width="${i ? 1.6 : 2.2}"/>`
        : ''
    )
    .join('');
  const xs = [...new Set(ser.flat().map(p => p.d))].sort(),
    stp = Math.max(1, Math.ceil(xs.length / (narrow ? 4 : 7)));
  const fmtD = s => {
    const [y, m, dd] = s.split('-').map(Number);
    return new Date(y, m - 1, dd).toLocaleDateString(
      'en-US',
      xs.length > 200 ? { month: 'short', year: '2-digit' } : { month: 'short', day: 'numeric' }
    );
  };
  svg.innerHTML = `${yAxis(ticks(lo, hi, narrow ? 4 : 6), Y, x1, v => pct(v))}<line x1="${x0}" x2="${x1}" y1="${Y(0)}" y2="${Y(0)}" stroke="${SVGC.mute}" stroke-opacity=".5"/>${lines}
    ${xs
      .filter((_, i) => i % stp === 0)
      .map(
        (d, i) =>
          `<text x="${X(d)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : 'middle'}" fill="${SVGC.mute}" font-size="12">${fmtD(d)}</text>`
      )
      .join('')}
    <line id="cx" y1="${pt}" y2="${y1}" stroke="${SVGC.mute}" stroke-dasharray="3 3" visibility="hidden"/>`;
  C = { cmp: true, ser, items, X, xs, x0, x1 };
}
// profit over time
const POT = { series: [] },
  psvg = $('#pot'),
  ptip = $('#ptip');
let PC = null;
// Daily trading profit: each sale against the running average cost of what was bought. With the wallet journal,
// the real broker fees and sales tax paid each day are subtracted; without it, sales tax is estimated.
function profitSeries(tx, st, journal) {
  if (journal) st = 0;
  const inv = new Map(),
    days = new Map();
  tx.slice()
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .forEach(t => {
      const x = inv.get(t.type_id) || { q: 0, c: 0 };
      if (t.is_buy) {
        x.q += t.quantity;
        x.c += t.quantity * t.unit_price;
      } else if (x.q > 0) {
        const avg = x.c / x.q,
          n = Math.min(t.quantity, x.q),
          p = n * (t.unit_price * (1 - st) - avg);
        x.q -= n;
        x.c -= n * avg;
        const d = String(t.date).slice(0, 10);
        days.set(d, (days.get(d) || 0) + p);
      }
      inv.set(t.type_id, x);
    });
  let feesTotal = 0;
  if (journal && tx.length) {
    const from = tx.map(t => String(t.date).slice(0, 10)).sort()[0];
    for (const j of journal) {
      if (j.ref_type !== 'brokers_fee' && j.ref_type !== 'transaction_tax') continue;
      const d = String(j.date).slice(0, 10);
      if (d < from) continue;
      days.set(d, (days.get(d) || 0) + (+j.amount || 0));
      feesTotal += +j.amount || 0;
    }
  }
  let run = 0;
  const out = [...days.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, p]) => ({ d, p, run: (run += p) }));
  out.fees = feesTotal;
  return out;
}
function drawPot() {
  const W = psvg.clientWidth,
    H = psvg.clientHeight,
    S = POT.series;
  ptip.hidden = true;
  if (!W || !H) return;
  if (!S.length) {
    psvg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="${SVGC.mute}" font-size="15">No matched buys and sells in your recent transactions yet.</text>`;
    PC = null;
    $('#plPotSum').textContent = '';
    return;
  }
  const narrow = W < 520,
    x0 = 6,
    x1 = W - (narrow ? 50 : 70),
    pt = 10,
    y1 = H - 24;
  const vals = S.flatMap(x => [x.p, x.run, 0]);
  let lo = Math.min(...vals),
    hi = Math.max(...vals);
  if (hi === lo) {
    hi += 1;
    lo -= 1;
  }
  const pad = (hi - lo) * 0.08;
  lo -= pad;
  hi += pad;
  const n = S.length,
    bw = Math.max(2, ((x1 - x0) / n) * 0.6),
    X = i => (n === 1 ? (x0 + x1) / 2 : x0 + bw / 2 + ((x1 - x0 - bw) * i) / (n - 1)),
    Y = v => pt + (y1 - pt) * (1 - (v - lo) / (hi - lo));
  const stp = Math.max(1, Math.ceil(n / (narrow ? 4 : 7)));
  psvg.innerHTML = `${yAxis(ticks(lo, hi, narrow ? 4 : 6), Y, x1, short)}<line x1="${x0}" x2="${x1}" y1="${Y(0)}" y2="${Y(0)}" stroke="${SVGC.mute}" stroke-opacity=".5"/>
    ${S.map((x, i) => `<rect x="${(X(i) - bw / 2).toFixed(1)}" y="${Math.min(Y(x.p), Y(0)).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(Y(x.p) - Y(0))).toFixed(1)}" fill="${x.p >= 0 ? 'rgba(92,196,147,.55)' : 'rgba(232,121,95,.6)'}"/>`).join('')}
    <path d="${S.map((x, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(x.run).toFixed(1)).join('')}" fill="none" stroke="#e2b04a" stroke-width="2"/>
    ${S.filter((_, i) => i % stp === 0)
      .map(
        (x, i) =>
          `<text x="${X(i * stp)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : 'middle'}" fill="${SVGC.mute}" font-size="12">${x.d.slice(5)}</text>`
      )
      .join('')}`;
  PC = { S, X, x0, x1 };
  const last = S[S.length - 1];
  psvg.setAttribute('aria-label', `Trading profit over ${S.length} days, running total ${short(last.run)} ISK.`);
  $('#plPotSum').textContent =
    `${S.length} trading day${S.length === 1 ? '' : 's'} · ${last.run >= 0 ? '+' : ''}${short(last.run)} ISK total`;
}
psvg.addEventListener('pointermove', e => {
  if (!PC) return;
  const r = psvg.getBoundingClientRect(),
    mx = e.clientX - r.left,
    n = PC.S.length;
  let bi = 0,
    bd = 1e9;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(PC.X(i) - mx);
    if (d < bd) {
      bd = d;
      bi = i;
    }
  }
  const x = PC.S[bi];
  ptip.innerHTML = `<b>${esc(x.d)}</b><table><tr><td>That day</td><td class="num ${x.p >= 0 ? 'up' : 'dn'}">${x.p >= 0 ? '+' : ''}${isk(x.p)}</td></tr><tr><td>Running total</td><td class="num">${isk(x.run)}</td></tr></table>`;
  placeTip(ptip, PC.X(bi), r.width);
});
psvg.addEventListener('pointerleave', () => (ptip.hidden = true));
const potRO = new ResizeObserver(() => drawPot());
potRO.observe(psvg);

// ---------- chart ----------
const svg = $('#chart'),
  tip = $('#tip');
let C = null;
const qt = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))] : 0);
function ticks(lo, hi, n) {
  const st0 = (hi - lo) / n,
    mag = 10 ** Math.floor(Math.log10(st0)),
    r = st0 / mag,
    st = (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag,
    o = [];
  for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) o.push(v);
  return o;
}
state.mode = store.get('mode', 'daily');
function setMode(m) {
  state.mode = m;
  store.set('mode', m);
  document.querySelectorAll('#modes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m));
  $('#ranges').hidden = m === 'rec';
  $('#legR').hidden = m !== 'rec';
  $('#legD').hidden = m !== 'daily';
  $('#legC').hidden = m !== 'cmp';
  $('#cmpBar').hidden = m !== 'cmp';
  if (m === 'cmp') renderCmpChips();
  drawChart();
}
document.querySelectorAll('#modes button').forEach(b => (b.onclick = () => setMode(b.dataset.m)));
function drawRec(W, H) {
  const h = hub(),
    a = state.type ? store.get(snapK(h.k, state.type), []) : [];
  $('#histNote').textContent =
    `Best sell and buy at ${h.n} station, recorded by this tracker every 5 minutes while it's open and the item is on your watchlist. Stored only in this browser · ${int(a.length)} snapshots. Gaps are times the page was closed.`;
  if (a.length < 2) {
    svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#93a7bb" font-size="15">${isWatched(state.type) ? 'Recording — check back after a few 5-minute refreshes.' : 'Add this item to your watchlist to start recording.'}</text>`;
    C = null;
    return;
  }
  const narrow = W < 520,
    x0 = 6,
    x1 = W - (narrow ? 50 : 70),
    pt = 10,
    y1 = H - 24;
  const vals = a.flatMap(s => [s[1], s[2]]).filter(v => v != null);
  let lo = Math.min(...vals),
    hi = Math.max(...vals);
  if (hi - lo < hi * 1e-4) {
    hi *= 1.01;
    lo *= 0.99;
  }
  const py = (hi - lo) * 0.08;
  lo = Math.max(0, lo - py);
  hi += py;
  const t0 = a[0][0],
    t1 = a[a.length - 1][0],
    X = t => x0 + ((x1 - x0) * (t - t0)) / Math.max(t1 - t0, 1),
    Y = v => pt + (y1 - pt) * (1 - (v - lo) / (hi - lo));
  const path = i => {
    let s = '',
      pen = false,
      pt_ = null;
    a.forEach(p => {
      const v = p[i];
      if (v == null || (pt_ != null && p[0] - pt_ > 30)) pen = false;
      pt_ = p[0];
      if (v == null) return;
      const x = X(p[0]).toFixed(1),
        y = Y(v).toFixed(1);
      s += pen ? `H${x}V${y}` : `M${x},${y}`;
      pen = true;
    });
    return s;
  };
  const yt = ticks(lo, hi, narrow ? 4 : 6),
    span = t1 - t0,
    nl = narrow ? 3 : 6;
  const fmtT = t => {
    const d = new Date(t * 6e4);
    return span > 1440
      ? d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
      : d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  };
  let xl = '';
  for (let k = 0; k <= nl; k++) {
    const t = t0 + (span * k) / nl;
    xl += `<text x="${X(t)}" y="${H - 6}" text-anchor="${k === 0 ? 'start' : k === nl ? 'end' : 'middle'}" fill="#93a7bb" font-size="12">${fmtT(t)}</text>`;
  }
  svg.innerHTML = `${yt.map(v => `<line x1="${x0}" x2="${x1}" y1="${Y(v)}" y2="${Y(v)}" stroke="#1a2533"/><text x="${x1 + 8}" y="${Y(v) + 4}" fill="#93a7bb" font-size="12">${short(v)}</text>`).join('')}
  <path d="${path(1)}" fill="none" stroke="#e8795f" stroke-width="2"/><path d="${path(2)}" fill="none" stroke="#5cc493" stroke-width="2"/>${xl}
  <line id="cx" y1="${pt}" y2="${y1}" stroke="#93a7bb" stroke-dasharray="3 3" visibility="hidden"/>
  <circle id="cd" r="4" fill="#e8795f" stroke="#070b11" stroke-width="2" visibility="hidden"/><circle id="cd2" r="4" fill="#5cc493" stroke="#070b11" stroke-width="2" visibility="hidden"/>`;
  C = { rec: true, a, X, Y, x0, x1, t0, t1 };
}
function drawChart() {
  const W = svg.clientWidth,
    H = svg.clientHeight;
  tip.hidden = true;
  if (!W || !H) return;
  if (state.mode === 'rec') {
    drawRec(W, H);
    return;
  }
  if (state.mode === 'cmp') {
    drawCmp(W, H);
    return;
  }
  $('#histNote').textContent = isGlobal(state.type)
    ? "PLEX trades on CCP's single Global PLEX Market, so this history and every price on this page are the same whichever hub you pick. Updated once a day after downtime."
    : `History covers the whole ${hub().rn} region, as reported by CCP. Updated once a day after downtime.`;
  const all = state.hist;
  const d = state.range ? all.slice(-state.range) : all.slice();
  if (!d.length) {
    svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#93a7bb" font-size="15">${state.orders ? 'No trades recorded in this region' : 'Loading history…'}</text>`;
    C = null;
    return;
  }
  const narrow = W < 520,
    pl = 6,
    pr = narrow ? 50 : 70,
    pt = 10,
    pb = 24,
    gap = 12;
  const inner = H - pt - pb,
    ph = Math.round(inner * 0.74),
    vh = inner - ph - gap,
    x0 = pl,
    x1 = W - pr;
  const maF = [];
  let sum = 0;
  all.forEach((p, i) => {
    sum += p.average;
    if (i >= 20) sum -= all[i - 20].average;
    maF.push(i >= 19 ? sum / 20 : null);
  });
  const ma = maF.slice(-d.length);
  const av = d.map(p => p.average),
    lows = d.map(p => p.lowest).sort((a, b) => a - b),
    highs = d.map(p => p.highest).sort((a, b) => a - b);
  let lo = Math.min(...av, qt(lows, 0.05)),
    hi = Math.max(...av, qt(highs, 0.95));
  if (hi - lo < hi * 1e-4) {
    hi *= 1.01;
    lo *= 0.99;
  }
  const py = (hi - lo) * 0.06;
  lo = Math.max(0, lo - py);
  hi += py;
  const n = d.length,
    X = i => (n === 1 ? (x0 + x1) / 2 : x0 + ((x1 - x0) * i) / (n - 1)),
    Y = v => pt + ph - ((v - lo) / (hi - lo)) * ph;
  const vmax = Math.max(...d.map(p => p.volume)) || 1,
    vb = pt + ph + gap + vh,
    bw = Math.max(1, ((x1 - x0) / n) * 0.7);
  const band = d
    .map((p, i) => `${X(i).toFixed(1)},${Y(p.highest).toFixed(1)}`)
    .concat(d.map((p, i) => `${X(i).toFixed(1)},${Y(p.lowest).toFixed(1)}`).reverse())
    .join(' ');
  const line = a => {
    let s = '',
      pen = false;
    a.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      s += (pen ? 'L' : 'M') + X(i).toFixed(1) + ',' + Y(v).toFixed(1);
      pen = true;
    });
    return s;
  };
  const yt = ticks(lo, hi, narrow ? 4 : 6);
  const step = Math.max(1, Math.ceil(n / (narrow ? 4 : 7)));
  const fmtD = s => {
    const [y, m, dd] = s.split('-').map(Number);
    return new Date(y, m - 1, dd).toLocaleDateString(
      'en-US',
      n > 200 ? { month: 'short', year: '2-digit' } : { month: 'short', day: 'numeric' }
    );
  };
  let xl = '';
  for (let i = 0; i < n; i += step)
    xl += `<text x="${X(i)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : 'middle'}" fill="#93a7bb" font-size="12">${fmtD(d[i].date)}</text>`;
  svg.innerHTML = `<defs><clipPath id="cp"><rect x="${x0}" y="${pt}" width="${x1 - x0}" height="${ph}"/></clipPath><linearGradient id="ga" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#e2b04a" stop-opacity=".22"/><stop offset="1" stop-color="#e2b04a" stop-opacity="0"/></linearGradient></defs>
  ${yt.map(v => `<line x1="${x0}" x2="${x1}" y1="${Y(v)}" y2="${Y(v)}" stroke="#1a2533"/><text x="${x1 + 8}" y="${Y(v) + 4}" fill="#93a7bb" font-size="12">${short(v)}</text>`).join('')}
  <line x1="${x0}" x2="${x1}" y1="${vb}" y2="${vb}" stroke="#223043"/>
  <g clip-path="url(#cp)">
   <polygon points="${band}" fill="rgba(226,176,74,.13)"/>
   <path d="${line(av)}L${X(n - 1)},${pt + ph}L${X(0)},${pt + ph}Z" fill="url(#ga)"/>
   <path d="${line(ma)}" fill="none" stroke="#c7ccd4" stroke-width="1.5" stroke-dasharray="5 4"/>
   <path d="${line(av)}" fill="none" stroke="#e2b04a" stroke-width="2" stroke-linejoin="round"/>
  </g>
  ${d
    .map((p, i) => {
      const h = (p.volume / vmax) * vh;
      return `<rect x="${(X(i) - bw / 2).toFixed(1)}" y="${(vb - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(h, 0.5).toFixed(1)}" fill="${i && p.average < d[i - 1].average ? '#5a2a25' : '#2d4a3b'}"/>`;
    })
    .join('')}
  <text x="${x1 + 8}" y="${vb - vh + 10}" fill="#93a7bb" font-size="12">${short(vmax)}</text>
  ${xl}
  <line id="cx" y1="${pt}" y2="${vb}" stroke="#93a7bb" stroke-dasharray="3 3" visibility="hidden"/>
  <circle id="cd" r="4.5" fill="#e2b04a" stroke="#070b11" stroke-width="2" visibility="hidden"/>`;
  C = { d, ma, X, Y, x0, x1, n };
  svg.setAttribute(
    'aria-label',
    `Price history, ${n} days in ${hub().rn}: daily average from ${short(d[0].average)} to ${short(d[n - 1].average)} ISK, range ${short(Math.min(...av))} to ${short(Math.max(...av))}.`
  );
}
svg.addEventListener('pointermove', e => {
  if (!C) return;
  const r = svg.getBoundingClientRect(),
    mx = e.clientX - r.left;
  if (C.cmp) {
    let bd = 1e9,
      d0 = null;
    for (const d of C.xs) {
      const dd = Math.abs(C.X(d) - mx);
      if (dd < bd) {
        bd = dd;
        d0 = d;
      }
    }
    const x = C.X(d0);
    const cx = svg.querySelector('#cx');
    if (cx) {
      cx.setAttribute('x1', x);
      cx.setAttribute('x2', x);
      cx.setAttribute('visibility', 'visible');
    }
    tip.innerHTML = `<b>${esc(d0)}</b><table>${C.items
      .map((it, i) => {
        const p = C.ser[i].find(q => q.d === d0);
        return `<tr><td><span style="color:${CMPCOL[i]}">●</span> ${esc(it.n.length > 22 ? it.n.slice(0, 21) + '…' : it.n)}</td><td class="num">${p ? pct(p.v) + ' · ' + short(p.a) : '—'}</td></tr>`;
      })
      .join('')}</table>`;
    placeTip(tip, x, r.width);
    return;
  }
  if (C.rec) {
    const t = C.t0 + ((mx - C.x0) / (C.x1 - C.x0)) * (C.t1 - C.t0);
    let bi = 0;
    C.a.forEach((p, i) => {
      if (Math.abs(p[0] - t) < Math.abs(C.a[bi][0] - t)) bi = i;
    });
    const p = C.a[bi],
      x = C.X(p[0]);
    const cx = svg.querySelector('#cx');
    if (!cx) return;
    cx.setAttribute('x1', x);
    cx.setAttribute('x2', x);
    cx.setAttribute('visibility', 'visible');
    [
      ['#cd', p[1]],
      ['#cd2', p[2]],
    ].forEach(([s, v]) => {
      const c = svg.querySelector(s);
      if (v == null) {
        c.setAttribute('visibility', 'hidden');
        return;
      }
      c.setAttribute('cx', x);
      c.setAttribute('cy', C.Y(v));
      c.setAttribute('visibility', 'visible');
    });
    const d = new Date(p[0] * 6e4);
    tip.innerHTML = `<b>${esc(d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }))}</b><table><tr><td>Best sell</td><td class="num">${isk(p[1])}</td></tr><tr><td>Best buy</td><td class="num">${isk(p[2])}</td></tr>${p[1] && p[2] ? `<tr><td>Spread</td><td class="num">${(((p[1] - p[2]) / p[1]) * 100).toFixed(2)}%</td></tr>` : ''}</table>`;
    placeTip(tip, x, r.width);
    return;
  }
  const i = Math.max(0, Math.min(C.n - 1, Math.round(((mx - C.x0) / (C.x1 - C.x0)) * (C.n - 1))));
  const p = C.d[i],
    x = C.X(i);
  const cx = svg.querySelector('#cx'),
    cd = svg.querySelector('#cd');
  if (!cx) return;
  cx.setAttribute('x1', x);
  cx.setAttribute('x2', x);
  cx.setAttribute('visibility', 'visible');
  cd.setAttribute('cx', x);
  cd.setAttribute('cy', C.Y(p.average));
  cd.setAttribute('visibility', 'visible');
  tip.innerHTML = `<b>${esc(p.date)}</b><table><tr><td>Average</td><td class="num">${isk(p.average)}</td></tr><tr><td>High</td><td class="num">${isk(p.highest)}</td></tr><tr><td>Low</td><td class="num">${isk(p.lowest)}</td></tr>${C.ma[i] != null ? `<tr><td>20-day avg</td><td class="num">${isk(C.ma[i])}</td></tr>` : ''}<tr><td>Volume</td><td class="num">${int(p.volume)}</td></tr><tr><td>Orders</td><td class="num">${int(p.order_count)}</td></tr></table>`;
  placeTip(tip, x, r.width);
});
svg.addEventListener('pointerleave', () => {
  tip.hidden = true;
  svg.querySelector('#cx')?.setAttribute('visibility', 'hidden');
  svg.querySelector('#cd')?.setAttribute('visibility', 'hidden');
  svg.querySelector('#cd2')?.setAttribute('visibility', 'hidden');
});
const chartRO = new ResizeObserver(() => drawChart());
chartRO.observe(svg);
