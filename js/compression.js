// HELM (Heathen EVE Logistics & Markets) — Compression profits: is compressing your ore worth it.
// Split out of the old tools.js; scripts share one scope and load in index.html order.
// ---------- compression profits ----------
const CP = { rows: [], sort: 'tot', dir: -1, tok: 0 };
function orMode(m) {
  store.set('orMode', m);
  document.querySelectorAll('#orModes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m));
  $('#orSell').hidden = m !== 'sell';
  $('#orCP').hidden = m !== 'comp';
  $('#orMM').hidden = m !== 'mkt';
  if (m === 'mkt' && typeof openMM === 'function') openMM();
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
sortable('#orCP', CP, renderCP, ['n']);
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
