// HELM (Heathen EVE Logistics & Markets) — Appraisal (paste a hold, fitting or contract) and the reprocessing value of
// any item. Scripts share one scope and load in index.html order (core, market, appraisal, scanner, ore, refining, …).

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
  ['apStats', 'apBad', 'apTblWrap', 'apWhere'].forEach(i => ($('#' + i).hidden = true));
  AP.where = null;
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
    AP.where = null;
    renderAp();
    apReprocess().then(() => apWhere());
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

// ---------- where to sell: every hub, as is and with reprocessing ----------
// For each hub: what the whole appraisal fetches sold into its buy orders (walking down the book, after sales tax),
// and the best of that or reprocessing each item with your Refining setup and selling the materials there.
let apWhereTok = 0;
async function apWhere() {
  const rows = (AP.rows || []).filter(r => !r.e),
    my = ++apWhereTok,
    st = fees().st,
    hubs = HUBS.filter(h => h.s && h.r),
    box = $('#apWhere');
  if (!rows.length) return;
  box.hidden = false;
  box.innerHTML = '<span class="mute">Checking every hub for where to sell…</span>';
  const out = [];
  await pool(hubs, 2, async h => {
    const t = { h, sell: 0, best: 0, nRep: 0, short: 0, fail: 0 };
    await pool(rows, 4, async r => {
      let sale = 0,
        rep = null;
      try {
        const b = best(await getOrders(h.r, r.id), h, true),
          w = walkBook(b.b, r.qty);
        sale = w.gross * (1 - st);
        if (w.short) t.short++;
      } catch (e) {
        t.fail++;
      }
      try {
        const v = await reproValue(r.id, r.qty, h);
        rep = v ? v.total : null;
      } catch (e) {}
      t.sell += sale;
      if (rep != null && rep > sale) {
        t.best += rep;
        t.nRep++;
      } else t.best += sale;
    });
    out.push(t);
  });
  if (my !== apWhereTok) return;
  AP.where = out;
  renderWhere();
}
function renderWhere() {
  const W = AP.where,
    box = $('#apWhere');
  if (!W || !W.length) return;
  const here = W.find(t => AP.hub && t.h.k === AP.hub.k),
    bySell = W.slice().sort((a, b) => b.sell - a.sell),
    byBest = W.slice().sort((a, b) => b.best - a.best),
    s = bySell[0],
    r = byBest[0],
    // how much more the winning hub pays than the hub you priced at
    vs = (t, key) =>
      !here
        ? ''
        : t === here
          ? ' <span class="mute">(where you priced it)</span>'
          : t[key] > here[key] + 0.5
            ? ` <span class="up">+${short(t[key] - here[key])} vs ${esc(here.h.n)}</span>`
            : '',
    warn = t =>
      t.short
        ? ` <span class="warnc" title="Buy orders here can't take all of ${t.short} item type${t.short > 1 ? 's' : ''}; only what fills is counted">⚠ ${t.short}</span>`
        : '';
  const repLine =
    r.nRep > 0
      ? `<div><b>Best place if you reprocess:</b> <b class="hl">${esc(r.h.n)}</b> ${wpBtn([r.h.s], r.h.n + ' as your destination')} — <b>${short(r.best)} ISK</b>${vs(r, 'best')} <span class="mute">· reprocess ${int(r.nRep)} of ${int(AP.rows.length)} types, sell the rest</span></div>`
      : `<div><b>Reprocessing:</b> <span class="mute">doesn't beat selling as is at any hub with your Refining setup.</span></div>`;
  box.innerHTML = `<h3>Where to sell</h3>
    <div><b>Best place to sell as is:</b> <b class="hl">${esc(s.h.n)}</b> ${wpBtn([s.h.s], s.h.n + ' as your destination')} — <b>${short(s.sell)} ISK</b> after tax${vs(s, 'sell')}${warn(s)}</div>
    ${repLine}
    <div class="scroll" style="max-height:none;margin-top:8px"><table><thead><tr><th>Hub</th><th class="num" title="Every stack sold into this hub's buy orders, walking down the book, after sales tax">Sell as is</th><th class="num" title="Each item reprocessed with your Refining setup and the materials sold here, or sold as is when that pays more">Reprocess where it pays</th><th aria-label="Autopilot"></th></tr></thead><tbody>${byBest
      .map(
        t =>
          `<tr class="${t === r || t === s ? 'best' : ''}"><td>${esc(t.h.n)}${here === t ? ' <span class="mute">· priced here</span>' : ''}${t.fail ? ` <span class="mute" title="Some prices couldn't load">*</span>` : ''}</td><td class="num${t === s ? ' up' : ''}">${short(t.sell)}${warn(t)}</td><td class="num${t === r && r.nRep ? ' up' : ''}">${short(t.best)}${t.nRep ? ` <span class="mute">(${int(t.nRep)} reprocessed)</span>` : ''}</td><td>${wpBtn([t.h.s], t.h.n + ' as your destination')}</td></tr>`
      )
      .join('')}</tbody></table></div>
    <div class="note">Sold into each hub's main-station buy orders (sell now), after your sales tax. Reprocessing uses your Refining setup on the Ore seller tab, wherever you refine, with the materials sold at that hub. ⚠ means that hub's buy orders can't take everything. ➜ sets the hub station as your autopilot destination.</div>`;
}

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
  $('#repStats').innerHTML = statTiles([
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
  ]);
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
