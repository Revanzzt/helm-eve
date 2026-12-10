// HELM (Heathen EVE Logistics & Markets) — Trading scanner: hub to hub (buy now, sell now) and station trading (place orders).
// Split out of the old tools.js; scripts share one scope and load in index.html order.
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
sortable('#scStation', SC, renderScan, ['n']);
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
sortable('#scHaul', SCH, renderHaulScan, ['n', 'from', 'to', 'j']);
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
