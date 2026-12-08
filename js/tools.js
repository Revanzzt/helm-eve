// HELM (Heathen EVE Logistics & Markets) — Tools: appraisal, station-trading scanner, Ore seller, reprocessing tables and compression profits.
// Files load in order: core, market, tools, pilot, app. They share one global scope.

// ---------- appraisal ----------
const AP = { rows: null, bad: [], hubName: '' };
const qtyOf = s => {
  const d = String(s || '').replace(/[^\d]/g, '');
  return d ? +d : null;
};
function parseList(txt) {
  const items = new Map(),
    order = [],
    charges = new Map(); // ammo loaded in fitted modules: EFT doesn't say how many, so it's listed, not priced
  let inFit = false;
  const put = (name, qty) => {
    name = name.trim().replace(/\s+/g, ' ');
    if (!name || !(qty > 0)) return;
    const k = name.toLowerCase();
    if (!items.has(k)) {
      items.set(k, { name, qty: 0 });
      order.push(k);
    }
    items.get(k).qty += qty;
  };
  for (const raw of txt.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) continue;
    if (/^\[empty .* slot\]$/i.test(l)) continue;
    const fit = l.match(/^\[([^,\]]+),[^\]]*\]$/);
    if (fit) {
      inFit = true;
      put(fit[1], 1);
      continue;
    }
    if (l.includes('\t')) {
      const p = l.split('\t');
      put(p[0], qtyOf(p[1]) ?? 1);
      continue;
    }
    let r;
    if ((r = l.match(/^(.+?)\s+x\s?([\d,.' ]+)$/i))) put(r[1], qtyOf(r[2]));
    else if ((r = l.match(/^([\d,.' ]+?)\s?x\s+(.+)$/i))) put(r[2], qtyOf(r[1]));
    else if (inFit && l.includes(',')) {
      const [mod, ch] = l.split(',');
      put(mod, 1);
      if (ch && ch.trim()) charges.set(ch.trim(), (charges.get(ch.trim()) || 0) + 1);
    } else if ((r = l.match(/^(.+?)\s+([\d][\d,]*)$/))) put(r[1], qtyOf(r[2]));
    else if ((r = l.match(/^(\d[\d,]*)\s+(.+)$/))) put(r[2], qtyOf(r[1]));
    else put(l, 1);
  }
  const out = order.map(k => items.get(k));
  out.charges = [...charges.entries()].map(([name, mods]) => ({ name, mods }));
  return out;
}
function apHubNote() {
  if (state.view === 'appraise' && AP.rows)
    $('#apMsg').textContent = `Prices were taken at ${AP.hubName}. Press Appraise to reprice at ${hub().n}.`;
}
$('#apIn').value = store.get('apIn', '');
$('#apIn').addEventListener('input', () => store.set('apIn', $('#apIn').value));
$('#apClear').onclick = () => {
  $('#apIn').value = '';
  store.set('apIn', '');
  AP.rows = null;
  ['apStats', 'apBad', 'apTblWrap'].forEach(i => ($('#' + i).hidden = true));
  $('#apMsg').textContent = '';
  $('#apCopy').disabled = true;
  $('#apIn').focus();
};
$('#apGo').onclick = async () => {
  const list = parseList($('#apIn').value);
  if (!list.length) {
    $('#apMsg').textContent = 'Paste some items first.';
    return;
  }
  const h = hub(),
    btn = $('#apGo'),
    pr = $('#apProg');
  btn.disabled = true;
  pr.hidden = false;
  pr.firstElementChild.style.width = '5%';
  $('#apMsg').textContent = 'Matching names…';
  err('');
  try {
    const ids = await resolveNames(list.map(x => x.name));
    const rows = [],
      bad = [];
    for (const x of list) {
      const t = ids.get(x.name.toLowerCase());
      if (t) {
        const ex = rows.find(r => r.id === t.id);
        if (ex) ex.qty += x.qty;
        else rows.push({ id: t.id, name: t.name, qty: x.qty });
      } else bad.push(x.name);
    }
    let done = 0;
    await pool(rows, 6, async r => {
      try {
        const [o, v] = await Promise.all([getOrders(h.r, r.id), volOf(r.id)]);
        const b = best(o, h, true);
        r.sell = b.sell;
        r.buy = b.buy;
        r.vol = v;
        // totals walk down the order book: a big stack doesn't all sell at the top price
        r.bw = walkBook(b.b, r.qty);
        r.sw = walkBook(b.s, r.qty);
      } catch (e) {
        r.e = 1;
      }
      done++;
      pr.firstElementChild.style.width = 5 + (95 * done) / rows.length + '%';
      $('#apMsg').textContent = `Pricing ${done} of ${rows.length}…`;
    });
    AP.rows = rows;
    AP.bad = bad;
    AP.charges = list.charges || [];
    AP.hubName = h.n + ' station';
    AP.hub = h;
    renderAp();
    apReprocess();
    $('#apMsg').textContent = `${rows.length} item types priced at ${AP.hubName}.`;
  } catch (e) {
    err(e.message);
    $('#apMsg').textContent = '';
  }
  btn.disabled = false;
  pr.hidden = true;
};
function renderAp() {
  const rows = AP.rows || [],
    f = fees();
  const T = rows.reduce(
    (a, r) => ({ s: a.s + (r.sw ? r.sw.gross : 0), b: a.b + (r.bw ? r.bw.gross : 0), v: a.v + (r.vol || 0) * r.qty }),
    { s: 0, b: 0, v: 0 }
  );
  AP.T = T;
  $('#apStats').hidden = !rows.length;
  $('#apTblWrap').hidden = !rows.length;
  $('#apStats').innerHTML =
    [
      ['sell', 'Sell value', T.s, 'walking up the sell orders'],
      ['buy', 'Buy value', T.b, 'walking down the buy orders'],
      ['', 'Instant sell after tax', T.b * (1 - f.st), `${(f.st * 100).toFixed(2)}% sales tax`],
      ['', 'Listed for sale, net', T.s * (1 - f.st - f.bf), 'after broker fee and tax'],
    ]
      .map(
        ([c, l, v, s]) =>
          `<div class="stat ${c}"><span>${l}</span><b title="${isk(v)} ISK">${short(v)} ISK</b><i class="mute">${s}</i></div>`
      )
      .join('') +
    (AP.rep
      ? `<div class="stat ${AP.rep.best > T.b * (1 - f.st) + 1 ? 'pos' : ''}"><span>Best of sell or reprocess</span><b title="${isk(AP.rep.best)} ISK">${short(AP.rep.best)} ISK</b><i class="mute">reprocess ${int(AP.rep.n)} of ${rows.length} types, sell the rest instantly</i></div>`
      : '') +
    `<div class="stat"><span>Volume</span><b>${int(T.v)} m³</b><i class="mute">packaged, ${rows.length} types</i></div>`;
  $('#apT').innerHTML = rows
    .slice()
    .sort((a, b) => (b.sell || 0) * b.qty - (a.sell || 0) * a.qty)
    .map(
      r =>
        `<tr><td><a class="il nm" href="#${r.id}"><img src="${IMG(r.id)}" alt=""><span>${esc(r.name)}</span></a></td><td class="num">${int(r.qty)}</td><td class="num">${r.e ? 'error' : isk(r.sell)}</td><td class="num dn"${r.sw && r.sw.short ? ` title="Only ${int(r.sw.units)} of ${int(r.qty)} are for sale here"` : ''}>${isk(r.sw && r.sw.units ? r.sw.gross : null)}${r.sw && r.sw.short ? ' ⚠' : ''}</td><td class="num">${r.e ? 'error' : isk(r.buy)}</td><td class="num up"${r.bw && r.bw.short ? ` title="Buy orders here only take ${int(r.bw.units)} of ${int(r.qty)}"` : ''}>${isk(r.bw && r.bw.units ? r.bw.gross : null)}${r.bw && r.bw.short ? ' ⚠' : ''}</td><td class="num" title="${r.repInfo ? esc(r.repInfo) : ''}">${r.rep == null ? (AP.repBusy ? '…' : '—') : r.rep > (r.bw ? r.bw.gross : 0) * (1 - f.st) + 0.5 ? `<b style="color:var(--acc)" title="Reprocessing pays more than selling">▲ ${isk(r.rep)}</b>` : isk(r.rep)}</td><td class="num mute">${int((r.vol || 0) * r.qty)} m³</td></tr>`
    )
    .join('');
  const bad = $('#apBad'),
    failed = rows.filter(r => r.e),
    thin = rows.filter(r => r.bw && r.bw.short && r.bw.units < r.qty),
    notes = [];
  if (failed.length)
    notes.push(
      `Couldn't get prices for ${failed.length} item type${failed.length === 1 ? '' : 's'} (${failed.map(r => r.name).join(', ')}), so the totals leave ${failed.length === 1 ? 'it' : 'them'} out. Press Appraise to try again.`
    );
  if (thin.length)
    notes.push(
      `Buy orders here can't take all of ${thin.length} item type${thin.length === 1 ? '' : 's'} (marked ⚠): ${thin.map(r => `${r.name} ${int(r.bw.units)} of ${int(r.qty)}`).join(', ')}. Buy value counts only what fills.`
    );
  if (AP.bad.length)
    notes.push(`Not recognised (${AP.bad.length}): ${AP.bad.join(', ')}. Names must match the game exactly.`);
  if ((AP.charges || []).length)
    notes.push(
      `Loaded charges not counted (a fitting doesn't say how many are loaded): ${AP.charges.map(c => `${c.name} in ${c.mods} module${c.mods === 1 ? '' : 's'}`).join(', ')}. Add them as cargo lines with a quantity to price them.`
    );
  bad.hidden = !notes.length;
  bad.innerHTML = notes.map(esc).join('<br>');
  $('#apCopy').disabled = !rows.length;
}
$('#apCopy').onclick = async () => {
  const T = AP.T,
    f = fees();
  if (!T) return;
  const txt =
    `Appraisal at ${AP.hubName}\nSell value: ${isk(T.s)} ISK\nBuy value: ${isk(T.b)} ISK\nInstant sell after tax: ${isk(T.b * (1 - f.st))} ISK\n${AP.rep ? `Best of sell or reprocess: ${isk(AP.rep.best)} ISK\n` : ''}Volume: ${int(T.v)} m3\n\n` +
    AP.rows.map(r => `${r.name}\t${r.qty}\t${isk(r.sell)}\t${isk(r.buy)}`).join('\n');
  try {
    await navigator.clipboard.writeText(txt);
    $('#apMsg').textContent = 'Summary copied.';
  } catch (e) {
    $('#apMsg').textContent = "Couldn't copy — your browser blocked clipboard access.";
  }
};

// ---------- reprocessing value of any item (CCP static data) ----------
async function reproInfo(id) {
  await sdeAll();
  const mats = SD.m[id];
  if (!mats) return null;
  const c = sdCat(id),
    ore = c && c.cat === 25,
    cat = ore ? (/\bice\b/i.test(c.group) ? 'ice' : /moon/i.test(c.group) ? 'moon' : 'ore') : 'scrap';
  return {
    mats,
    portion: (SD.t[id] && SD.t[id][6]) || 1,
    y: ore ? netYield(cat, SD.sk ? SD.sk[id] || 0 : undefined) : scrapYield(),
    kind: cat,
  };
}
async function reproValue(id, qty, h) {
  const inf = await reproInfo(id);
  if (!inf) return null;
  const st = fees().st,
    batches = Math.floor(qty / inf.portion);
  let total = 0,
    missing = 0;
  const lines = [];
  await pool(inf.mats, 6, async ([m, q]) => {
    const amt = Math.floor(batches * q * inf.y);
    let buy = null;
    try {
      buy = best(await getOrders(h.r, m), h, true).buy;
    } catch (e) {}
    if (buy == null) missing++;
    const val = buy == null ? 0 : amt * buy * (1 - st);
    total += val;
    lines.push({ id: m, n: sdName(m), amt, buy, val });
  });
  lines.sort((a, b) => b.val - a.val);
  return {
    total,
    lines,
    missing,
    y: inf.y,
    kind: inf.kind,
    portion: inf.portion,
    batches,
    left: qty - batches * inf.portion,
  };
}
let apRepTok = 0;
async function apReprocess() {
  const rows = AP.rows || [],
    h = AP.hub || hub(),
    my = ++apRepTok;
  if (!rows.length) return;
  try {
    await sdeAll();
  } catch (e) {
    AP.rep = null;
    return;
  }
  AP.repBusy = true;
  renderAp();
  await pool(rows, 4, async r => {
    try {
      const v = await reproValue(r.id, r.qty, h);
      r.rep = v ? v.total : null;
      r.repInfo = v
        ? `${(v.y * 100).toFixed(1)}% ${v.kind === 'scrap' ? 'scrapmetal' : v.kind} yield: ${v.lines
            .slice(0, 6)
            .map(l => `${int(l.amt)} ${l.n}`)
            .join(
              ', '
            )}${v.lines.length > 6 ? '…' : ''}${v.left ? ` · ${v.left} left unrefined` : ''}${v.missing ? ` · ${v.missing} material(s) without buy orders` : ''}`
        : null;
    } catch (e) {
      r.rep = null;
    }
  });
  if (my !== apRepTok) return;
  const st = fees().st;
  let bestTotal = 0,
    n = 0;
  rows.forEach(r => {
    const s = (r.bw ? r.bw.gross : 0) * (1 - st);
    if (r.rep != null && r.rep > s) {
      bestTotal += r.rep;
      n++;
    } else bestTotal += s;
  });
  AP.rep = { best: bestTotal, n };
  AP.repBusy = false;
  renderAp();
}
// item page card
let repTok = 0;
async function renderRepCard() {
  const card = $('#repCard');
  if (!card || !state.type) return;
  const my = ++repTok,
    id = state.type,
    h = hub();
  let inf;
  try {
    inf = await reproInfo(id);
  } catch (e) {
    card.hidden = true;
    return;
  }
  if (my !== repTok) return;
  if (!inf) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  $('#repT').innerHTML = '<tr><td colspan="4" class="empty">Pricing materials…</td></tr>';
  const qn = inf.portion > 1 ? inf.portion : 100;
  const v = await reproValue(id, qn, h);
  if (my !== repTok || !v) return;
  const st = fees().st,
    b = state.orders ? best(state.orders, h) : {},
    per = v.total / qn,
    instant = b.buy != null ? b.buy * (1 - st) : null,
    listed = b.sell != null ? b.sell * (1 - st - fees().bf) : null;
  const d = instant ? per / instant - 1 : null;
  $('#repSub').textContent =
    `${(v.y * 100).toFixed(1)}% ${v.kind === 'scrap' ? 'scrapmetal' : v.kind} yield${inf.portion > 1 ? ` · materials per ${inf.portion} units (one batch)` : ' · materials per 100 units (the game rounds per stack)'}`;
  $('#repStats').innerHTML = [
    [
      d != null && d > 0.005 ? 'pos' : '',
      'Reprocessed, per unit',
      short(per) + ' ISK',
      v.missing ? `${v.missing} material(s) have no buy orders here` : 'materials sold into buy orders, after tax',
    ],
    ['', 'Sell to a buy order', instant == null ? '—' : short(instant) + ' ISK', 'per unit, after tax'],
    ['', 'List a sell order', listed == null ? '—' : short(listed) + ' ISK', 'per unit, after fees and tax'],
    [
      d == null ? '' : d > 0.005 ? 'pos' : d < -0.005 ? 'neg' : '',
      'Verdict',
      d == null
        ? '—'
        : d > 0.005
          ? `Reprocess +${(d * 100).toFixed(1)}%`
          : d < -0.005
            ? `Sell — reprocessing ${(d * 100).toFixed(1)}%`
            : 'About even',
      'vs selling to a buy order',
    ],
  ]
    .map(([c, l, val, s]) => `<div class="stat ${c}"><span>${l}</span><b>${val}</b><i class="mute">${s}</i></div>`)
    .join('');
  $('#repT').innerHTML = v.lines
    .filter(l => l.amt > 0)
    .map(
      l =>
        `<tr><td><a class="il nm" href="#${l.id}"><img src="${IMG(l.id)}" alt=""><span>${esc(l.n)}</span></a></td><td class="num">${int(l.amt)}</td><td class="num">${isk(l.buy)}</td><td class="num up">${l.buy == null ? '—' : isk(l.val)}</td></tr>`
    )
    .join('');
  $('#repNote').textContent =
    v.kind === 'scrap'
      ? "Modules, ships and loot reprocess at 50% base, +2% per level of Scrapmetal Processing (set it in the Ore seller's Refining setup); structure rigs and implants don't apply. Reprocessing tax from the Refining setup is included."
      : 'Ore, moon ore and ice use your Refining setup (facility, skills, implant, tax). Values use the best buy order for each material at the selected hub.';
}

// ---------- scanner ----------
const SC = { rows: [], sort: 'score', dir: -1, tok: 0 };
$('#scSet').innerHTML =
  `<option value="all">All quick-list items (${ITEMS.length})</option>` +
  CATS.map(c => `<option value="c:${esc(c)}">${esc(c)} (${ITEMS.filter(i => i.c === c).length})</option>`).join('') +
  `<option value="watch">My watchlist</option><option value="custom">Paste my own list…</option>`;
$('#scSet').value = store.get('scSet', 'all');
if (!$('#scSet').value) $('#scSet').value = 'all';
$('#scVol').value = store.get('scVol', 10);
$('#scPct').value = store.get('scPct', 5);
$('#scCustom').value = store.get('scCustom', '');
const scShow = () => {
  $('#scCustom').hidden = $('#scSet').value !== 'custom';
};
scShow();
$('#scSet').addEventListener('change', () => {
  store.set('scSet', $('#scSet').value);
  scShow();
});
$('#scCustom').addEventListener('input', () => store.set('scCustom', $('#scCustom').value));
['scVol', 'scPct'].forEach(id =>
  $('#' + id).addEventListener('input', () => {
    store.set(id, +$('#' + id).value || 0);
    renderScan();
    if (typeof renderHaulScan === 'function') renderHaulScan();
  })
);
document.querySelectorAll('#scStation th[data-k]').forEach(th =>
  th.addEventListener('click', () => {
    const k = th.dataset.k;
    SC.dir = SC.sort === k ? -SC.dir : k === 'n' ? 1 : -1;
    SC.sort = k;
    document.querySelectorAll('#scStation th[data-k]').forEach(x => x.removeAttribute('aria-sort'));
    th.setAttribute('aria-sort', SC.dir > 0 ? 'ascending' : 'descending');
    renderScan();
  })
);
$('#scGo').onclick = async () => {
  const set = $('#scSet').value,
    h = hub(),
    my = ++SC.tok;
  err('');
  let list;
  if (set === 'all') list = ITEMS.map(i => ({ id: i.id, name: i.n }));
  else if (set.startsWith('c:')) list = ITEMS.filter(i => i.c === set.slice(2)).map(i => ({ id: i.id, name: i.n }));
  else if (set === 'watch') list = wl().map(w => ({ id: w.id, name: w.n }));
  else {
    const names = [
      ...new Set(
        $('#scCustom')
          .value.split(/\r?\n/)
          .map(s => s.trim())
          .filter(Boolean)
      ),
    ];
    if (!names.length) {
      $('#scMsg').textContent = 'Paste some item names first.';
      $('#scProgRow').hidden = false;
      return;
    }
    try {
      const m = await resolveNames(names);
      list = [...m.values()].map(t => ({ id: t.id, name: t.name }));
      const miss = names.length - list.length;
      if (miss) err(`${miss} name${miss > 1 ? 's were' : ' was'} not recognised and skipped.`);
    } catch (e) {
      err(e.message);
      return;
    }
  }
  if (!list.length) {
    $('#scMsg').textContent = 'Nothing to scan in that set.';
    $('#scProgRow').hidden = false;
    return;
  }
  if (SC.mode === 'haul') return scHaul(list, my);
  SC.rows = [];
  SC.hub = h;
  $('#scProgRow').hidden = false;
  $('#scGo').disabled = true;
  let done = 0,
    fails = 0;
  const bar = $('#scProg').firstElementChild;
  bar.style.width = '0';
  await pool(list, 6, async it => {
    if (my !== SC.tok) return;
    try {
      const [o, hist] = await Promise.all([getOrders(h.r, it.id), getHistory(h.r, it.id)]);
      const b = best(o, h, true),
        l30 = hist.slice(-30),
        vol = l30.length ? l30.reduce((a, p) => a + p.volume, 0) / 30 : 0,
        avgP = l30.length ? l30.reduce((a, p) => a + p.average, 0) / l30.length : 0;
      SC.rows.push({
        id: it.id,
        n: it.name,
        buy: b.buy,
        sell: b.sell,
        vol,
        isk: vol * avgP,
        odd: scOdd(b, tradedBand(hist)),
      });
    } catch (e) {
      fails++;
    }
    done++;
    if (my === SC.tok) {
      bar.style.width = (100 * done) / list.length + '%';
      $('#scMsg').textContent = `Scanned ${done} of ${list.length} at ${h.n}${fails ? ` · ${fails} failed` : ''}…`;
      if (done % 10 === 0 || done === list.length) renderScan();
    }
  });
  if (my !== SC.tok) return;
  $('#scGo').disabled = false;
  $('#scMsg').textContent = `Scanned ${list.length} items at ${h.n} station${fails ? ` · ${fails} failed` : ''}.`;
  renderScan();
};
// ---------- hub to hub: buy now from sell orders at one hub, sell now into buy orders at another ----------
const SCH = { rows: [], sort: 'profit', dir: -1 };
SC.mode = store.get('scMode', 'haul');
function scMode(m) {
  SC.mode = m;
  store.set('scMode', m);
  document.querySelectorAll('#scModes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m));
  document.querySelectorAll('#v-scan [data-sc]').forEach(el => (el.hidden = el.dataset.sc !== m));
  $('#scIntroH').hidden = m !== 'haul';
  $('#scIntroS').hidden = m !== 'station';
  $('#scHaul').hidden = m !== 'haul';
  $('#scStation').hidden = m !== 'station';
}
document.querySelectorAll('#scModes button').forEach(b => (b.onclick = () => scMode(b.dataset.m)));
$('#scCargo').value = store.get('scCargo', store.get('cargo', 60000));
$('#scRoute').value = store.get('scRoute', 'secure');
$('#scMinP').value = store.get('scMinP', 1000000);
['scCargo', 'scMinP'].forEach(id =>
  $('#' + id).addEventListener('input', () => {
    store.set(id, +$('#' + id).value || 0);
    if (id === 'scMinP') renderHaulScan();
  })
);
$('#scRoute').addEventListener('change', () => store.set('scRoute', $('#scRoute').value));
scMode(SC.mode);
document.querySelectorAll('#scHaul th[data-k]').forEach(th =>
  th.addEventListener('click', () => {
    const k = th.dataset.k;
    SCH.dir = SCH.sort === k ? -SCH.dir : ['n', 'from', 'to', 'j'].includes(k) ? 1 : -1;
    SCH.sort = k;
    document.querySelectorAll('#scHaul th[data-k]').forEach(x => x.removeAttribute('aria-sort'));
    th.setAttribute('aria-sort', SCH.dir > 0 ? 'ascending' : 'descending');
    renderHaulScan();
  })
);
async function scHaul(list, my) {
  const hubs = HUBS.filter(h => h.s),
    cap = +$('#scCargo').value || Infinity, // empty box: no cargo limit
    flag = $('#scRoute').value,
    st = fees().st,
    bar = $('#scProg').firstElementChild,
    J = new Map();
  SCH.rows = [];
  SCH.cap = cap;
  $('#scProgRow').hidden = false;
  $('#scGo').disabled = true;
  bar.style.width = '0';
  $('#scMsg').textContent = 'Working out jumps between hubs…';
  for (const a of hubs)
    for (const b of hubs)
      if (a !== b && a.sys && b.sys) J.set(a.k + b.k, await routeLen(a.sys, b.sys, flag).catch(() => null));
  let done = 0,
    fails = 0;
  await pool(list, 4, async it => {
    if (my !== SC.tok) return;
    try {
      if (isGlobal(it.id)) throw new Error('global market');
      const vol = await volOf(it.id).catch(() => 0),
        book = {};
      await Promise.all(hubs.map(async h => (book[h.k] = best(await getOrders(h.r, it.id), h, true))));
      let top = null;
      for (const a of hubs)
        for (const b of hubs) {
          if (a === b || !book[a.k].s.length || !book[b.k].b.length) continue;
          const r = haul(book[a.k], book[b.k], cap, vol, st);
          if (r.units > 0 && r.profit > 0 && (!top || r.profit > top.r.profit)) top = { a, b, r };
        }
      if (top) {
        const { a, b, r } = top,
          j = J.get(a.k + b.k);
        const risk = j == null ? null : await routeRisk(a.sys, b.sys, flag, r.cost).catch(() => null);
        SCH.rows.push({
          risk,
          kills: risk ? (risk.lvl === 'low' ? 1e6 : 0) + (risk.worst ? risk.worst.k * 1000 : 0) + risk.kills : null,
          id: it.id,
          n: it.name,
          a,
          b,
          from: a.n,
          to: b.n,
          units: r.units,
          cost: r.cost,
          profit: r.profit,
          pct: r.profit / r.cost,
          pb: r.cost / r.units,
          ps: r.rev / r.units,
          full: r.full,
          m3: r.m3,
          j: j == null ? null : j,
          pj: j > 0 ? r.profit / j : null,
        });
      }
    } catch (e) {
      if (!/global market/.test(e.message)) fails++;
    }
    done++;
    if (my === SC.tok) {
      bar.style.width = (100 * done) / list.length + '%';
      $('#scMsg').textContent =
        `Checked ${done} of ${list.length} across ${hubs.length} hubs${fails ? ` · ${fails} failed` : ''}…`;
      if (done % 10 === 0 || done === list.length) renderHaulScan();
    }
  });
  if (my !== SC.tok) return;
  $('#scGo').disabled = false;
  $('#scMsg').textContent =
    `Checked ${list.length} items across ${hubs.length} hubs${fails ? ` · ${fails} failed` : ''}, ${isFinite(cap) ? int(cap) + ' m³ cargo' : 'no cargo limit'}.`;
  renderHaulScan();
}
function renderHaulScan() {
  const minP = +$('#scMinP').value || 0,
    minPct = (+$('#scPct').value || 0) / 100;
  const rows = SCH.rows.filter(r => r.profit >= minP && r.pct >= minPct).sort(byKey(SCH.sort, SCH.dir));
  $('#scHT').innerHTML = rows.length
    ? rows
        .map(
          r =>
            `<tr><td><a class="il nm" href="#${r.id}"><img src="${IMG(r.id)}" alt=""><span>${esc(r.n)}</span></a></td><td>${esc(r.from)}</td><td class="num" title="${isk(r.pb)}">${short(r.pb)}</td><td>${esc(r.to)}</td><td class="num" title="${isk(r.ps)}">${short(r.ps)}</td><td class="num" title="${r.full ? 'Cargo is the limit' : 'The order books run out first'}">${int(r.units)}${r.full ? ' <span class="mute">(full)</span>' : ''}</td><td class="num">${short(r.cost)}</td><td class="num up"><b>+${short(r.profit)}</b></td><td class="num up">${pct(r.pct)}</td><td class="num">${r.j == null ? '—' : int(r.j)}${wpBtn([r.a.s, r.b.s], `a route: buy in ${r.from}, then sell in ${r.to}`)}</td><td>${riskCell(r.risk)}</td><td class="num">${r.pj == null ? '—' : short(r.pj)}</td></tr>`
        )
        .join('')
    : `<tr><td colspan="12" class="empty">${SCH.rows.length ? 'No trades pass the filters — lower the minimum profit or margin.' : SC.tok ? 'No hub pays more in buy orders than another hub charges in sell orders for these items right now.' : 'Pick an item set and run a scan.'}</td></tr>`;
}
// Why a spread can't be traded: the top buy order sits far below anything that has actually sold in the last two
// weeks (no one will sell into it), or the cheapest sell order sits far above anything that has bought.
const SC_LO = 0.75,
  SC_HI = 1.33;
function scOdd(b, band) {
  if (!band) return null;
  if (b.buy != null && band.lo && b.buy < band.lo * SC_LO)
    return `The top buy order (${short(b.buy)}) is far below anything that traded in the last two weeks (daily lows around ${short(band.lo)}), so nobody will sell into it.`;
  if (b.sell != null && band.hi && b.sell > band.hi * SC_HI)
    return `The cheapest sell order (${short(b.sell)}) is far above anything that traded in the last two weeks (daily highs around ${short(band.hi)}), so it won't sell at that price.`;
  return null;
}
$('#scOdd').checked = store.get('scOdd', false);
$('#scOdd').addEventListener('change', () => {
  store.set('scOdd', $('#scOdd').checked);
  renderScan();
});
function renderScan() {
  if (!SC.rows.length) return;
  const showOdd = $('#scOdd').checked,
    nOdd = SC.rows.filter(r => r.odd).length;
  $('#scOddMsg').textContent = nOdd
    ? `${nOdd} item${nOdd > 1 ? 's have' : ' has'} a buy or sell order priced far from any recent trade, so the margin isn't real — ${showOdd ? 'shown with ⚠' : 'hidden'}.`
    : '';
  const minV = +$('#scVol').value || 0,
    minP = (+$('#scPct').value || 0) / 100;
  const rows = SC.rows
    .map(r => {
      const m = netMargin(r.buy, r.sell, SC.hub);
      return Object.assign({}, r, {
        net: m.net,
        pct: m.p,
        score: m.net != null && m.net > 0 ? m.net * r.vol : m.net == null ? null : 0,
      });
    })
    .filter(r => r.vol >= minV && (r.pct ?? -Infinity) >= minP && (showOdd || !r.odd));
  const k = SC.sort,
    d = SC.dir;
  rows.sort(byKey(k, d));
  $('#scT').innerHTML = rows.length
    ? rows
        .map(
          r =>
            `<tr><td><a class="il nm" href="#${r.id}"><img src="${IMG(r.id)}" alt=""><span>${esc(r.n)}</span>${r.odd ? `<span class="warnc" title="${esc(r.odd)}" aria-label="${esc(r.odd)}">⚠</span>` : ''}</a></td><td class="num" title="${isk(r.buy)}">${short(r.buy)}</td><td class="num" title="${isk(r.sell)}">${short(r.sell)}</td><td class="num ${r.net > 0 ? 'up' : 'dn'}" title="${isk(r.net)}">${short(r.net)}</td><td class="num ${r.pct > 0 ? 'up' : 'dn'}">${pct(r.pct)}</td><td class="num">${int(r.vol)}</td><td class="num mute">${short(r.isk)}</td><td class="num"><b>${short(r.score)}</b></td></tr>`
        )
        .join('')
    : `<tr><td colspan="8" class="empty">No items pass the filters — lower the minimum volume or margin.</td></tr>`;
}

// ---------- ore seller ----------
const homeCache = new Map();
async function resolveSystem(name) {
  const k = name.trim().toLowerCase();
  if (homeCache.has(k)) return homeCache.get(k);
  try {
    await brMap();
    const id = BR.map.byName.get(k);
    if (id) {
      const s = BR.map.sys[id],
        out = { id, name: s[0], region: s[1], sec: s[2] };
      homeCache.set(k, out);
      return out;
    }
  } catch (e) {}
  const r = await esi('/universe/ids/', { method: 'POST', body: [name.trim()], ttl: 864e5 });
  const sy = r.data?.systems?.[0];
  if (!sy) return null;
  const si = await esi(`/universe/systems/${sy.id}/`, { ttl: 864e5 });
  const c = await esi(`/universe/constellations/${si.data.constellation_id}/`, { ttl: 864e5 });
  const out = { id: sy.id, name: sy.name, region: c.data.region_id, sec: si.data.security_status };
  homeCache.set(k, out);
  return out;
}
// Jumps between two systems from CCP's star map (data/systems.json), counted in the browser.
// ESI's old GET /route is being retired (CCP moved route-finding to POST /route in Sept 2025).
async function routeLen(a, b, flag) {
  if (a === b) return 0;
  await brMap();
  const hs = flag === 'secure' && brHigh(a);
  const j = brJumps(a, b, hs);
  return isFinite(j) ? j : null;
}
function walkBuys(orders, Q, st) {
  let left = Q,
    gross = 0,
    low = null;
  for (const o of orders) {
    if (left <= 0) break;
    const n = Math.min(left, o.volume_remain);
    if ((o.min_volume || 1) > n) continue; // EVE won't fill a buy order below its minimum quantity
    gross += n * o.price;
    left -= n;
    low = o.price;
  }
  const units = Q - left;
  return { units, gross, net: gross * (1 - st), avg: units ? gross / units : null, low };
}
async function nearBuys(home, orders) {
  const out = [],
    need = [];
  for (const o of orders) {
    if (!o.is_buy_order) continue;
    if (o.range === 'region' || o.system_id === home.id) {
      out.push(o);
      continue;
    }
    if (+o.range > 0) need.push(o);
  }
  need.sort((a, b) => b.price - a.price);
  const sys = [...new Set(need.map(o => o.system_id))].slice(0, 30),
    J = new Map();
  await pool(sys, 4, async x => {
    try {
      J.set(x, await routeLen(home.id, x, 'shortest'));
    } catch (e) {}
  });
  need.forEach(o => {
    const j = J.get(o.system_id);
    if (j != null && j <= +o.range) out.push(o);
  });
  return out.sort((a, b) => b.price - a.price);
}
$('#orIn').value = store.get('orIn', '');
$('#orSys').value = store.get('orSys', '');
$('#orCargo').value = store.get('orCargo', 60000);
$('#orRoute').value = store.get('routeF', 'shortest');
$('#orComp').value = store.get('orComp', '1');
$('#orIn').addEventListener('input', () => store.set('orIn', $('#orIn').value));
$('#orSys').addEventListener('input', () => store.set('orSys', $('#orSys').value));
$('#orCargo').addEventListener('input', () => store.set('orCargo', +$('#orCargo').value || 0));
$('#orRoute').addEventListener('change', () => {
  store.set('routeF', $('#orRoute').value);
  $('#routeF').value = $('#orRoute').value;
});
$('#orComp').addEventListener('change', () => store.set('orComp', $('#orComp').value));
const OR = { res: null };
$('#orGo').onclick = async () => {
  await sdeReady();
  const list = parseList($('#orIn').value);
  if (!list.length) {
    $('#orBad').hidden = false;
    $('#orBad').textContent = 'Paste some ore first.';
    return;
  }
  const btn = $('#orGo'),
    bar = $('#orProg').firstElementChild,
    msg = $('#orMsg'),
    bad = [];
  btn.disabled = true;
  $('#orProgRow').hidden = false;
  bar.style.width = '3%';
  $('#orBad').hidden = true;
  err('');
  const f = fees(),
    cargo = +$('#orCargo').value || 0,
    flag = $('#orRoute').value,
    compare = $('#orComp').value === '1';
  try {
    let home = null;
    const sn = $('#orSys').value.trim();
    if (sn) {
      msg.textContent = 'Finding your home system…';
      home = await resolveSystem(sn);
      if (!home) bad.push(`Home system “${sn}” not found — skipped nearby orders and jumps.`);
    }
    // merge raw/compressed of the same ore
    const ores = new Map();
    for (const x of list) {
      const base = x.name.replace(/^compressed\s+/i, '').trim(),
        k = base.toLowerCase();
      if (!ores.has(k)) ores.set(k, { base, qty: 0, comp: false, raw: false });
      const o = ores.get(k);
      o.qty += x.qty;
      if (/^compressed\s/i.test(x.name)) o.comp = true;
      else o.raw = true;
    }
    const names = [];
    ores.forEach(o => {
      if (compare || o.raw) names.push(o.base);
      if (compare || o.comp) names.push('Compressed ' + o.base);
    });
    msg.textContent = 'Matching names…';
    const ids = await resolveNames(names);
    const HJ = {};
    if (home)
      await Promise.all(
        HUBS.map(async h => {
          try {
            HJ[h.k] = await routeLen(home.id, h.sys, flag);
          } catch (e) {
            HJ[h.k] = null;
          }
        })
      );
    const nearRegionHub = home ? HUBS.find(h => h.r === home.region) : null;
    const out = [];
    let done = 0;
    const arr = [...ores.values()];
    for (const o of arr) {
      msg.textContent = `Pricing ${o.base} (${done + 1} of ${arr.length})…`;
      const forms = [];
      const rawT = ids.get(o.base.toLowerCase()),
        compT = ids.get(('Compressed ' + o.base).toLowerCase());
      if (rawT && (compare || o.raw)) forms.push({ f: 'Raw', t: rawT });
      if (compT && (compare || o.comp)) forms.push({ f: 'Compressed', t: compT });
      if (!forms.length) {
        bad.push(`Not recognised: ${o.base}`);
        done++;
        continue;
      }
      const opts = [],
        splits = [],
        lists = [];
      for (const fm of forms) {
        const id = fm.t.id,
          vol = await volOf(id).catch(() => 0);
        fm.vol = vol;
        const per = {};
        await pool(HUBS, 5, async h => {
          try {
            const [ord, hist] = await Promise.all([getOrders(h.r, id), getHistory(h.r, id)]);
            per[h.k] = { ord, hist };
          } catch (e) {
            per[h.k] = null;
          }
        });
        let near = [];
        if (home) {
          try {
            const ord =
              nearRegionHub && per[nearRegionHub.k] ? per[nearRegionHub.k].ord : await getOrders(home.region, id);
            near = await nearBuys(home, ord);
          } catch (e) {}
        }
        const pool_ = new Map();
        for (const h of HUBS) {
          const p = per[h.k];
          if (!p) continue;
          const buys = p.ord.filter(x => x.is_buy_order && x.location_id === h.s).sort((a, b) => b.price - a.price);
          buys.forEach(x => {
            if (!pool_.has(x.order_id)) pool_.set(x.order_id, { o: x, w: h.n, h });
          });
          const w = walkBuys(buys, o.qty, f.st),
            trips = cargo > 0 ? Math.ceil((w.units * vol) / cargo) : null,
            j = HJ[h.k];
          const flown = j != null && trips ? j * (2 * trips - 1) : j === 0 ? 0 : null;
          opts.push({ w: h.n, h, form: fm.f, id, vol, ...w, j, trips, flown });
          const sells = p.ord.filter(x => !x.is_buy_order && x.location_id === h.s).sort((a, b) => a.price - b.price);
          const l30 = p.hist.slice(-30),
            dv = l30.length ? l30.reduce((a, q) => a + q.volume, 0) / 30 : 0;
          if (sells.length) {
            const lp = under(sells[0].price);
            lists.push({
              w: h.n,
              form: fm.f,
              price: lp,
              net: lp * o.qty * (1 - fees(h).bf - f.st),
              days: dv > 0 ? o.qty / dv : null,
              j,
            });
          }
        }
        if (near.length) {
          near.forEach(x => pool_.set(x.order_id, { o: x, w: 'Near you', h: null }));
          const w = walkBuys(near, o.qty, f.st);
          opts.push({ w: 'Near you', h: null, form: fm.f, id, vol, ...w, j: 0, trips: 0, flown: 0 });
        }
        // best split across all places
        const all = [...pool_.values()].sort((a, b) => b.o.price - a.o.price);
        let left = o.qty;
        const grp = new Map();
        for (const x of all) {
          if (left <= 0) break;
          const n = Math.min(left, x.o.volume_remain);
          if ((x.o.min_volume || 1) > n) continue;
          left -= n;
          const g = grp.get(x.w) || { w: x.w, h: x.h, units: 0, gross: 0 };
          g.units += n;
          g.gross += n * x.o.price;
          grp.set(x.w, g);
        }
        const parts = [...grp.values()].sort((a, b) => b.gross - a.gross);
        splits.push({
          form: fm.f,
          parts,
          units: o.qty - left,
          net: parts.reduce((a, g) => a + g.gross, 0) * (1 - f.st),
        });
      }
      const inf = oreInfo(o.base);
      let rsplit = null;
      if (inf) {
        const r = refineOut(inf, o.qty);
        if (r.batches > 0)
          for (const h of HUBS) {
            try {
              let gross = 0,
                fillMin = 1,
                m3 = 0;
              const parts = [];
              for (const [m, amt] of Object.entries(r.out)) {
                if (!amt) continue;
                const b = await minBest(h, m),
                  w = walkBuys(b.b, amt, 0);
                gross += w.gross;
                fillMin = Math.min(fillMin, w.units / amt);
                let v = 0.01;
                try {
                  v = await volOf(await matId(m));
                } catch (e) {}
                m3 += amt * v;
                parts.push(`${int(amt)} ${m}`);
              }
              const trips = cargo > 0 ? Math.ceil(m3 / cargo) : null,
                j = HJ[h.k],
                flown = j != null && trips ? j * (2 * trips - 1) : j === 0 ? 0 : null;
              opts.push({
                w: h.n,
                h,
                form: 'Refined',
                id: null,
                vol: 0,
                units: Math.round(o.qty * fillMin),
                gross,
                net: gross * (1 - f.st),
                avg: gross / o.qty,
                low: null,
                j,
                trips,
                flown,
                r,
                mins: parts.join(', '),
              });
            } catch (e) {}
          }
        // refined, each mineral sold at its own best hubs (pool every hub's buy orders per mineral)
        if (r.batches > 0) {
          try {
            let gross = 0,
              fill = 1;
            const byHub = new Map();
            for (const [m, amt] of Object.entries(r.out)) {
              if (!amt) continue;
              const pl = [];
              for (const h of HUBS) {
                try {
                  (await minBest(h, m)).b.forEach(x =>
                    pl.push({ p: x.price, q: x.volume_remain, mv: x.min_volume || 1, h: h.n })
                  );
                } catch (e) {}
              }
              pl.sort((a, b) => b.p - a.p);
              let left = amt;
              for (const x of pl) {
                if (left <= 0) break;
                const n = Math.min(left, x.q);
                if (x.mv > n) continue;
                left -= n;
                gross += n * x.p;
                byHub.set(x.h, (byHub.get(x.h) || 0) + n * x.p);
              }
              fill = Math.min(fill, (amt - left) / amt);
            }
            rsplit = {
              gross,
              net: gross * (1 - f.st),
              r,
              fill,
              parts: [...byHub.entries()].sort((a, b) => b[1] - a[1]),
            };
          } catch (e) {}
        }
      }
      out.push({ o, forms, opts, splits, lists, rsplit });
      done++;
      bar.style.width = 3 + (97 * done) / arr.length + '%';
    }
    OR.res = { out, home, cargo, flag };
    renderOre();
    msg.textContent = `Planned ${out.length} ore type${out.length === 1 ? '' : 's'}${home ? ` from ${home.name}` : ''}.`;
  } catch (e) {
    err(e.message);
    msg.textContent = '';
  }
  if (bad.length) {
    $('#orBad').hidden = false;
    $('#orBad').textContent = bad.join(' · ');
  }
  btn.disabled = false;
  setTimeout(() => {
    $('#orProgRow').hidden = !$('#orMsg').textContent;
  }, 0);
};
// What one more level of each refining skill would add to this sale. Refined output grows in proportion to yield,
// so each ore's refined value is scaled by the yield change (about right: more minerals walk a little further down
// the buy orders). A skill only earns where refining beats selling, so the gain is best mix after minus before.
function orTrain(rows) {
  const R = rows.filter(x => x.r && x.inf);
  if (!R.length) return '';
  const fam = x => (x.inf.sk && SD.sk ? 'sk' + x.inf.sk : 'cat' + x.inf.cat),
    famName = x =>
      x.inf.sk && SD.sk
        ? sdName(x.inf.sk)
        : x.inf.cat === 'moon'
          ? 'Moon ore processing'
          : x.inf.cat === 'ice'
            ? 'Ice Processing'
            : 'Ore processing',
    step = (k, L) => (1 + k * Math.min(5, L + 1)) / (1 + k * L),
    toV = (k, L) => (1 + k * 5) / (1 + k * L),
    mix = f => rows.reduce((a, x) => a + Math.max(x.s.net, x.r && x.inf ? x.r.net * f(x) : 0), 0),
    now = mix(() => 1);
  const skills = [
    { n: 'Reprocessing', L: +RS.r || 0, k: 0.03, hit: () => true },
    { n: 'Reprocessing Efficiency', L: +RS.re || 0, k: 0.02, hit: () => true },
  ];
  const seen = new Set();
  R.forEach(x => {
    const id = fam(x);
    if (x.inf.sk === 0 || seen.has(id)) return; // no processing skill exists for this ore
    seen.add(id);
    skills.push({ n: famName(x), L: rsLevel(x.inf.cat, x.inf.sk), k: 0.02, hit: y => y.inf && fam(y) === id });
  });
  const out = skills.map(sk => {
    if (sk.L >= 5) return { sk, gain: 0, max: true, flips: [] };
    const f = x => (sk.hit(x) ? step(sk.k, sk.L) : 1),
      flips = R.filter(x => x.r.net < x.s.net && x.r.net * f(x) >= x.s.net).map(x => x.o.base);
    return { sk, gain: mix(f) - now, flips };
  });
  const allV = mix(x => skills.filter(sk => sk.hit(x)).reduce((a, sk) => a * toV(sk.k, sk.L), 1)) - now;
  const trs = out
    .sort((a, b) => b.gain - a.gain || a.sk.n.localeCompare(b.sk.n))
    .map(
      ({ sk, gain, max, flips }) =>
        `<tr><td>${esc(sk.n)}</td><td class="num">${LVL[sk.L]}</td><td class="num">${max ? '<span class="mute">trained</span>' : gain > 0.5 ? `<b class="up">+${short(gain)}</b> <span class="mute">at ${LVL[sk.L + 1]}</span>` : '<span class="mute">nothing on this sale</span>'}</td><td class="mute" style="font-size:13px">${flips.length ? `makes refining ${esc(flips.join(', '))} better than selling` : !max && gain <= 0.5 ? 'you’d sell these ores anyway' : ''}</td></tr>`
    )
    .join('');
  return `<h3 style="margin-top:16px">What training would add to this sale</h3>
    <div class="scroll" style="max-height:none"><table><thead><tr><th>Skill</th><th class="num">Your level</th><th class="num">One more level adds</th><th></th></tr></thead><tbody>${trs}
    <tr class="best"><td><b>All refining skills at V</b></td><td></td><td class="num">${allV > 0.5 ? `<b class="up">+${short(allV)}</b>` : '<span class="mute">nothing more</span>'}</td><td></td></tr></tbody></table></div>
    <div class="note">About, for this sale at today's prices: refined output grows with yield, so each ore's refined value is scaled up. Reprocessing adds 3% yield per level and Reprocessing Efficiency and each ore processing skill 2%. Only ores where refining beats selling count. Change a level in Refining setup and press Plan sale to see the exact numbers.</div>`;
}
function renderOreCmp(out) {
  const rows = out.map(({ o, opts, splits, rsplit }) => {
    const sale = opts.filter(x => x.form !== 'Refined').sort((a, b) => b.net - a.net)[0],
      sp = splits.slice().sort((a, b) => b.net - a.net)[0];
    let s = {
      net: sale ? sale.net : 0,
      where: sale ? `${sale.w} · ${sale.form.toLowerCase()}` : '—',
      full: sale ? sale.units >= o.qty : false,
    };
    if (sp && sp.parts.length > 1 && sp.net > s.net)
      s = {
        net: sp.net,
        where: `split: ${sp.parts
          .slice(0, 3)
          .map(g => g.w)
          .join(' + ')} · ${sp.form.toLowerCase()}`,
        full: sp.units >= o.qty,
      };
    const rh = opts.filter(x => x.form === 'Refined').sort((a, b) => b.net - a.net)[0];
    let r = rh ? { net: rh.net, where: rh.w, y: rh.r.y, full: rh.units >= o.qty, left: rh.r.left } : null;
    if (rsplit && (!r || rsplit.net > r.net))
      r = {
        net: rsplit.net,
        where: `minerals split: ${rsplit.parts
          .slice(0, 3)
          .map(p => p[0])
          .join(' + ')}`,
        y: rsplit.r.y,
        full: rsplit.fill >= 0.999,
        left: rsplit.r.left,
      };
    const inf = oreInfo(o.base),
      diff = r ? r.net - s.net : null,
      pc = r && s.net ? diff / s.net : null;
    return { o, s, r, inf, diff, pc };
  });
  const tSell = rows.reduce((a, x) => a + x.s.net, 0),
    tRef = rows.reduce((a, x) => a + (x.r ? x.r.net : x.s.net), 0),
    tMix = rows.reduce((a, x) => a + Math.max(x.s.net, x.r ? x.r.net : 0), 0);
  const refN = rows.filter(x => x.r && x.pc > 0.005),
    sellN = rows.filter(x => x.r && x.pc < -0.005);
  const verdict = x =>
    !x.r
      ? `<span class="mute">${x.inf ? 'Too few to refine' : 'Not refinable here'}</span>`
      : x.pc > 0.005
        ? `<b style="color:var(--acc)">Refine</b> <span class="mute">+${(x.pc * 100).toFixed(1)}%</span>`
        : x.pc < -0.005
          ? `<b class="up">Sell</b> <span class="mute">refining ${(x.pc * 100).toFixed(1)}%</span>`
          : '<span class="mute">About even</span>';
  const warn = v =>
    v.full ? '' : ' <span class="dn" title="The buy orders there can\'t absorb all of it">(partial)</span>';
  $('#orCmp').innerHTML = `<div class="card" style="background:var(--panel2);padding:14px">
    <h2 style="font-size:22px">Sell vs refine</h2>
    <div class="arb" style="margin:10px 0">${
      rows.length > 1 || refN.length || sellN.length
        ? `<b>Best mix:</b> ${refN.length ? `refine ${refN.map(x => esc(x.o.base)).join(', ')}` : ''}${refN.length && sellN.length ? '; ' : ''}${sellN.length ? `sell ${sellN.map(x => esc(x.o.base)).join(', ')}` : ''}${!refN.length && !sellN.length ? 'selling and refining come out about even' : ''} → <b class="up">${short(tMix)} ISK</b>${[
            tMix - tSell > 1 ? `<span class="up">+${short(tMix - tSell)}</span> over selling everything` : '',
            tMix - tRef > 1 ? `<span class="up">+${short(tMix - tRef)}</span> over refining everything` : '',
          ]
            .filter(Boolean)
            .map((t, i) => (i ? ' and ' : ', ') + t)
            .join('')}.`
        : ''
    }</div>
    <div class="scroll" style="max-height:none"><table><thead><tr><th>Ore</th><th class="num">Units</th><th class="num">Best sale</th><th>Where</th><th class="num">Refined &amp; sold</th><th>Where</th><th class="num">Difference</th><th>Verdict</th></tr></thead><tbody>
    ${rows.map(x => `<tr><td><b>${esc(x.o.base)}</b></td><td class="num">${int(x.o.qty)}</td><td class="num"><b>${short(x.s.net)}</b>${warn(x.s)}</td><td class="mute" style="font-size:13px">${esc(x.s.where)}</td><td class="num">${x.r ? `<b>${short(x.r.net)}</b>${warn(x.r)}` : '—'}</td><td class="mute" style="font-size:13px">${x.r ? `${esc(x.r.where)} · ${(x.r.y * 100).toFixed(1)}% yield${x.r.left ? ` · ${int(x.r.left)} left unrefined` : ''}` : ''}</td><td class="num ${x.diff == null ? '' : x.diff >= 0 ? 'up' : 'dn'}">${x.diff == null ? '—' : (x.diff >= 0 ? '+' : '') + short(x.diff)}</td><td>${verdict(x)}</td></tr>`).join('')}
    <tr class="best"><td><b>All ore</b></td><td></td><td class="num"><b>${short(tSell)}</b></td><td class="mute" style="font-size:13px">sell everything</td><td class="num"><b>${short(tRef)}</b></td><td class="mute" style="font-size:13px">refine everything that can be</td><td class="num ${tRef - tSell >= 0 ? 'up' : 'dn'}">${(tRef - tSell >= 0 ? '+' : '') + short(tRef - tSell)}</td><td><b class="up">Best mix ${short(tMix)}</b></td></tr>
    </tbody></table></div>
    ${orTrain(rows)}
    <div class="note">All values after your sales tax, working down real buy orders. Refined values use your Refining setup and assume you refine before hauling; the minerals are tiny, so hauling them is cheap. “Minerals split” sells each mineral at whichever hubs pay most for it. Leftover units under one batch aren't counted in the refined value.</div></div>`;
}
async function renderOreRoute(home) {
  const row = $('#orWpRow'),
    d = OR.dests || [];
  row.hidden = !d.length;
  if (!d.length) return;
  OR.route = await orderStops(home.id, d, $('#orRoute').value === 'secure');
  $('#orWp').textContent =
    OR.route.length > 1 ? `Send sale route to autopilot (${OR.route.length} stops)` : 'Set destination for this sale';
  $('#orWpTxt').textContent =
    (OR.route.length > 1 ? 'Stops, nearest first from ' + home.name + ': ' : 'Sell at ') +
    OR.route.map(s => `${s.name} (${s.ores.join(', ')})`).join(' → ') +
    '. Each ore goes to its best single place; EVE must be running and logged in.';
}
$('#orWp').onclick = () => {
  if (OR.route)
    sendWaypoints(
      OR.route.map(s => s.loc),
      $('#orWp'),
      'the sale route',
      $('#orWpMsg')
    );
};
function renderOre() {
  const R_ = OR.res;
  if (!R_) return;
  const { out, home } = R_;
  renderOreCmp(out);
  const fmtJ = x =>
    x.w === 'Near you'
      ? 'none'
      : x.j === 0
        ? 'none — in your system'
        : x.j == null
          ? '—'
          : `${x.trips} trip${x.trips === 1 ? '' : 's'} · ${int(x.flown)} jumps`;
  let tBest = 0,
    tSplit = 0,
    tNear = 0,
    vRaw = 0,
    vComp = 0;
  $('#orOut').innerHTML = out
    .map(({ o, forms, opts, splits, lists }) => {
      const byNet = opts.slice().sort((a, b) => b.net - a.net),
        b1 = byNet[0],
        nearB = byNet.filter(x => x.w === 'Near you')[0];
      const sp = splits.slice().sort((a, b) => b.net - a.net)[0];
      const perJ = opts.filter(x => x.flown > 0 && x.units > 0).sort((a, b) => b.net / b.flown - a.net / a.flown)[0];
      const lst = lists.slice().sort((a, b) => b.net - a.net)[0];
      tBest += b1 ? b1.net : 0;
      tSplit += Math.max(sp ? sp.net : 0, b1 ? b1.net : 0);
      tNear += nearB ? nearB.net : 0;
      forms.forEach(fm => {
        if (fm.f === 'Raw') vRaw += o.qty * fm.vol;
        else vComp += o.qty * fm.vol;
      });
      const head = forms
        .map(fm => `<span class="pill ${fm.f === 'Compressed' ? 'c' : ''}">${fm.f}: ${int(o.qty * fm.vol)} m³</span>`)
        .join(' ');
      const lines = [];
      if (b1)
        lines.push(
          `<b class="up">Most ISK in one place:</b> ${esc(b1.w)}${wpBtn([b1.h ? b1.h.s : home.id], `${b1.h ? b1.h.n : home.name} as your destination`)}, ${b1.form.toLowerCase()} — <b>${short(b1.net)} ISK</b> after tax${b1.units < o.qty ? ` <span class="dn">(only ${int(b1.units)} of ${int(o.qty)} units fill)</span>` : ''}, average ${isk(b1.avg)}${b1.w !== 'Near you' && b1.j != null ? `, ${fmtJ(b1)}` : ''}.`
        );
      if (nearB && nearB !== b1)
        lines.push(
          `<b>No hauling:</b> sell near ${esc(home.name)}, ${nearB.form.toLowerCase()} — ${short(nearB.net)} ISK${nearB.units < o.qty ? ` (${int(nearB.units)} units fill)` : ''}, ${short(b1.net - nearB.net)} less than the best.`
        );
      if (sp && b1 && sp.parts.length > 1 && sp.net > b1.net * 1.005)
        lines.push(
          `<b>Best split (${sp.form.toLowerCase()}):</b> ${sp.parts.map(g => `${esc(g.w)} ${Math.round((g.units / o.qty) * 100)}%`).join(' · ')} → ${short(sp.net)} ISK, <span class="up">+${short(sp.net - b1.net)}</span> over one place.`
        );
      const ref = byNet.find(x => x.form === 'Refined');
      const rs = out.find(z => z.o === o).rsplit;
      if (ref && rs && rs.net > ref.net * 1.002)
        lines.push(
          `<b>Refine, selling each mineral where it pays most:</b> ${short(rs.net)} ISK (${rs.parts
            .slice(0, 4)
            .map(p => `${esc(p[0])} ${short(p[1])}`)
            .join(' · ')}), <span class="up">+${short(rs.net - ref.net)}</span> over one hub.`
        );
      if (ref)
        lines.push(
          `<b>Refine and sell minerals:</b> ${esc(ref.w)} — ${short(ref.net)} ISK at your ${(ref.r.y * 100).toFixed(1)}% net yield (${int(ref.r.batches)} ${ref.r.P === 1 ? 'units' : 'batches'}${ref.r.left ? `, ${int(ref.r.left)} units left unrefined` : ''})${ref.units < o.qty * 0.995 ? ` <span class="dn">— buy orders there only absorb about ${Math.round((ref.units / o.qty) * 100)}% of the minerals</span>` : ''} <span class="mute" title="${esc(ref.mins)}">· ${esc(ref.mins)}</span>. ${ref === b1 ? '<span class="up">That\'s the best option.</span>' : `<span class="dn">${short(b1.net - ref.net)} less</span> than the best ore sale.`}`
        );
      else if (oreInfo(o.base) && o.qty < (oreInfo(o.base).portion || 100))
        lines.push('<span class="mute">Under 100 units — too few to refine.</span>');
      if (perJ && perJ !== b1)
        lines.push(
          `<b>Best per jump flown:</b> ${esc(perJ.w)}, ${perJ.form.toLowerCase()} — ${short(perJ.net / perJ.flown)} ISK per jump.`
        );
      if (lst && b1)
        lines.push(
          `<b>Or list a sell order</b> in ${esc(lst.w)} (${lst.form.toLowerCase()}) at ${isk(lst.price)} → ${short(lst.net)} ISK after fees, ${lst.net > b1.net ? `<span class="up">+${short(lst.net - b1.net)}</span>` : `<span class="dn">${short(lst.net - b1.net)}</span>`} vs selling now${lst.days != null ? `, but at least ${lst.days < 1 ? 'under a day' : Math.ceil(lst.days) + ' days'} to sell even if you took all of the region's trade` : ''}.`
        );
      const rows = byNet
        .map(
          (x, i) =>
            `<tr class="${i === 0 ? 'best' : ''}"><td class="w">${esc(x.w)}</td><td><span class="pill ${x.form === 'Compressed' ? 'c' : x.form === 'Refined' ? 'r' : ''}">${x.form}</span></td><td class="num">${x.units >= o.qty ? 'All' : int(x.units)}</td><td class="num">${isk(x.avg)}</td><td class="num mute">${isk(x.low)}</td><td class="num up"><b>${short(x.net)}</b></td><td class="num mute">${fmtJ(x)}</td><td class="num">${x.flown > 0 ? short(x.net / x.flown) : x.w === 'Near you' ? '—' : '—'}</td></tr>`
        )
        .join('');
      return `<div class="oc"><div class="och"><a class="il nm" href="#${forms[0].t.id}"><img src="${IMG(forms[0].t.id)}" alt=""><span>${esc(o.base)}</span></a><span class="mute">× ${int(o.qty)}</span>${head}</div>
      <div class="arb">${lines.join('<br>') || 'No buy orders found for this ore.'}</div>
      <div class="scroll" style="max-height:none"><table><thead><tr><th>Where</th><th>Form</th><th class="num">Units fill</th><th class="num">Avg price</th><th class="num">Lowest order hit</th><th class="num">Net after tax</th><th class="num">Hauling</th><th class="num">Per jump flown</th></tr></thead><tbody>${rows || '<tr><td colspan="8" class="empty">No buy orders</td></tr>'}</tbody></table></div></div>`;
    })
    .join('');
  const dests = new Map();
  out.forEach(({ o, opts }) => {
    const b1 = opts.slice().sort((a, b) => b.net - a.net)[0];
    if (!b1) return;
    const loc = b1.h ? b1.h.s : home.id,
      d = dests.get(loc) || { loc, sys: b1.h ? b1.h.sys : home.id, name: b1.h ? b1.h.n : home.name, ores: [] };
    d.ores.push(o.base);
    dests.set(loc, d);
  });
  OR.dests = [...dests.values()];
  renderOreRoute(home);
  const st = $('#orSum');
  st.hidden = !out.length;
  st.innerHTML =
    [
      ['pos', 'Best single place, total', tBest, 'one destination per ore'],
      ['pos', 'With best splits', tSplit, 'spreading across places'],
      [
        '',
        home ? 'Near ' + home.name + ', no hauling' : 'Near you',
        home ? tNear : null,
        home ? 'buy orders that reach you' : 'add a home system',
      ],
    ]
      .map(
        ([c, l, v, s]) =>
          `<div class="stat ${c}"><span>${esc(l)}</span><b title="${isk(v)} ISK">${v == null ? '—' : short(v) + ' ISK'}</b><i class="mute">${esc(s)}</i></div>`
      )
      .join('') +
    `<div class="stat"><span>Volume to haul</span><b>${vComp ? int(vComp) + ' m³' : int(vRaw) + ' m³'}</b><i class="mute">${vComp && vRaw ? `compressed · raw would be ${int(vRaw)} m³` : vComp ? 'compressed' : 'raw'}</i></div>`;
}

// ---------- reprocessing ----------
const MIN = {
  Tritanium: 34,
  Pyerite: 35,
  Mexallon: 36,
  Isogen: 37,
  Nocxium: 38,
  Zydrine: 39,
  Megacyte: 40,
  Morphite: 11399,
};
// FALLBACK ONLY: the hosted site uses CCP's static data (data/typematerials.json, see oreInfoSde below). These hand-made
// tables are used just by the offline single-file copy, which has no data/ folder.
// Minerals per 100-unit portion at 100% yield (EVE University wiki, checked against EVE Ref). Grades add 5/10/15%.
const ORE = {
  Veldspar: { Tritanium: 400 },
  Scordite: { Tritanium: 150, Pyerite: 110 },
  Pyroxeres: { Pyerite: 90, Mexallon: 30 },
  Plagioclase: { Tritanium: 175, Mexallon: 70 },
  Omber: { Pyerite: 90, Isogen: 75 },
  Kernite: { Mexallon: 60, Isogen: 120 },
  Jaspet: { Mexallon: 150, Nocxium: 50 },
  Hemorphite: { Isogen: 240, Nocxium: 90 },
  Hedbergite: { Pyerite: 450, Nocxium: 120 },
  'Dark Ochre': { Mexallon: 1360, Isogen: 1200, Nocxium: 320 },
  Gneiss: { Pyerite: 2000, Mexallon: 1500, Isogen: 800 },
  Crokite: { Pyerite: 800, Mexallon: 2000, Nocxium: 800 },
  Bistot: { Pyerite: 3200, Mexallon: 1200, Zydrine: 160 },
  Arkonor: { Pyerite: 3200, Mexallon: 1200, Megacyte: 120 },
  Mercoxit: { Morphite: 140 },
  Spodumain: { Tritanium: 48000, Isogen: 1000, Nocxium: 160, Zydrine: 80, Megacyte: 40 },
  Bezdnacine: { Tritanium: 40000, Isogen: 4800, Megacyte: 128 },
  Rakovene: { Tritanium: 40000, Isogen: 3200, Zydrine: 200 },
  Talassonite: { Tritanium: 40000, Nocxium: 960, Megacyte: 32 },
  Eifyrium: { Zydrine: 266 },
  Ytirium: { Isogen: 240 },
  Ducinium: { Megacyte: 170 },
  Mordunium: { Pyerite: 97 },
  Kylixium: { Tritanium: 300, Pyerite: 200, Mexallon: 550 },
  Griemeer: { Tritanium: 250, Isogen: 80 },
  Nocxite: { Tritanium: 900, Pyerite: 150, Nocxium: 105 },
  Hezorime: { Tritanium: 2000, Isogen: 120, Zydrine: 60 },
  Ueganite: { Tritanium: 800, Megacyte: 40 },
};
// Moon ore per 100 units (EVE University wiki per 1,000 m3; moon ore is 10 m3 a unit; checked against EVE Ref).
const MOON = {
  Bitumens: { Pyerite: 6000, Mexallon: 400, Hydrocarbons: 65 },
  Coesite: { Pyerite: 2000, Mexallon: 400, Silicates: 65 },
  Sylvite: { Pyerite: 4000, Mexallon: 400, 'Evaporite Deposits': 65 },
  Zeolites: { Pyerite: 8000, Mexallon: 400, 'Atmospheric Gases': 65 },
  Cobaltite: { Cobalt: 40 },
  Euxenite: { Scandium: 40 },
  Scheelite: { Tungsten: 40 },
  Titanite: { Titanium: 40 },
  Chromite: { Chromium: 40, Hydrocarbons: 10 },
  Otavite: { Cadmium: 40, 'Atmospheric Gases': 10 },
  Sperrylite: { Platinum: 40, 'Evaporite Deposits': 10 },
  Vanadinite: { Vanadium: 40, Silicates: 10 },
  Carnotite: { Technetium: 50, Cobalt: 10, 'Atmospheric Gases': 15 },
  Cinnabar: { Mercury: 50, Tungsten: 10, 'Evaporite Deposits': 15 },
  Pollucite: { Caesium: 50, Scandium: 10, Hydrocarbons: 15 },
  Zircon: { Hafnium: 50, Titanium: 10, Silicates: 15 },
  Loparite: { Promethium: 22, Platinum: 10, Scandium: 20, Hydrocarbons: 20 },
  Monazite: { Neodymium: 22, Chromium: 10, Tungsten: 20, 'Evaporite Deposits': 20 },
  Xenotime: { Dysprosium: 22, Vanadium: 10, Cobalt: 20, 'Atmospheric Gases': 20 },
  Ytterbite: { Thulium: 22, Cadmium: 10, Titanium: 20, Silicates: 20 },
};
// +15% / +100% moon variants by rarity class
const MOONV = {
  Bitumens: 'Brimful,Glistening',
  Coesite: 'Brimful,Glistening',
  Sylvite: 'Brimful,Glistening',
  Zeolites: 'Brimful,Glistening',
  Cobaltite: 'Copious,Twinkling',
  Euxenite: 'Copious,Twinkling',
  Scheelite: 'Copious,Twinkling',
  Titanite: 'Copious,Twinkling',
  Chromite: 'Lavish,Shimmering',
  Otavite: 'Lavish,Shimmering',
  Sperrylite: 'Lavish,Shimmering',
  Vanadinite: 'Lavish,Shimmering',
  Carnotite: 'Replete,Glowing',
  Cinnabar: 'Replete,Glowing',
  Pollucite: 'Replete,Glowing',
  Zircon: 'Replete,Glowing',
  Loparite: 'Bountiful,Shining',
  Monazite: 'Bountiful,Shining',
  Xenotime: 'Bountiful,Shining',
  Ytterbite: 'Bountiful,Shining',
};
// Ice per single unit (EVE University wiki, checked against EVE Ref). IV-Grade = old enriched names.
const ICE = {};
[
  ['Clear Icicle', 'Helium Isotopes', 'Enriched Clear Icicle'],
  ['White Glaze', 'Nitrogen Isotopes', 'Pristine White Glaze'],
  ['Blue Ice', 'Oxygen Isotopes', 'Thick Blue Ice'],
  ['Glacial Mass', 'Hydrogen Isotopes', 'Smooth Glacial Mass'],
].forEach(([b, iso, old]) => {
  ICE[b] = { 'Heavy Water': 69, 'Liquid Ozone': 35, 'Strontium Clathrates': 1, [iso]: 414 };
  const v = { 'Heavy Water': 104, 'Liquid Ozone': 55, 'Strontium Clathrates': 1, [iso]: 483 };
  ICE[b + ' IV-Grade'] = v;
  ICE[old] = v;
});
Object.assign(ICE, {
  'Glare Crust': { 'Heavy Water': 1381, 'Liquid Ozone': 691, 'Strontium Clathrates': 35 },
  'Dark Glitter': { 'Heavy Water': 691, 'Liquid Ozone': 1381, 'Strontium Clathrates': 69 },
  Gelidus: { 'Heavy Water': 345, 'Liquid Ozone': 691, 'Strontium Clathrates': 104 },
  Krystallos: { 'Heavy Water': 173, 'Liquid Ozone': 691, 'Strontium Clathrates': 173 },
});
const ICEL = new Map(Object.keys(ICE).map(k => [k.toLowerCase(), k]));
const MOONL = new Map();
Object.entries(MOONV).forEach(([b, v]) => {
  MOONL.set(b.toLowerCase(), { b, m: 1 });
  const [a, c] = v.split(',');
  MOONL.set((a + ' ' + b).toLowerCase(), { b, m: 1.15 });
  MOONL.set((c + ' ' + b).toLowerCase(), { b, m: 2 });
  MOONL.set((b + ' ii-grade').toLowerCase(), { b, m: 1.15 });
  MOONL.set((b + ' iii-grade').toLowerCase(), { b, m: 2 });
});
// Pre-Catalyst variant names (II, III, IV grade), so older pastes still match.
const ALIAS = new Map();
'Veldspar:Concentrated,Dense,Stable;Scordite:Condensed,Massive,Glossy;Pyroxeres:Solid,Viscous,Opulent;Plagioclase:Azure,Rich,Sparkling;Omber:Silvery,Golden,Platinoid;Kernite:Luminous,Fiery,Resplendant;Jaspet:Pure,Pristine,Immaculate;Hemorphite:Vivid,Radiant,Scintillating;Hedbergite:Vitric,Glazed,Lustrous;Gneiss:Iridescent,Prismatic,Brilliant;Dark Ochre:Onyx,Obsidian,Jet;Spodumain:Bright,Gleaming,Dazzling;Crokite:Sharp,Crystalline,Pellucid;Bistot:Triclinic,Monoclinic,Cubic;Arkonor:Crimson,Prime,Flawless;Mercoxit:Magma,Vitreous;Mordunium:Plum,Prize,Plunder;Ytirium:Bootleg,Firewater,Moonshine;Eifyrium:Doped,Boosted,Augmented;Ducinium:Noble,Royal,Imperial;Griemeer:Clear,Inky,Opaque;Hezorime:Dull,Serrated,Sharp;Kylixium:Kaolin,Argil,Adobe;Nocxite:Fragrant,Intoxicating,Ambrosial;Ueganite:Foggy,Overcast,Stormy'
  .split(';')
  .forEach(r => {
    const [b, v] = r.split(':');
    v.split(',').forEach((a, i) => ALIAS.set((a + ' ' + b).toLowerCase(), { b, m: [1.05, 1.1, 1.15][i] }));
  });
// CCP static data (data/*.json) — preferred over the hand-made tables above when available
const SD = {};
function sdeAll() {
  if (!SD.p)
    SD.p = Promise.all([...['types', 'groups', 'typematerials'].map(sde), sde('oreskill').catch(() => null)])
      .then(([t, g, m, sk]) => {
        SD.t = t;
        SD.g = g;
        SD.m = m;
        SD.sk = sk; // ore typeID -> processing skill typeID (null until the weekly data update has it)
        SD.byName = new Map();
        for (const id in t) SD.byName.set(t[id][0].toLowerCase(), +id);
        return SD;
      })
      .catch(e => {
        SD.p = null;
        throw e;
      });
  return SD.p;
}
const sdeReady = () => sdeAll().catch(() => null);
const sdCat = id => {
  const t = SD.t && SD.t[id],
    g = t && SD.g[t[1]];
  return g ? { cat: g[1], group: g[0] } : null;
};
const sdName = id => (SD.t && SD.t[id] && SD.t[id][0]) || nameOf(id);
function oreInfoSde(name) {
  if (!SD.t) return null;
  const id = SD.byName.get(String(name).trim().toLowerCase()),
    mats = id && SD.m[id],
    c = id && sdCat(id);
  if (!mats || !c || c.cat !== 25) return null;
  const cat = /\bice\b/i.test(c.group) ? 'ice' : /moon/i.test(c.group) ? 'moon' : 'ore',
    mins = {};
  mats.forEach(([m, q]) => {
    mins[sdName(m)] = q;
    MATID.set(sdName(m), m);
  });
  return {
    base: String(name)
      .replace(/^(batch\s+)?compressed\s+/i, '')
      .trim(),
    mult: 1,
    mins,
    cat,
    portion: SD.t[id][6] || (cat === 'ice' ? 1 : 100),
    id,
    sk: SD.sk ? SD.sk[id] || 0 : undefined, // 0: CCP lists no processing skill for this ore
    src: 'sde',
  };
}
function oreInfo(name) {
  const sd = oreInfoSde(name) || oreInfoSde('Compressed ' + name);
  if (sd) return sd;
  let n = String(name)
      .replace(/^(batch\s+)?compressed\s+/i, '')
      .trim(),
    mult = 1;
  const ic = ICEL.get(n.toLowerCase());
  if (ic) return { base: ic, mult: 1, mins: ICE[ic], cat: 'ice', portion: 1 };
  const mo = MOONL.get(n.toLowerCase());
  if (mo) return { base: mo.b, mult: mo.m, mins: MOON[mo.b], cat: 'moon', portion: 100 };
  const g = n.match(/^(.*?)\s+(II|III|IV)-Grade$/i);
  if (g) {
    n = g[1];
    mult = { II: 1.05, III: 1.1, IV: 1.15 }[g[2].toUpperCase()];
  } else {
    const a = ALIAS.get(n.toLowerCase());
    if (a) {
      n = a.b;
      mult = a.m;
    }
  }
  const key = Object.keys(ORE).find(k => k.toLowerCase() === n.toLowerCase());
  return key ? { base: key, mult, mins: ORE[key], cat: 'ore', portion: 100 } : null;
}
// ps: level of each ore processing skill (skill typeID -> 0–5); op/mop/iop are the fallbacks when CCP's ore → skill
// list isn't loaded. man: the user set these by hand, so a pilot sync leaves them alone (see rsSrc).
const RS_DEF = {
  fac: 'npc',
  rig: '0',
  sec: 'high',
  r: 5,
  re: 5,
  op: 4,
  mop: 0,
  iop: 0,
  sm: 0,
  imp: '0',
  tax: 0,
  ps: {},
  man: false,
};
let RS = Object.assign({}, RS_DEF, store.get('refine', {}));
const FACN = { npc: 'NPC station', cit: 'Citadel / EC', ath: 'Athanor', tat: 'Tatara' };
// the level that refines this ore better: its own processing skill if known, else the old per-kind setting
const rsLevel = (cat, sk) =>
  sk === 0
    ? 0
    : sk && RS.ps && RS.ps[sk] != null
      ? +RS.ps[sk] || 0
      : cat === 'moon'
        ? +RS.mop || 0
        : cat === 'ice'
          ? +RS.iop || 0
          : +RS.op || 0;
function refineYield(cat, sk) {
  const rig = +RS.rig,
    pl = rsLevel(cat, sk),
    base =
      RS.fac === 'npc'
        ? 50
        : (50 + rig) *
          (1 + (rig > 0 ? { high: 0, low: 0.06, null: 0.12 }[RS.sec] : 0)) *
          (1 + ({ cit: 0, ath: 0.02, tat: 0.055 }[RS.fac] || 0));
  return (base / 100) * (1 + 0.03 * RS.r) * (1 + 0.02 * RS.re) * (1 + 0.02 * pl) * (1 + (+RS.imp || 0));
}
const netYield = (cat, sk) => refineYield(cat, sk) * (1 - Math.min(100, Math.max(0, +RS.tax || 0)) / 100);
function refineOut(info, qty) {
  const y = netYield(info.cat, info.sk),
    P = info.portion || 100,
    batches = Math.floor(qty / P),
    out = {};
  for (const [m, q] of Object.entries(info.mins)) out[m] = Math.floor(batches * Math.round(q * info.mult) * y);
  return { out, batches, left: qty - batches * P, y, P };
}
const MATID = new Map(Object.entries(MIN));
const scrapYield = () => 0.5 * (1 + 0.02 * (+RS.sm || 0)) * (1 - Math.min(100, Math.max(0, +RS.tax || 0)) / 100);
async function matId(name) {
  if (MATID.has(name)) return MATID.get(name);
  if (SD.byName && SD.byName.has(name.toLowerCase())) {
    const i = SD.byName.get(name.toLowerCase());
    MATID.set(name, i);
    return i;
  }
  const m = await resolveNames([name]);
  const t = m.get(name.toLowerCase());
  MATID.set(name, t ? t.id : null);
  return t ? t.id : null;
}
async function minBest(h, m) {
  const id = await matId(m);
  if (!id) return { b: [], buy: null, sell: null };
  return best(await getOrders(h.r, id), h, true);
}
['rsR', 'rsRe', 'rsOp', 'rsMop', 'rsIop', 'rsSm'].forEach(
  id =>
    ($('#' + id).innerHTML = [0, 1, 2, 3, 4, 5]
      .map(l => `<option value="${l}">Level ${['0', 'I', 'II', 'III', 'IV', 'V'][l]}</option>`)
      .join(''))
);
// ---------- ore processing skills, one per ore family (from CCP's static data) ----------
// skill typeID -> { n: name, cat: 'ore' | 'moon' | 'ice', ores: [base names] }
function rsSkills() {
  if (!SD.sk || !SD.t) return [];
  const by = new Map();
  for (const id in SD.sk) {
    const sk = SD.sk[id],
      c = sdCat(id),
      n = SD.t[id] && SD.t[id][0];
    if (!n || /^(batch |ancient )?compressed /i.test(n)) continue;
    if (!by.has(sk))
      by.set(sk, {
        id: sk,
        n: sdName(sk),
        cat: c && /\bice\b/i.test(c.group) ? 'ice' : c && /moon/i.test(c.group) ? 'moon' : 'ore',
        ores: new Set(),
      });
    by.get(sk).ores.add(c ? c.group : n);
  }
  return [...by.values()].sort((a, b) => a.n.localeCompare(b.n));
}
function showPs() {
  const L = rsSkills(),
    box = $('#rsPs');
  // with CCP's list loaded, the per-family levels replace the three catch-all settings
  ['rsOp', 'rsMop', 'rsIop'].forEach(id => ($('#' + id).closest('label').hidden = !!L.length));
  box.hidden = !L.length;
  if (!L.length) return;
  RS.ps = RS.ps || {};
  // first time: start each family from the old catch-all level for its kind of ore
  L.forEach(k => {
    if (RS.ps[k.id] == null)
      RS.ps[k.id] = k.cat === 'moon' ? +RS.mop || 0 : k.cat === 'ice' ? +RS.iop || 0 : +RS.op || 0;
  });
  box.innerHTML = `<div class="sub" style="margin:6px 0">Ore processing skills — each one raises the yield of the ores it lists:</div><div class="row">${L.map(
    k =>
      `<label title="${esc([...k.ores].join(', '))}">${esc(k.n.replace(/ Processing$/, ''))}<select data-ps="${k.id}">${[
        0, 1, 2, 3, 4, 5,
      ]
        .map(l => `<option value="${l}" ${+RS.ps[k.id] === l ? 'selected' : ''}>Level ${LVL[l]}</option>`)
        .join('')}</select></label>`
  ).join('')}</div>`;
}
$('#rsPs').addEventListener('change', e => {
  const sel = e.target.closest('[data-ps]');
  if (!sel) return;
  RS.ps[sel.dataset.ps] = +sel.value;
  RS.man = true;
  rsChanged();
});
// Where the refining skills come from: the logged-in character, or the user (like Fees & skills).
function rsSrc() {
  const el = $('#rsSrc'),
    c = typeof activeChar === 'function' ? activeChar() : null,
    api = typeof PILOT !== 'undefined' && PILOT.refApi && c && PILOT.refApi.id === c.id ? PILOT.refApi : null;
  if (!el) return;
  if (!c) el.textContent = 'Skills set by hand. Log in under My pilot to fill them from your character.';
  else if (!api)
    el.textContent = hasScope(c, 'esi-skills.read_skills.v1')
      ? `Press Sync under My pilot to load ${c.name}'s skills.`
      : `Skills set by hand — ${c.name}'s login doesn't include skills access.`;
  else
    el.innerHTML = RS.man
      ? `Your own skill levels. <button type="button" class="btn sm" id="rsUseApi">Use ${esc(c.name)}'s skills</button>`
      : `Skills from ${esc(c.name)}: Reprocessing ${LVL[api.r]}, Reprocessing Efficiency ${LVL[api.re]} and each ore processing skill. Changing a skill switches to your own.`;
}
$('#rsSrc').addEventListener('click', e => {
  if (e.target.id !== 'rsUseApi') return;
  RS.man = false;
  rsApplyApi();
  rsChanged();
});
// copy the character's levels into the setup (pilot.js fills PILOT.refApi when it syncs)
function rsApplyApi() {
  const a = typeof PILOT !== 'undefined' && PILOT.refApi;
  if (!a) return;
  Object.assign(RS, { r: a.r, re: a.re, sm: a.sm, op: a.op, mop: a.mop, iop: a.iop });
  RS.ps = Object.assign({}, RS.ps, a.ps);
}
function showRS() {
  showPs();
  rsSrc();
  $('#rsSm').value = RS.sm || 0;
  $('#rsMop').value = RS.mop || 0;
  $('#rsIop').value = RS.iop || 0;
  $('#rsFac').value = RS.fac;
  $('#rsRig').value = RS.rig;
  $('#rsSec').value = RS.sec;
  $('#rsR').value = RS.r;
  $('#rsRe').value = RS.re;
  $('#rsOp').value = RS.op;
  $('#rsImp').value = RS.imp;
  $('#rsTax').value = RS.tax;
  const up = RS.fac !== 'npc';
  $('#rsRig').disabled = !up;
  $('#rsSec').disabled = !up || +RS.rig === 0;
  const span = cat => {
    const L = rsSkills().filter(k => k.cat === cat),
      ys = (L.length ? L.map(k => refineYield(cat, k.id)) : [refineYield(cat)]).map(y => (y * 100).toFixed(1)),
      lo = Math.min(...ys),
      hi = Math.max(...ys);
    return lo === hi ? `${hi}%` : `${lo}–${hi}%`;
  };
  $('#rsSum').textContent =
    `${span('ore')} ore · ${span('moon')} moon · ${span('ice')} ice · ${(0.5 * (1 + 0.02 * (+RS.sm || 0)) * 100).toFixed(1)}% scrap${+RS.tax ? ` − ${RS.tax}% tax` : ''} · ${FACN[RS.fac]}${up && +RS.rig ? ` · T${RS.rig === '3' ? 2 : 1} rig, ${RS.sec}-sec` : ''}`;
}
// the per-family skill list needs CCP's static data, so load it when the setup is first opened
$('#refset').addEventListener('toggle', () => {
  if ($('#refset').open) sdeReady().then(showRS);
});
const RS_SKILL = ['rsR', 'rsRe', 'rsOp', 'rsMop', 'rsIop', 'rsSm'];
['rsFac', 'rsRig', 'rsSec', 'rsR', 'rsRe', 'rsOp', 'rsMop', 'rsIop', 'rsSm', 'rsImp', 'rsTax'].forEach(id =>
  $('#' + id).addEventListener('input', () => {
    RS = {
      ps: RS.ps || {},
      man: RS.man || RS_SKILL.includes(id),
      fac: $('#rsFac').value,
      rig: $('#rsRig').value,
      sec: $('#rsSec').value,
      r: +$('#rsR').value,
      re: +$('#rsRe').value,
      op: +$('#rsOp').value,
      mop: +$('#rsMop').value,
      iop: +$('#rsIop').value,
      sm: +$('#rsSm').value,
      imp: $('#rsImp').value,
      tax: +$('#rsTax').value || 0,
    };
    rsChanged();
  })
);
function rsChanged() {
  store.set('refine', RS);
  showRS();
  if (state.type && state.view === 'item') renderRepCard();
  if (AP.rows) apReprocess();
  if (OR.res) $('#orMsg').textContent = 'Refining setup changed — press Plan sale to update.';
  if (CP.rows.length)
    $('#cpMsg').textContent = 'Refining setup changed — press Find profits to update the Refine column.';
}

// ---------- compression profits ----------
const CP = { rows: [], sort: 'tot', dir: -1, tok: 0 };
function orMode(m) {
  store.set('orMode', m);
  document.querySelectorAll('#orModes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m));
  $('#orSell').hidden = m !== 'sell';
  $('#orCP').hidden = m !== 'comp';
}
document.querySelectorAll('#orModes button').forEach(b => (b.onclick = () => orMode(b.dataset.m)));
$('#cpSet').value = store.get('cpSet', 'all');
$('#cpWhere').value = store.get('cpWhere', 'hub');
$('#cpMin').value = store.get('cpMin', 0);
['cpSet', 'cpWhere'].forEach(id => $('#' + id).addEventListener('change', () => store.set(id, $('#' + id).value)));
$('#cpMin').addEventListener('input', () => {
  store.set('cpMin', +$('#cpMin').value || 0);
  renderCP();
});
document.querySelectorAll('#orCP th[data-k]').forEach(th =>
  th.addEventListener('click', () => {
    const k = th.dataset.k;
    CP.dir = CP.sort === k ? -CP.dir : k === 'n' ? 1 : -1;
    CP.sort = k;
    document.querySelectorAll('#orCP th[data-k]').forEach(x => x.removeAttribute('aria-sort'));
    th.setAttribute('aria-sort', CP.dir > 0 ? 'ascending' : 'descending');
    renderCP();
  })
);
async function compPairs(set) {
  let names;
  if (set === 'mine')
    names = [...new Set(parseList($('#orIn').value).map(x => x.name.replace(/^compressed\s+/i, '').trim()))];
  else if (IDX.list) {
    const m = new Map(IDX.list.map(x => [x.l, x])),
      out = [];
    IDX.list.forEach(x => {
      if (x.l.startsWith('compressed ')) {
        const r = m.get(x.l.slice(11));
        if (r) out.push({ raw: { id: r.id, name: r.n }, comp: { id: x.id, name: x.n } });
      }
    });
    return out;
  } else names = ITEMS.filter(i => i.c === 'Ore').map(i => i.n);
  if (!names.length) return [];
  const ids = await resolveNames(names.flatMap(n => [n, 'Compressed ' + n]));
  return names
    .map(n => ({ raw: ids.get(n.toLowerCase()), comp: ids.get(('compressed ' + n).toLowerCase()) }))
    .filter(p => p.raw && p.comp)
    .map(p => ({ raw: { id: p.raw.id, name: p.raw.name }, comp: { id: p.comp.id, name: p.comp.name } }));
}
$('#cpGo').onclick = async () => {
  await sdeReady();
  const my = ++CP.tok,
    set = $('#cpSet').value,
    any = $('#cpWhere').value === 'any',
    btn = $('#cpGo'),
    bar = $('#cpProg').firstElementChild,
    msg = $('#cpMsg');
  btn.disabled = true;
  $('#cpProgRow').hidden = false;
  bar.style.width = '2%';
  msg.textContent = 'Finding compressible items…';
  err('');
  try {
    const pairs = await compPairs(set);
    if (!pairs.length) {
      msg.textContent =
        set === 'mine'
          ? 'No compressible ores in your sale list — paste some under Plan my sale.'
          : 'No compressible items found.';
      btn.disabled = false;
      return;
    }
    const hubs = any ? HUBS : [hub()],
      st = fees().st;
    CP.rows = [];
    CP.any = any;
    CP.where = any ? 'across all five hubs' : 'at ' + hub().n + ' station';
    let done = 0;
    await pool(pairs, 6, async p => {
      if (my !== CP.tok) return;
      try {
        const Rw = {},
          Cm = {};
        await Promise.all(
          hubs.map(async h => {
            const [ro, co] = await Promise.all([getOrders(h.r, p.raw.id), getOrders(h.r, p.comp.id)]);
            Rw[h.k] = best(ro, h, true);
            Cm[h.k] = best(co, h, true);
          })
        );
        const [vr, vc] = await Promise.all([volOf(p.raw.id).catch(() => 0), volOf(p.comp.id).catch(() => 0)]);
        let rawB = null,
          rawBh = null,
          compB = null,
          compBh = null;
        hubs.forEach(h => {
          const r = Rw[h.k],
            c = Cm[h.k];
          if (r.buy != null && (rawB == null || r.buy > rawB)) {
            rawB = r.buy;
            rawBh = h;
          }
          if (c.buy != null && (compB == null || c.buy > compB)) {
            compB = c.buy;
            compBh = h;
          }
        });
        let A = null;
        for (const a of hubs)
          for (const b of hubs) {
            const x = haul(Rw[a.k], Cm[b.k], Infinity, 0, st);
            if (x.units > 0 && x.profit > 0 && (!A || x.profit > A.x.profit)) A = { a, b, x };
          }
        const own = rawB != null && compB != null ? (compB - rawB) * (1 - st) : null;
        let ref = null;
        const inf = oreInfo(p.raw.name);
        if (inf) {
          const y = netYield(inf.cat, inf.sk);
          for (const h of hubs) {
            let v = 0,
              ok = true;
            for (const [m, q] of Object.entries(inf.mins)) {
              const b = await minBest(h, m);
              if (b.buy == null) {
                ok = false;
                break;
              }
              v += ((Math.round(q * inf.mult) * y) / (inf.portion || 100)) * b.buy;
            }
            if (ok) {
              v *= 1 - st;
              if (ref == null || v > ref) ref = v;
            }
          }
        }
        CP.rows.push({
          id: p.raw.id,
          n: p.raw.name,
          rawB,
          compB,
          ref,
          refWin: ref != null && ref > Math.max(rawB || 0, compB || 0) * (1 - st),
          rawBh,
          compBh,
          own,
          ownP: own != null && rawB ? own / (rawB * (1 - st)) : null,
          per: A ? A.x.profit / A.x.units : null,
          units: A ? A.x.units : 0,
          tot: A ? A.x.profit : 0,
          cost: A ? A.x.cost : 0,
          ra: A && A.a,
          rb: A && A.b,
          vs: vr > 0 && vc > 0 ? 1 - vc / vr : null,
        });
      } catch (e) {}
      done++;
      if (my === CP.tok) {
        bar.style.width = 2 + (98 * done) / pairs.length + '%';
        msg.textContent = `Checked ${done} of ${pairs.length} ${CP.where}…`;
        if (done % 15 === 0) renderCP();
      }
    });
    if (my !== CP.tok) return;
    msg.textContent = `Checked ${pairs.length} compressible items ${CP.where}.`;
    renderCP();
  } catch (e) {
    err(e.message);
    msg.textContent = '';
  }
  btn.disabled = false;
};
function renderCP() {
  if (!CP.rows.length) return;
  const min = +$('#cpMin').value || 0,
    k = CP.sort,
    d = CP.dir;
  const rows = CP.rows.filter(r => min <= 0 || r.tot >= min);
  rows.sort(byKey(k, d));
  const sub = r => {
    const bits = [];
    if (CP.any && r.ra) bits.push(`buy raw ${esc(r.ra.n)} → sell ${esc(r.rb.n)}`);
    if (CP.any && r.own != null && r.rawBh && r.compBh && r.rawBh !== r.compBh)
      bits.push(`own ore: raw best in ${esc(r.rawBh.n)}, compressed in ${esc(r.compBh.n)}`);
    return bits.length ? `<br><span class="mute" style="font-size:12.5px">${bits.join(' · ')}</span>` : '';
  };
  $('#cpT').innerHTML = rows.length
    ? rows
        .map(
          r =>
            `<tr><td><a class="il nm" href="#${r.id}"><img src="${IMG(r.id)}" alt=""><span>${esc(r.n)}</span></a>${sub(r)}</td><td class="num" title="${isk(r.rawB)}">${short(r.rawB)}</td><td class="num" title="${isk(r.compB)}">${short(r.compB)}</td><td class="num" title="${isk(r.ref)}">${r.ref == null ? '—' : r.refWin ? `<b style="color:var(--acc)" title="Worth more refined">▲ ${short(r.ref)}</b>` : short(r.ref)}</td><td class="num ${r.own == null ? '' : r.own > 0 ? 'up' : 'dn'}" title="${isk(r.own)}">${r.own == null ? '—' : (r.own > 0 ? '+' : '') + short(r.own)}</td><td class="num ${r.ownP == null ? '' : r.ownP > 0 ? 'up' : 'dn'}">${pct(r.ownP)}</td><td class="num ${r.per > 0 ? 'up' : ''}" title="${isk(r.per)}">${r.per == null ? '—' : '+' + short(r.per)}</td><td class="num">${r.units ? int(r.units) : '—'}</td><td class="num"><b class="${r.tot > 0 ? 'up' : ''}">${r.tot > 0 ? '+' + short(r.tot) : '—'}</b></td><td class="num mute">${r.vs == null ? '—' : Math.round(r.vs * 100) + '%'}</td></tr>`
        )
        .join('')
    : `<tr><td colspan="10" class="empty">Nothing above your minimum profit right now.</td></tr>`;
  const pos = CP.rows.filter(r => r.own > 0),
    arb = CP.rows.filter(r => r.tot > 0),
    bo = pos.slice().sort((a, b) => b.ownP - a.ownP)[0],
    ba = arb.slice().sort((a, b) => b.tot - a.tot)[0];
  const sm = $('#cpSum');
  sm.hidden = false;
  sm.innerHTML = [
    [
      'pos',
      'Worth compressing your own',
      `${pos.length} of ${CP.rows.length}`,
      'items where compressed buy orders pay more',
    ],
    ['pos', 'Biggest uplift for your ore', bo ? pct(bo.ownP) : '—', bo ? esc(bo.n) : 'none right now'],
    ['pos', 'Buy-compress-sell chances', String(arb.length), "items with profit at today's orders"],
    [
      '',
      'Better refined',
      `${CP.rows.filter(r => r.refWin).length} of ${CP.rows.filter(r => r.ref != null).length}`,
      `worth more refined at your yields`,
    ],
    [
      'pos',
      'Best one right now',
      ba ? '+' + short(ba.tot) + ' ISK' : '—',
      ba ? `${esc(ba.n)} · ${int(ba.units)} units for ${short(ba.cost)}` : 'none right now',
    ],
  ]
    .map(([c, l, v, s2]) => `<div class="stat ${c}"><span>${l}</span><b>${v}</b><i class="mute">${s2}</i></div>`)
    .join('');
}
