// ---------- Industry: build calculator + industry jobs ----------
// Materials per job = max(runs, ceil(round(base × runs × (1−ME) × (1−structure ME) × (1−rig ME), 2)))
// Job cost = EIV × (system cost index × (1 − structure cost bonus) + facility tax + SCC surcharge 4% [+ alpha 0.25%])
//   EIV (estimated item value) = Σ base material quantity (ME 0) × CCP adjusted price, × runs
// Time = base × runs × (1−TE) × (1−structure TE) × (1−rig TE) × (1 − 4%·Industry) × (1 − 3%·Advanced Industry)
const JOB_SCOPE = 'esi-industry.read_character_jobs.v1';
OPT_SCOPES.push(JOB_SCOPE);
const FAC = {
  npc: { n: 'NPC station', me: 0, te: 0, cost: 0, tax: 0.25 },
  raitaru: { n: 'Raitaru', me: 0.01, te: 0.15, cost: 0.03, tax: 0 },
  azbel: { n: 'Azbel', me: 0.01, te: 0.2, cost: 0.04, tax: 0 },
  sotiyo: { n: 'Sotiyo', me: 0.01, te: 0.3, cost: 0.05, tax: 0 },
};
const MF_DEF = {
  prod: null,
  runs: 1,
  me: 10,
  te: 20,
  sys: '',
  fac: 'npc',
  merig: '0',
  terig: '0',
  tax: '',
  alpha: false,
  ind: 5,
  adv: 4,
  buyHub: '',
  sellHub: '',
  matMode: 'sell',
  prodMode: 'sell',
  comp: false,
  compMe: 10,
};
let MF = Object.assign({}, MF_DEF, store.get('mf', {}));
const mfSave = () => store.set('mf', MF);
let MFX = { products: null, res: null, tok: 0 };

async function mfStatic() {
  const S = IND.S || (IND.S = await indStatic());
  await brMap();
  if (!MFX.products) {
    MFX.products = new Map();
    MFX.list = [];
    for (const id in S.b) {
      const b = S.b[id];
      if (b.rx || !b.p || !S.t[b.p] || !S.t[id]) continue;
      if (!MFX.products.has(b.p) || S.t[id][2]) {
        MFX.products.set(b.p, +id);
      }
    }
    for (const [p] of MFX.products) MFX.list.push([p, S.t[p][0], S.t[p][0].toLowerCase()]);
    MFX.list.sort((a, b) => a[1].localeCompare(b[1]));
  }
  return S;
}
const mfHub = k => HUBS.find(h => h.k === k) || hub();
async function costIndex(sys) {
  try {
    const r = await esi('/industry/systems/', { ttl: 3600e3 });
    if (!MFX.sci || MFX.sciAt !== r.data) {
      MFX.sci = new Map((r.data || []).map(x => [x.solar_system_id, x.cost_indices]));
      MFX.sciAt = r.data;
    }
    const c = (MFX.sci.get(sys) || []).find(x => x.activity === 'manufacturing');
    return c ? c.cost_index : null;
  } catch (e) {
    return null;
  }
}
async function adjPrices() {
  if (MFX.adj) return MFX.adj;
  try {
    const r = await esi('/markets/prices/', { ttl: 3600e3 });
    MFX.adj = new Map((r.data || []).map(x => [x.type_id, x.adjusted_price || 0]));
  } catch (e) {
    MFX.adj = new Map();
  }
  return MFX.adj;
}
async function priceAt(h, id) {
  try {
    return best(await getOrders(h.r, id), h);
  } catch (e) {
    return {};
  }
}
const mfQty = (base, runs, mult) =>
  base <= 0 ? 0 : Math.max(runs, Math.ceil(Math.round(base * runs * mult * 100) / 100));

// pure job maths for one blueprint at the current settings
function jobMath(S, bpId, runs, me, te, sysId, sci, adj) {
  const bp = S.b[bpId],
    f = FAC[MF.fac] || FAC.npc,
    sy = BR.map.sys[sysId],
    sec = sy ? sy[2] : 1;
  const secM = sec >= 0.45 ? 1 : sec > 0 ? 1.9 : 2.1,
    isStruct = MF.fac !== 'npc';
  const rigME = isStruct ? ({ 0: 0, 1: 0.02, 2: 0.024 }[MF.merig] || 0) * secM : 0,
    rigTE = isStruct ? ({ 0: 0, 1: 0.2, 2: 0.24 }[MF.terig] || 0) * secM : 0;
  const mult = (1 - me / 100) * (1 - f.me) * (1 - rigME);
  const mats = bp.m.map(([id, q]) => ({ id, base: q, qty: mfQty(q, runs, mult) }));
  const eiv = bp.m.reduce((a, [id, q]) => a + q * (adj.get(id) || 0), 0) * runs;
  const tax = MF.tax === '' || isNaN(+MF.tax) ? f.tax : +MF.tax;
  const rate = (sci || 0) * (1 - f.cost) + tax / 100 + 0.04 + (MF.alpha ? 0.0025 : 0);
  const time = bp.t * runs * (1 - te / 100) * (1 - f.te) * (1 - rigTE) * (1 - 0.04 * MF.ind) * (1 - 0.03 * MF.adv);
  return { mats, eiv, job: eiv * rate, rate, time, out: bp.q * runs, rigME, rigTE, sec };
}
const dur = s => {
  s = Math.round(s);
  const d = Math.floor(s / 86400),
    h = Math.floor((s % 86400) / 3600),
    m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
};

async function mfRun() {
  const my = ++MFX.tok;
  if (!MF.prod) {
    renderMf();
    return;
  }
  let S;
  try {
    S = await mfStatic();
  } catch (e) {
    $('#mfMsg').textContent = e.message;
    return;
  }
  const bpId = MFX.products.get(MF.prod);
  if (!bpId) {
    $('#mfMsg').textContent = 'That item has no manufacturing blueprint.';
    return;
  }
  const sysId = BR.map.byName.get(String(MF.sys).toLowerCase());
  if (!sysId) {
    $('#mfMsg').textContent = 'Type the system you build in, e.g. Jita.';
    return;
  }
  $('#mfMsg').textContent = 'Pricing materials…';
  const [sci, adj] = await Promise.all([costIndex(sysId), adjPrices()]);
  if (my !== MFX.tok) return;
  const runs = Math.max(1, Math.floor(+MF.runs || 1)),
    J = jobMath(S, bpId, runs, +MF.me || 0, +MF.te || 0, sysId, sci, adj);
  const bh = mfHub(MF.buyHub),
    sh = mfHub(MF.sellHub),
    f = fees();
  const ids = [...new Set([MF.prod, ...J.mats.map(m => m.id)])];
  const P = new Map();
  await pool(ids, 6, async id => {
    P.set('b' + id, await priceAt(bh, id));
    if (sh.k !== bh.k || id === MF.prod) P.set('s' + id, await priceAt(sh, id));
  });
  if (my !== MFX.tok) return;
  // buying materials from sell orders walks up the book for the amount needed; buy orders are your own price
  const matPrice = (id, qty) => {
    const b = P.get('b' + id) || {};
    if (MF.matMode !== 'sell') return b.buy;
    const w = walkBook(b.s, qty);
    return w.units ? (w.gross + (qty - w.units) * w.last) / qty : (b.sell ?? null);
  };
  // components: one level of build-vs-buy
  if (MF.comp) {
    await pool(
      J.mats.filter(m => MFX.products.has(m.id)),
      3,
      async m => {
        const cb = MFX.products.get(m.id),
          cq = S.b[cb].q || 1,
          cr = Math.ceil(m.qty / cq),
          CJ = jobMath(S, cb, cr, +MF.compMe || 0, 0, sysId, sci, adj);
        let cost = CJ.job,
          miss = 0;
        await pool(CJ.mats, 6, async x => {
          const p = await priceAt(bh, x.id);
          const v = MF.matMode === 'sell' ? p.sell : p.buy;
          if (v == null) miss++;
          else cost += v * x.qty;
        });
        m.build = cost / (cr * cq);
        m.buildMiss = miss;
        m.buildTime = CJ.time;
      }
    );
    if (my !== MFX.tok) return;
  }
  let matCost = 0,
    missing = 0;
  J.mats.forEach(m => {
    m.buy = matPrice(m.id, m.qty);
    const useB = MF.comp && m.build != null && !m.buildMiss && (m.buy == null || m.build < m.buy);
    m.use = useB ? 'build' : 'buy';
    m.each = useB ? m.build : m.buy;
    if (m.each == null) missing++;
    else matCost += m.each * m.qty;
  });
  const sp = P.get('s' + MF.prod) || P.get('b' + MF.prod) || {},
    fs = fees(sh),
    sw = MF.prodMode === 'buy' && sp.b ? walkBook(sp.b, J.out) : null;
  const unit =
    MF.prodMode === 'sell'
      ? sp.sell != null
        ? sp.sell * (1 - fs.bf - fs.st)
        : null
      : sw && sw.units
        ? ((sw.gross + (J.out - sw.units) * sw.last) / J.out) * (1 - fs.st)
        : null;
  const value = unit == null ? null : unit * J.out,
    total = matCost + J.job,
    profit = value == null ? null : value - total;
  MFX.res = { S, bpId, J, runs, sci, matCost, total, value, profit, unit, missing, bh, sh, sysId };
  renderMf();
  mfHubs(my, S, J, bpId);
}
// same job at every hub: buy materials there, sell the product there
async function mfHubs(my, S, J, bpId) {
  const f = fees(),
    rows = [];
  await pool(
    HUBS.filter(h => !h.struct),
    2,
    async h => {
      let mc = 0,
        miss = 0;
      await pool(J.mats, 6, async m => {
        const p = await priceAt(h, m.id);
        const v = MF.matMode === 'sell' ? p.sell : p.buy;
        if (v == null) miss++;
        else mc += v * m.qty;
      });
      const p = await priceAt(h, MF.prod);
      rows.push({
        h,
        mc,
        miss,
        inst: p.buy != null ? p.buy * (1 - f.st) * J.out : null,
        list: p.sell != null ? p.sell * (1 - f.bf - f.st) * J.out : null,
      });
    }
  );
  if (my !== MFX.tok) return;
  rows.sort((a, b) => HUBS.indexOf(a.h) - HUBS.indexOf(b.h));
  const cheap = Math.min(...rows.filter(r => !r.miss).map(r => r.mc)),
    bestList = Math.max(...rows.map(r => r.list || 0));
  const pr = v => (v == null ? '—' : `<span class="${v >= 0 ? 'up' : 'dn'}">${short(v)}</span>`);
  $('#mfHubT').innerHTML = rows
    .map(
      r =>
        `<tr><td>${esc(r.h.n)}${wpBtn([r.h.s], `${r.h.full || r.h.n} as your destination`)}</td><td class="num">${r.miss ? `<span class="mute" title="${r.miss} material(s) not for sale">incomplete</span>` : r.mc === cheap ? '<b style="color:var(--acc)">' + short(r.mc) + '</b>' : short(r.mc)}</td><td class="num">${r.inst == null ? '—' : short(r.inst)}</td><td class="num">${r.list == null ? '—' : r.list === bestList ? '<b style="color:var(--acc)">' + short(r.list) + '</b>' : short(r.list)}</td><td class="num">${r.miss ? '—' : pr((r.inst ?? NaN) - r.mc - J.job)}</td><td class="num">${r.miss ? '—' : pr((r.list ?? NaN) - r.mc - J.job)}</td></tr>`
    )
    .join('');
  const bm = rows.filter(r => !r.miss).sort((a, b) => a.mc - b.mc)[0],
    bs = rows.slice().sort((a, b) => (b.list || 0) - (a.list || 0))[0];
  $('#mfHubNote').textContent =
    bm && bs && bs.list
      ? `Cheapest materials: ${bm.h.n}. Best place to list the product: ${bs.h.n}. Buying in ${bm.h.n} and listing in ${bs.h.n} would make ${short(bs.list - bm.mc - J.job)} ISK per job before hauling.`
      : '';
}

// ---------- rendering ----------
function mfForm() {
  const hubOpts = k =>
    HUBS.map(h => `<option value="${h.k}" ${h.k === k ? 'selected' : ''}>${esc(h.n)}</option>`).join('');
  $('#mfBuyHub').innerHTML = hubOpts(MF.buyHub || hub().k);
  $('#mfSellHub').innerHTML = hubOpts(MF.sellHub || hub().k);
  [
    ['mfRuns', 'runs'],
    ['mfMe', 'me'],
    ['mfTe', 'te'],
    ['mfSys', 'sys'],
    ['mfTax', 'tax'],
    ['mfCompMe', 'compMe'],
  ].forEach(([i, k]) => ($('#' + i).value = MF[k]));
  [
    ['mfFac', 'fac'],
    ['mfMeRig', 'merig'],
    ['mfTeRig', 'terig'],
    ['mfMatMode', 'matMode'],
    ['mfProdMode', 'prodMode'],
    ['mfInd', 'ind'],
    ['mfAdv', 'adv'],
  ].forEach(([i, k]) => ($('#' + i).value = String(MF[k])));
  $('#mfAlpha').checked = !!MF.alpha;
  $('#mfComp').checked = !!MF.comp;
  $('#mfRigs').hidden = MF.fac === 'npc';
  $('#mfTax').placeholder = String((FAC[MF.fac] || FAC.npc).tax);
  if (MF.prod && MFX.products) $('#mfQ').value = (IND.S.t[MF.prod] || [''])[0];
}
function renderMf() {
  const r = MFX.res;
  if (!MF.prod || !r) {
    $('#mfOut').hidden = true;
    return;
  }
  $('#mfOut').hidden = false;
  const J = r.J,
    S = r.S;
  const own = (IND.rows || []).filter(x => x.id === r.bpId).sort((a, b) => a.copy - b.copy || b.me - a.me)[0];
  $('#mfMsg').innerHTML =
    `${esc(S.t[r.bpId][0])}: ${int(J.out)} × ${esc(S.t[MF.prod][0])} from ${int(r.runs)} run${r.runs === 1 ? '' : 's'}. ${own ? `You own ${own.copy ? 'a copy' : 'the original'} (ME ${own.me}, TE ${own.te}) in ${esc(own.ln)}.` : IND.rows ? "You don't own this blueprint." : ''}`;
  const mg = r.profit != null && r.total ? r.profit / r.total : null,
    ph = r.profit != null ? r.profit / (J.time / 3600) : null;
  $('#mfStats').innerHTML = [
    [
      '',
      'Materials',
      short(r.matCost) + ' ISK',
      r.missing
        ? `<span style="color:var(--warn)">${r.missing} not for sale at ${esc(r.bh.n)}</span>`
        : `${MF.matMode === 'sell' ? 'bought from sell orders' : 'via buy orders'} at ${esc(r.bh.n)}`,
    ],
    [
      '',
      'Job cost',
      short(J.job) + ' ISK',
      `${r.sci == null ? 'cost index unknown' : (r.sci * 100).toFixed(2) + '% cost index'} · ${(J.rate * 100).toFixed(2)}% of ${short(J.eiv)} EIV`,
    ],
    [
      '',
      'Product value',
      r.value == null ? '—' : short(r.value) + ' ISK',
      `${MF.prodMode === 'sell' ? 'listed as a sell order' : 'sold to buy orders'} at ${esc(r.sh.n)}, after fees and tax`,
    ],
    [
      r.profit == null ? '' : r.profit >= 0 ? 'pos' : 'neg',
      'Profit per job',
      r.profit == null ? '—' : short(r.profit) + ' ISK',
      mg == null ? '' : `${(mg * 100).toFixed(1)}% on ${short(r.total)} cost`,
    ],
    ['', 'Time per job', dur(J.time), `${dur(J.time / r.runs)} per run`],
    [
      ph == null ? '' : ph >= 0 ? 'pos' : 'neg',
      'Profit per hour',
      ph == null ? '—' : short(ph) + ' ISK',
      'of one manufacturing slot',
    ],
  ]
    .map(([c, l, b, s]) => `<div class="stat ${c}"><span>${l}</span><b>${b}</b><i class="mute">${s}</i></div>`)
    .join('');
  $('#mfBuildH').hidden = !MF.comp;
  $('#mfMatT').innerHTML = J.mats
    .slice()
    .sort((a, b) => (b.each || 0) * b.qty - (a.each || 0) * a.qty)
    .map(
      m =>
        `<tr><td><a class="il nm" href="#${m.id}"><img src="${IMG(m.id)}" alt=""><span>${esc(S.t[m.id] ? S.t[m.id][0] : nameOf(m.id))}</span></a></td><td class="num mute">${int(m.base * r.runs)}</td><td class="num">${int(m.qty)}</td><td class="num">${isk(m.buy ?? null)}</td>${MF.comp ? `<td class="num">${m.build == null ? '<span class="mute">—</span>' : m.buildMiss ? '<span class="mute">incomplete</span>' : m.use === 'build' ? `<b style="color:var(--acc)" title="Building is cheaper">▲ ${isk(m.build)}</b>` : isk(m.build)}</td>` : ''}<td class="num up">${m.each == null ? '—' : isk(m.each * m.qty)}</td></tr>`
    )
    .join('');
  $('#mfNote').textContent =
    `Facility: ${FAC[MF.fac].n}${MF.fac !== 'npc' ? ` (−${FAC[MF.fac].me * 100}% materials, −${FAC[MF.fac].te * 100}% time, −${FAC[MF.fac].cost * 100}% job cost${J.rigME ? `, rig −${(J.rigME * 100).toFixed(2)}% materials` : ''}${J.rigTE ? `, rig −${(J.rigTE * 100).toFixed(1)}% time` : ''})` : ''}, security ${Math.max(0, J.sec).toFixed(2)}. Job cost = EIV × (cost index × structure bonus + facility tax + 4% SCC surcharge${MF.alpha ? ' + 0.25% alpha' : ''}). EIV uses CCP's adjusted prices. Time includes Industry ${MF.ind} and Advanced Industry ${MF.adv}; ship and component skills and implants aren't counted.`;
}
// product search
function mfSuggest() {
  const q = $('#mfQ').value.trim().toLowerCase(),
    dd = $('#mfDD');
  if (!q || !MFX.list) {
    mfClose();
    return;
  }
  const hits = [];
  for (const x of MFX.list) {
    const i = x[2].indexOf(q);
    if (i < 0) continue;
    hits.push([i === 0 ? 0 : x[2].includes(' ' + q) ? 1 : 2, x]);
    if (hits.length > 400) break;
  }
  hits.sort((a, b) => a[0] - b[0] || a[1][1].length - b[1][1].length);
  MFX.sel = 0;
  dd.innerHTML =
    hits
      .slice(0, 12)
      .map(
        ([, x], i) =>
          `<button type="button" role="option" id="mfo${i}" tabindex="-1" aria-selected="${i === 0}" data-id="${x[0]}"><img src="${IMG(x[0])}" alt="">${esc(x[1])}</button>`
      )
      .join('') || '<div class="mute" style="padding:8px" role="status">No buildable item matches.</div>';
  dd.hidden = false;
  $('#mfQ').setAttribute('aria-expanded', 'true');
  if (hits.length) $('#mfQ').setAttribute('aria-activedescendant', 'mfo0');
}
function mfClose() {
  $('#mfDD').hidden = true;
  $('#mfQ').setAttribute('aria-expanded', 'false');
  $('#mfQ').removeAttribute('aria-activedescendant');
}
function mfPick(id) {
  MF.prod = id;
  const bp = MFX.products.get(id),
    own = (IND.rows || []).filter(x => x.id === bp).sort((a, b) => a.copy - b.copy || b.me - a.me)[0];
  if (own) {
    MF.me = own.me;
    MF.te = own.te;
    if (own.copy) MF.runs = Math.min(+MF.runs || 1, own.runs);
  }
  mfSave();
  mfClose();
  mfForm();
  mfRun();
}
async function renderCalc() {
  try {
    await mfStatic();
  } catch (e) {
    $('#mfMsg').textContent = e.message;
    return;
  }
  $('#mfLocB').hidden = !hasScope(activeChar(), 'esi-location.read_location.v1');
  if (!MF.sys) {
    const h = hub();
    MF.sys = (h.sys && BR.map.sys[h.sys] && BR.map.sys[h.sys][0]) || 'Jita';
  }
  mfForm();
  if (MF.prod && !MFX.res) mfRun();
  else renderMf();
}
function mfInput(e) {
  const m = {
    mfRuns: 'runs',
    mfMe: 'me',
    mfTe: 'te',
    mfSys: 'sys',
    mfTax: 'tax',
    mfCompMe: 'compMe',
    mfFac: 'fac',
    mfMeRig: 'merig',
    mfTeRig: 'terig',
    mfMatMode: 'matMode',
    mfProdMode: 'prodMode',
    mfBuyHub: 'buyHub',
    mfSellHub: 'sellHub',
    mfInd: 'ind',
    mfAdv: 'adv',
    mfAlpha: 'alpha',
    mfComp: 'comp',
  }[e.target.id];
  if (!m) return;
  let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  if (['runs', 'me', 'te', 'compMe', 'ind', 'adv'].includes(m)) v = +v || 0;
  if (m === 'me' || m === 'compMe') v = Math.max(0, Math.min(10, v));
  if (m === 'te') v = Math.max(0, Math.min(20, v));
  MF[m] = v;
  mfSave();
  $('#mfRigs').hidden = MF.fac === 'npc';
  $('#mfTax').placeholder = String((FAC[MF.fac] || FAC.npc).tax);
  clearTimeout(MFX.t);
  MFX.t = setTimeout(mfRun, e.target.tagName === 'INPUT' && e.target.type !== 'checkbox' ? 500 : 0);
}
$('#mfForm').addEventListener('input', mfInput);
$('#mfQ').addEventListener('input', mfSuggest);
$('#mfQ').addEventListener('keydown', e => {
  const bs = [...document.querySelectorAll('#mfDD button')];
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && bs.length && !$('#mfDD').hidden) {
    e.preventDefault();
    MFX.sel = ((MFX.sel || 0) + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length;
    bs.forEach((b, i) => b.setAttribute('aria-selected', i === MFX.sel));
    $('#mfQ').setAttribute('aria-activedescendant', 'mfo' + MFX.sel);
    bs[MFX.sel].scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    const b = bs[MFX.sel || 0];
    if (b) mfPick(+b.dataset.id);
  } else if (e.key === 'Escape') mfClose();
});
$('#mfQ').addEventListener('blur', () => setTimeout(mfClose, 150));
$('#mfDD').addEventListener('mousedown', e => {
  const b = e.target.closest('button');
  if (b) {
    e.preventDefault();
    mfPick(+b.dataset.id);
  }
});
$('#mfLocB').onclick = async () => {
  const c = activeChar();
  try {
    const r = await authEsi(c, `/characters/${c.id}/location/`, 30e3);
    await brMap();
    MF.sys = BR.map.sys[r.data.solar_system_id][0];
    mfSave();
    mfForm();
    mfRun();
  } catch (e) {
    err(e.message);
  }
};
// "Build cost" from an item page or the blueprint library
async function mfOpenFor(prod, bpRow) {
  location.hash = 'industry';
  IND.tab = 'calc';
  store.set('indTab', 'calc');
  await mfStatic();
  if (bpRow) {
    MF.me = bpRow.me;
    MF.te = bpRow.te;
    MF.runs = bpRow.copy ? Math.max(1, bpRow.runs) : 1;
    MF.prod = prod;
    mfSave();
    mfForm();
    mfRun();
    indTab('calc');
  } else {
    indTab('calc');
    mfPick(prod);
  }
}
async function mfItemLink(id) {
  const b = $('#buildBtn');
  b.hidden = true;
  try {
    await mfStatic();
  } catch (e) {
    return;
  }
  if (state.type === id && MFX.products.has(id)) b.hidden = false;
}
$('#buildBtn').onclick = () => mfOpenFor(state.type);

// ---------- industry jobs ----------
const ACT = {
  1: 'Manufacturing',
  3: 'TE research',
  4: 'ME research',
  5: 'Copying',
  7: 'Reverse engineering',
  8: 'Invention',
  9: 'Reactions',
  11: 'Reactions',
};
const JB = { list: null, busy: false, errs: [], at: 0, seen: new Set(store.get('jobSeen', [])) };
async function loadJobs(quiet) {
  const cs = Object.values(chars()).filter(c => !c.bad && hasScope(c, JOB_SCOPE));
  if (!cs.length || JB.busy) return;
  JB.busy = true;
  JB.errs = [];
  if (!quiet) renderJobs();
  const list = [];
  await pool(cs, 2, async c => {
    try {
      const r = await authEsi(c, `/characters/${c.id}/industry/jobs/`, 300e3);
      (r ? r.data : []).forEach(j => list.push(Object.assign({ ch: c.name }, j)));
    } catch (e) {
      JB.errs.push(`${c.name}: ${e.message}`);
    }
  });
  const ids = [...new Set(list.map(j => j.facility_id || j.station_id))];
  try {
    await resolveLocs(ids.filter(i => i < 1e9));
  } catch (e) {}
  await pool(
    ids.filter(i => i >= 1e9 && !locNames.get(i)),
    4,
    async i => {
      try {
        const n = await structName(i);
        if (n) locNames.set(i, n);
      } catch (e) {}
    }
  );
  const tn = await typeNames(list.flatMap(j => [j.product_type_id || j.blueprint_type_id, j.blueprint_type_id]));
  list.forEach(j => {
    j.n = tn(j.product_type_id || j.blueprint_type_id);
    j.ln = locNames.get(j.facility_id) || locNames.get(j.station_id) || 'Player structure';
    j.end = Date.parse(j.end_date);
  });
  // jobs that were already finished when first seen don't alert
  if (!JB.list)
    list.forEach(j => {
      if (j.end <= Date.now()) JB.seen.add(j.job_id);
    });
  JB.list = list
    .filter(j => j.status === 'active' || j.status === 'ready' || j.status === 'paused')
    .sort((a, b) => a.end - b.end);
  JB.at = Date.now();
  JB.busy = false;
  store.set('jobSeen', [...JB.seen].slice(-500));
  renderJobs();
  jobTick();
}
function jobTick() {
  if (!JB.list) return;
  const now = Date.now(),
    done = JB.list.filter(j => j.end <= now && !JB.seen.has(j.job_id));
  if (done.length) {
    done.forEach(j => JB.seen.add(j.job_id));
    store.set('jobSeen', [...JB.seen].slice(-500));
    if (store.get('jobAlert', true) !== false)
      attention(
        done.map(j => ({
          title: `Job finished: ${j.n}`,
          body: `${j.ch}'s ${ACT[j.activity_id] || 'industry'} job (${j.runs} run${j.runs === 1 ? '' : 's'}) at ${j.ln} is ready to deliver.`,
        })),
        `Job done — ${done[0].n}`
      );
  }
  if (state.view === 'industry' && IND.tab === 'jobs') renderJobs();
}
function renderJobs() {
  if (state.view !== 'industry' || IND.tab !== 'jobs') return;
  const c = activeChar(),
    any = Object.values(chars()).some(x => hasScope(x, JOB_SCOPE));
  $('#jbActs').innerHTML = !c
    ? '<span class="mute">Log in to see your industry jobs.</span>'
    : `${any ? `<button class="btn pri" id="jbLoad" ${JB.busy ? 'disabled' : ''}>${JB.busy ? 'Loading…' : 'Refresh jobs'}</button>` : ''}${!hasScope(c, JOB_SCOPE) ? `<button class="btn ${any ? '' : 'pri'}" id="jbAllow">Allow industry job access${Object.keys(chars()).length > 1 ? ' for ' + esc(c.name) : ''}</button>` : ''}<label class="sub" style="display:flex;flex-direction:row;gap:8px;align-items:center;align-self:center;cursor:pointer"><input type="checkbox" id="jbAlert" ${store.get('jobAlert', true) !== false ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--acc)"> Alert me when a job finishes</label>`;
  $('#jbMsg').innerHTML =
    (c && !any
      ? `Industry jobs need one more read-only permission. Add <code>${JOB_SCOPE}</code> to the app's scopes on developers.eveonline.com first.`
      : JB.list
        ? `Updated ${ago(JB.at)}. Times count down live; ESI refreshes jobs every 5 minutes.`
        : '') + (JB.errs.length ? ` <span style="color:var(--warn)">${esc(JB.errs.join(' · '))}</span>` : '');
  const L = JB.list;
  if (!L) {
    $('#jbStats').hidden = true;
    $('#jbT').innerHTML = `<tr><td colspan="7" class="empty">${JB.busy ? 'Loading…' : 'No jobs loaded yet.'}</td></tr>`;
    return;
  }
  const now = Date.now(),
    ready = L.filter(j => j.end <= now || j.status === 'ready'),
    act = L.filter(j => j.end > now && j.status === 'active'),
    next = act[0];
  $('#jbStats').hidden = false;
  $('#jbStats').innerHTML = [
    ['Running', int(act.length), 'jobs in progress'],
    ['Ready', int(ready.length), 'to deliver'],
    ['Next finishes', next ? dur((next.end - now) / 1000) : '—', next ? esc(next.n) : ''],
  ]
    .map(
      ([l, b, s]) =>
        `<div class="stat ${l === 'Ready' && ready.length ? 'pos' : ''}"><span>${l}</span><b>${b}</b><i class="mute">${s}</i></div>`
    )
    .join('');
  $('#jbT').innerHTML =
    L.map(j => {
      const left = (j.end - now) / 1000,
        tot = (j.end - Date.parse(j.start_date)) / 1000,
        pc = tot > 0 ? Math.min(100, 100 * (1 - left / tot)) : 100;
      return `<tr><td><a class="il nm" href="#${j.product_type_id || j.blueprint_type_id}"><img src="${IMG(j.product_type_id || j.blueprint_type_id)}" alt=""><span>${esc(j.n)}</span></a></td><td>${ACT[j.activity_id] || 'Activity ' + j.activity_id}</td><td class="num">${int(j.runs)}</td><td>${esc(j.ch)}</td><td title="${esc(j.ln)}">${esc(j.ln)}${wpBtn([j.facility_id || j.station_id], `${j.ln} as your destination`)}</td><td class="num">${new Date(j.end).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td><td class="num">${j.status === 'paused' ? '<span class="mute">paused</span>' : left <= 0 ? '<b style="color:var(--buy)">Ready</b>' : `${dur(left)}<div class="prog" style="margin-top:4px"><i style="width:${pc}%"></i></div>`}</td></tr>`;
    }).join('') || '<tr><td colspan="7" class="empty">No industry jobs running.</td></tr>';
}
document.addEventListener('click', e => {
  const id = e.target.id;
  if (id === 'jbLoad') loadJobs();
  else if (id === 'jbAllow') login([JOB_SCOPE]);
  else if (e.target.classList.contains('libBuild')) {
    const r = (IND.rows || [])[+e.target.dataset.i];
    if (r && r.prod) mfOpenFor(r.prod, r);
  }
});
document.addEventListener('change', e => {
  if (e.target.id === 'jbAlert') {
    store.set('jobAlert', e.target.checked);
    if (e.target.checked && 'Notification' in window && Notification.permission === 'default')
      Notification.requestPermission().catch(() => {});
  }
});
setInterval(jobTick, 30e3);
setInterval(() => loadJobs(true), 10 * 60e3);
setTimeout(() => {
  if (location.protocol !== 'file:' && Object.values(chars()).some(c => !c.bad && hasScope(c, JOB_SCOPE)))
    loadJobs(true);
}, 4000);
