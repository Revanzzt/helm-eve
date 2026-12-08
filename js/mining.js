// ---------- Mining: what each ore is worth per m³ and per hour for your miners ----------
// Yield comes from the numbers the game shows on a fitted module (Show Info → Mining amount, Activation time), which
// already include skills, ship, rigs, implants and crystals, so the site doesn't need to model fittings.
// Values reuse the Ore seller's pieces: oreInfo/netYield (refining), minBest (mineral buy orders), fees (sales tax).
const MN_DEF = { miners: [], up: 85, hold: 0, trip: 0, boost: 0, hub: '', cat: 'ore', variants: false };
const MN = Object.assign({}, MN_DEF, store.get('mining', {}));
const MNX = { rows: [], sort: 'best', dir: -1, tok: 0, pick: '', busy: false, priced: new Map() };
const mnSave = () => store.set('mining', MN);
const LAST_BAND = 0.9; // "Buy orders last" counts buy orders within 10% of the top price
const MINING_SCOPE = 'esi-industry.read_character_mining.v1';
// the ore hold used to be one setting for the whole fleet; it now belongs to each miner
MN.miners.forEach(m => {
  if (m.hold == null && +MN.hold) m.hold = MN.hold;
  if (!m.uid) m.uid = Math.random().toString(36).slice(2, 10);
  // every mining module starts at a 1% critical success chance and 200% bonus yield
  if (m.cc == null) m.cc = 1;
  if (m.cb == null) m.cb = 200;
});

// m³ per minute of one miner, as the game shows it (before boost, uptime and trips)
// … plus the average extra from critical successes: chance × bonus yield (both as the module's Show Info has them)
const mnCrit = m => 1 + (Math.max(0, +m.cc || 0) / 100) * (Math.max(0, +m.cb || 0) / 100);
const mnRate = m => {
  const a = +m.amt || 0,
    c = +m.cyc || 0,
    k = +m.k || 0;
  return a > 0 && c > 0 && k > 0 ? ((a * k * 60) / c) * mnCrit(m) : 0;
};
const mnCut = () => Math.min(90, Math.max(0, +MN.boost || 0)) / 100;
const mnUp = () => Math.min(100, Math.max(1, +MN.up || 85)) / 100;
// m³ per minute while mining: the boost shortens the cycle, uptime trims it
const mnLive = (rate, boosted) => (boosted && mnCut() ? rate / (1 - mnCut()) : rate) * mnUp();
// m³ per hour over a session: fill the hold at the live rate, then spend the unload trip away from the rocks
function mnHour(rate, boosted, hold) {
  if (!rate) return 0;
  const r = mnLive(rate, boosted),
    h = hold === undefined ? +MN.hold || 0 : +hold || 0,
    trip = +MN.trip || 0;
  return h > 0 && trip > 0 ? (60 * h) / (h / r + trip) : 60 * r;
}
// minutes to fill an empty ore hold, with the boost if one is set
const mnFill = m => {
  const r = mnRate(m),
    h = +m.hold || 0;
  return r && h ? h / mnLive(r, !!mnCut()) : null;
};
function mnFleet() {
  const ms = MN.miners.filter(m => mnRate(m) > 0);
  const base = ms.reduce((a, m) => a + mnHour(mnRate(m), false, m.hold), 0),
    boosted = ms.reduce((a, m) => a + mnHour(mnRate(m), true, m.hold), 0);
  return { n: ms.length, base, boosted, avg: ms.length ? base / ms.length : 0, now: mnCut() ? boosted : base };
}
const mnDur = min =>
  min == null || !isFinite(min)
    ? '—'
    : min < 60
      ? Math.max(1, Math.round(min)) + ' min'
      : Math.floor(min / 60) + ' h ' + String(Math.round(min % 60)).padStart(2, '0') + ' min';
const mnClock = ms => {
  const s = Math.max(0, Math.round(ms / 1000)),
    h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
};

// ---------- miners table ----------
function mnDefaults() {
  if (MN.miners.length) return;
  const names = Object.values(chars())
    .map(c => c.name)
    .filter(Boolean);
  MN.miners = (names.length ? names : ['Miner 1']).map(n => mnNew(n));
}
const mnNew = n => ({
  uid: Math.random().toString(36).slice(2, 10),
  n,
  amt: '',
  cyc: '',
  k: 2,
  cc: 1,
  cb: 200,
  hold: '',
});
const mnRateTxt = m => (mnRate(m) ? (+mnRate(m).toFixed(1)).toLocaleString('en-US') : '—');
function mnTimerCell(m) {
  if (!m.end)
    return `<button type="button" class="btn sm" data-start ${mnFill(m) ? '' : 'disabled title="Set yield and ore hold first"'} aria-label="Start ${esc(m.n)}'s hold timer">Start</button>`;
  const left = m.end - Date.now();
  return `<span class="mntm${left <= 0 ? ' full' : ''}" data-left>${left <= 0 ? 'Full' : mnClock(left)}</span> <button type="button" class="btn sm" data-stop aria-label="${left <= 0 ? 'Restart' : 'Stop'} ${esc(m.n)}'s hold timer">${left <= 0 ? 'Restart' : 'Stop'}</button>`;
}
function renderMiners() {
  $('#mnMiners').innerHTML = MN.miners
    .map(
      (m, i) => `<tr data-i="${i}">
      <td><input class="inp" data-f="n" value="${esc(m.n)}" aria-label="Miner name" style="width:130px"></td>
      <td class="num"><input class="inp" data-f="amt" type="number" min="0" step="0.1" inputmode="decimal" value="${esc(m.amt)}" aria-label="Mining amount in m³ for ${esc(m.n)}" style="width:96px"></td>
      <td class="num"><input class="inp" data-f="cyc" type="number" min="0" step="0.1" inputmode="decimal" value="${esc(m.cyc)}" aria-label="Activation time in seconds for ${esc(m.n)}" style="width:96px"></td>
      <td class="num"><input class="inp" data-f="k" type="number" min="0" max="8" step="1" inputmode="numeric" value="${esc(m.k)}" aria-label="Modules fitted on ${esc(m.n)}" style="width:60px"></td>
      <td class="num nowrap"><input class="inp" data-f="cc" type="number" min="0" max="100" step="0.1" inputmode="decimal" value="${esc(m.cc)}" aria-label="Critical success chance % for ${esc(m.n)}" style="width:66px"> <input class="inp" data-f="cb" type="number" min="0" step="1" inputmode="numeric" value="${esc(m.cb)}" aria-label="Critical success bonus yield % for ${esc(m.n)}" style="width:72px"></td>
      <td class="num" data-rate>${mnRateTxt(m)}</td>
      <td class="num"><input class="inp" data-f="hold" type="number" min="0" step="1000" inputmode="numeric" value="${esc(m.hold)}" aria-label="Ore hold in m³ for ${esc(m.n)}" style="width:100px"></td>
      <td class="num" data-fill>${mnDur(mnFill(m))}</td>
      <td class="nowrap" data-timer>${mnTimerCell(m)}</td>
      <td><button type="button" class="btn sm" data-del aria-label="Remove ${esc(m.n)}">Remove</button></td></tr>`
    )
    .join('');
  mnTick();
}
$('#mnMiners').addEventListener('input', e => {
  const tr = e.target.closest('tr'),
    f = e.target.dataset.f;
  if (!tr || !f) return;
  const m = MN.miners[+tr.dataset.i];
  m[f] = e.target.value;
  tr.querySelector('[data-rate]').textContent = mnRateTxt(m);
  tr.querySelector('[data-fill]').textContent = mnDur(mnFill(m));
  if (!m.end) tr.querySelector('[data-timer]').innerHTML = mnTimerCell(m);
  mnSave();
  renderMn();
});
$('#mnMiners').addEventListener('click', e => {
  const tr = e.target.closest('tr');
  if (!tr) return;
  const m = MN.miners[+tr.dataset.i];
  if (e.target.closest('[data-del]')) {
    MN.miners.splice(+tr.dataset.i, 1);
    mnSave();
    renderMiners();
    renderMn();
    return;
  }
  if (e.target.closest('[data-start]')) mnStart(m);
  else if (e.target.closest('[data-stop]')) {
    const full = m.end && m.end <= Date.now();
    m.end = null;
    m.told = false;
    if (full) mnStart(m);
  } else return;
  mnSave();
  tr.querySelector('[data-timer]').innerHTML = mnTimerCell(m);
  mnTick();
});
function mnStart(m) {
  const min = mnFill(m);
  if (!min) return;
  m.end = Date.now() + min * 60e3;
  m.told = false;
  // ask once for desktop notifications, so a full hold can alert from a background tab
  try {
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  } catch (e) {}
}
// one ticker for every running hold timer; it stops itself when none are running
let mnTickT = null;
function mnTick() {
  const running = () => MN.miners.some(m => m.end && !m.told);
  if (mnTickT || !running()) return;
  mnTickT = setInterval(() => {
    const now = Date.now(),
      full = [];
    MN.miners.forEach((m, i) => {
      if (!m.end) return;
      const tr = $('#mnMiners').querySelector(`tr[data-i="${i}"]`),
        cell = tr && tr.querySelector('[data-left]');
      if (cell) cell.textContent = m.end - now <= 0 ? 'Full' : mnClock(m.end - now);
      if (m.end <= now && !m.told) {
        m.told = true;
        full.push(m);
        if (tr) tr.querySelector('[data-timer]').innerHTML = mnTimerCell(m);
      }
    });
    if (full.length) {
      mnSave();
      attention(
        full.map(m => ({ title: `${m.n}: ore hold full`, body: 'Time to unload, or swap to the next rock.' })),
        full.length > 1 ? 'Ore holds full' : full[0].n + ': hold full'
      );
    }
    if (!running()) {
      clearInterval(mnTickT);
      mnTickT = null;
    }
  }, 1000);
}
$('#mnAdd').onclick = () => {
  MN.miners.push(mnNew('Miner ' + (MN.miners.length + 1)));
  mnSave();
  renderMiners();
  const ins = $('#mnMiners').querySelectorAll('tr:last-child input');
  if (ins[1]) ins[1].focus();
  renderMn();
};
[
  ['mnUp', 'up'],
  ['mnTrip', 'trip'],
  ['mnBoost', 'boost'],
].forEach(([id, k]) =>
  $('#' + id).addEventListener('input', () => {
    MN[k] = +$('#' + id).value || 0;
    mnSave();
    document.querySelectorAll('#mnMiners tr').forEach(tr => {
      const m = MN.miners[+tr.dataset.i];
      tr.querySelector('[data-fill]').textContent = mnDur(mnFill(m));
    });
    renderMn();
  })
);
$('#mnCat').addEventListener('change', () => {
  MN.cat = $('#mnCat').value;
  mnSave();
});
$('#mnVar').addEventListener('change', () => {
  MN.variants = $('#mnVar').checked;
  mnSave();
});
$('#mnHub').addEventListener('change', () => {
  MN.hub = $('#mnHub').value;
  mnSave();
});
$('#mnPick').addEventListener('change', () => {
  MNX.pick = $('#mnPick').value;
  renderCmp();
});

// ---------- which ores ----------
// Ores of one kind (asteroid ore, moon ore, ice) from CCP's static data. A "variant" is a type whose name is another
// type's in the same group plus a grade word (Veldspar II-Grade, Copious Cobaltite, Blue Ice IV-Grade).
function mnOres(kind, variants) {
  if (SD.t) {
    const groups = new Map();
    for (const id in SD.t) {
      const c = sdCat(id),
        t = SD.t[id];
      if (!c || c.cat !== 25 || !t[2] || /^(batch |ancient )?compressed /i.test(t[0])) continue;
      const k = /^ice$/i.test(c.group) ? 'ice' : /moon/i.test(c.group) ? 'moon' : 'ore';
      if (!groups.has(c.group)) groups.set(c.group, []);
      groups.get(c.group).push({ id: +id, n: t[0], k });
    }
    const out = [];
    groups.forEach(list =>
      list.forEach(x => {
        const isVar = list.some(o => o !== x && (x.n.startsWith(o.n + ' ') || x.n.endsWith(' ' + o.n)));
        if (x.k === kind && (variants || !isVar)) out.push(x);
      })
    );
    return out;
  }
  // offline copy: the hand-made tables in tools.js (base types only)
  return Object.keys(kind === 'ice' ? ICE : kind === 'moon' ? MOON : ORE)
    .filter(n => variants || !/-Grade$|^(Enriched|Pristine|Thick|Smooth) /.test(n))
    .map(n => ({ id: null, n, k: kind }));
}
async function mnIds(list) {
  const need = list.filter(x => !x.id).map(x => x.n),
    comp = list.map(x => 'Compressed ' + x.n);
  const fromSd = n => (SD.byName && SD.byName.get(n.toLowerCase())) || null;
  const miss = [...need, ...comp].filter(n => !fromSd(n));
  const got = miss.length ? await resolveNames(miss) : new Map();
  const idOf = n => fromSd(n) || (got.get(n.toLowerCase()) || {}).id || null;
  list.forEach(x => {
    x.id = x.id || idOf(x.n);
    x.cid = idOf('Compressed ' + x.n);
  });
  return list.filter(x => x.id);
}
// buy orders within 10% of the top price: units the market would take now without a big discount
const mnDepth = b => {
  if (!b.b.length) return 0;
  const floor = b.b[0].price * LAST_BAND;
  return b.b.filter(o => o.price >= floor).reduce((a, o) => a + o.volume_remain, 0);
};

// ---------- pricing one ore ----------
// Daily per-m³ value series from CCP's history (region-wide average traded price): parts = [{id, per}] where per is
// how many units of that item one raw unit of ore turns into (1 for raw or compressed, the mineral yield for refined).
async function mnSeries(h, parts, vol) {
  const hs = await Promise.all(parts.map(p => getHistory(h.r, p.id).catch(() => [])));
  const by = hs.map(list => new Map(list.map(d => [d.date, d.average])));
  const days = [...by[0].keys()].sort().slice(-30);
  return days
    .filter(d => by.every(m => m.has(d)))
    .map(d => parts.reduce((a, p, i) => a + p.per * by[i].get(d), 0) / vol);
}
// last 7 days' average against the days before them in the 30
function mnTrend(series) {
  if (!series || series.length < 14) return null;
  const last = series.slice(-7),
    prev = series.slice(0, -7),
    avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  if (!(avg(prev) > 0)) return null;
  const t = avg(last) / avg(prev) - 1;
  return Math.abs(t) < 5e-4 ? 0 : t; // under 0.05% counts as flat
}
async function mnPriceOne(o, h, st) {
  const [vol, ro, co] = await Promise.all([
    volOf(o.id),
    getOrders(h.r, o.id),
    o.cid ? getOrders(h.r, o.cid) : Promise.resolve([]),
  ]);
  if (!(vol > 0)) return null;
  const R = best(ro, h, true),
    C = best(co, h, true),
    row = { id: o.id, n: o.n, vol, raw: null, comp: null, ref: null, lim: {}, parts: {} };
  if (R.buy != null) {
    row.raw = (R.buy / vol) * (1 - st);
    row.lim.raw = [{ have: mnDepth(R), per: 1 }];
    row.parts.raw = [{ id: o.id, per: 1 }];
  }
  // one compressed unit holds one raw unit's ore (since CCP's 2022 compression change)
  if (C.buy != null) {
    row.comp = (C.buy / vol) * (1 - st);
    row.lim.comp = [{ have: mnDepth(C), per: 1 }];
    row.parts.comp = [{ id: o.cid, per: 1 }];
  }
  const inf = oreInfo(o.n);
  if (inf) {
    const y = netYield(inf.cat, inf.sk),
      P = inf.portion || 100;
    let v = 0,
      ok = true;
    const lim = [],
      parts = [];
    for (const [m, q] of Object.entries(inf.mins)) {
      const b = await minBest(h, m),
        per = (Math.round(q * inf.mult) * y) / P; // mineral units from one raw unit
      if (b.buy == null) {
        ok = false;
        break;
      }
      v += per * b.buy;
      lim.push({ have: mnDepth(b), per });
      parts.push({ id: await matId(m), per });
    }
    if (ok && v > 0) {
      row.ref = (v / vol) * (1 - st);
      row.lim.ref = lim;
      row.parts.ref = parts.filter(p => p.id);
    }
  }
  const opts = [
    ['Raw', row.raw, 'raw'],
    ['Compressed', row.comp, 'comp'],
    ['Refined', row.ref, 'ref'],
  ].filter(x => x[1] != null);
  if (!opts.length) return null;
  const top = opts.reduce((a, x) => (x[1] > a[1] ? x : a));
  row.via = top[0];
  row.best = top[1];
  row.key = top[2];
  try {
    const parts = row.parts[row.key];
    row.spark = parts && parts.length ? await mnSeries(h, parts, vol) : null;
  } catch (e) {
    row.spark = null;
  }
  row.trend = mnTrend(row.spark);
  return row;
}

// ---------- pricing ----------
const mnHubNow = () => HUBS.find(x => x.k === MN.hub) || hub();
$('#mnGo').onclick = async () => {
  await sdeReady();
  const my = ++MNX.tok,
    h = mnHubNow(),
    st = fees(h).st,
    btn = $('#mnGo'),
    bar = $('#mnProg').firstElementChild,
    msg = $('#mnMsg');
  btn.disabled = true;
  MNX.busy = true;
  $('#mnProgRow').hidden = false;
  bar.style.width = '2%';
  msg.textContent = 'Finding ores…';
  err('');
  try {
    const list = await mnIds(mnOres(MN.cat, MN.variants));
    MNX.rows = [];
    MNX.hub = h;
    MNX.priced = new Map();
    let done = 0;
    await pool(list, 4, async o => {
      if (my !== MNX.tok) return;
      try {
        const row = await mnPriceOne(o, h, st);
        if (row) {
          MNX.rows.push(row);
          MNX.priced.set(row.id, row);
        }
      } catch (e) {}
      done++;
      if (my === MNX.tok) {
        bar.style.width = 2 + (98 * done) / list.length + '%';
        msg.textContent = `Priced ${done} of ${list.length} at ${h.n}…`;
        if (done % 10 === 0) renderMn();
      }
    });
    if (my !== MNX.tok) return;
    msg.textContent = `${MNX.rows.length} ores priced at ${h.n} station. Market orders are cached for up to 5 minutes.`;
    bar.style.width = '100%';
  } catch (e) {
    err(e.message);
    msg.textContent = '';
  }
  if (my === MNX.tok) MNX.busy = false;
  btn.disabled = false;
  renderMn();
};

// ---------- results ----------
// hours of mining the buy orders can absorb: for refined, the first mineral to run out decides
function mnLast(row, m3h) {
  const lim = row.lim[row.key];
  if (!lim || !m3h) return null;
  const unitsH = m3h / row.vol;
  return Math.min(...lim.map(l => (l.per > 0 ? l.have / (l.per * unitsH) : Infinity)));
}
const mnHrs = h =>
  h == null
    ? '—'
    : !isFinite(h)
      ? '—'
      : h >= 100
        ? '100+ h'
        : h >= 1
          ? h.toFixed(h < 10 ? 1 : 0) + ' h'
          : Math.round(h * 60) + ' min';
// a 30-day line, rising green or falling red
function mnSpark(s, t) {
  if (!s || s.length < 2) return '';
  const lo = Math.min(...s),
    hi = Math.max(...s),
    W = 70,
    H = 18,
    pts = s
      .map(
        (v, i) =>
          `${((i / (s.length - 1)) * W).toFixed(1)},${(H - 1 - ((v - lo) / (hi - lo || 1)) * (H - 2)).toFixed(1)}`
      )
      .join(' ');
  return `<svg class="mnsp" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${t > 0 ? 'var(--buy)' : t < 0 ? 'var(--sell)' : 'var(--mute)'}" stroke-width="1.5"/></svg>`;
}
function renderMn() {
  const F = mnFleet();
  const top = MNX.rows.length ? MNX.rows.reduce((a, r) => (r.best > a.best ? r : a)) : null;
  $('#mnStats').innerHTML = [
    [int(F.now), 'm³ mined per hour, whole fleet'],
    [int(F.n), F.n === 1 ? 'miner with yield set' : 'miners with yield set'],
    [top && F.now ? short(top.best * F.now) : '—', top ? 'ISK / hour on ' + esc(top.n) : 'ISK / hour on the best ore'],
    [top ? int(top.best) : '—', 'best ISK per m³'],
  ]
    .map(([v, l]) => `<div class="stat"><b>${v}</b><span>${l}</span></div>`)
    .join('');
  const m3h = F.now;
  MNX.rows.forEach(r => {
    r.hr = m3h ? r.best * m3h : null;
    r.last = mnLast(r, m3h);
  });
  const k = MNX.sort,
    rows = MNX.rows.slice().sort((a, b) => {
      const x = a[k],
        y = b[k];
      if (typeof x === 'string' || typeof y === 'string')
        return MNX.dir * String(x || '').localeCompare(String(y || ''));
      return MNX.dir * ((x == null ? -Infinity : x) - (y == null ? -Infinity : y));
    });
  const cell = (v, on) => `<td class="num${on ? ' hi' : ''}">${v == null ? '—' : int(v)}</td>`;
  $('#mnT').innerHTML = rows.length
    ? rows
        .map(
          r =>
            `<tr><td><a class="il" href="#${r.id}">${esc(r.n)}</a></td><td>${esc(r.via)}</td><td class="num"><b>${int(r.best)}</b></td><td class="num">${r.hr == null ? '<span class="mute" title="Set your miners’ yield above">—</span>' : short(r.hr)}</td>${cell(r.raw, r.key === 'raw')}${cell(r.comp, r.key === 'comp')}${cell(r.ref, r.key === 'ref')}<td class="num">${mnHrs(r.last)}</td><td class="num nowrap">${mnSpark(r.spark, r.trend)} <span class="${r.trend > 0 ? 'up' : r.trend < 0 ? 'dn' : 'mute'}">${pct(r.trend)}</span></td></tr>`
        )
        .join('')
    : `<tr><td colspan="9" class="empty">${MNX.busy ? 'Pricing…' : MNX.tok ? 'No prices found at this hub.' : 'Press Price ores.'}</td></tr>`;
  const sel = $('#mnPick'),
    keep = MNX.pick && MNX.rows.some(r => String(r.id) === MNX.pick) ? MNX.pick : top ? String(top.id) : '';
  sel.innerHTML = MNX.rows.length
    ? MNX.rows
        .slice()
        .sort((a, b) => b.best - a.best)
        .map(r => `<option value="${r.id}">${esc(r.n)} — ${int(r.best)} ISK/m³</option>`)
        .join('')
    : '<option value="">Price ores first</option>';
  sel.value = keep;
  MNX.pick = keep;
  renderCmp();
  if (MNX.led) renderLedger();
}
// Does a booster pay? Compare the fleet boosted vs. unboosted, and vs. the booster character mining instead.
function renderCmp() {
  const F = mnFleet(),
    r = MNX.rows.find(x => String(x.id) === MNX.pick),
    box = $('#mnCmp');
  if (!F.n) {
    box.textContent = 'Set at least one miner’s Mining amount and Activation time above.';
    return;
  }
  if (!+MN.boost) {
    box.textContent =
      'Enter the boost’s cycle time cut above to compare a booster with putting that character in a mining ship.';
    return;
  }
  if (!r) {
    box.textContent = 'Press Price ores to put ISK on the comparison.';
    return;
  }
  const v = r.best,
    gainBoost = (F.boosted - F.base) * v,
    gainMiner = F.avg * v,
    win = gainBoost >= gainMiner;
  box.innerHTML = `On ${esc(r.n)} at ${int(v)} ISK/m³:
    <ul class="mnul">
      <li>Your ${int(F.n)} miner${F.n > 1 ? 's' : ''} alone: <b>${short(F.base * v)} ISK/hour</b> (${int(F.base)} m³/h).</li>
      <li>With the booster: <b>${short(F.boosted * v)} ISK/hour</b>, so the booster adds <b>${short(gainBoost)}</b>.</li>
      <li>If that character mined instead, at your miners’ average rate: it would add <b>${short(gainMiner)}</b>.</li>
    </ul>
    <b>${win ? 'The booster earns more' : 'Another miner earns more'}</b> by about ${short(Math.abs(gainBoost - gainMiner))} ISK/hour. ${F.n < 2 ? 'Boosts pay off more as the fleet grows, because one booster speeds up every miner.' : ''}`;
}

// ---------- your mining ledger ----------
// Every logged-in character's last 30 days, valued with the same hub, fees and refining as the table above.
$('#mnLedGo').onclick = async () => {
  await sdeReady();
  const cs = Object.values(chars()),
    msg = $('#mnLedMsg'),
    btn = $('#mnLedGo'),
    h = mnHubNow(),
    st = fees(h).st;
  if (!cs.length) {
    msg.textContent = 'Log in under My pilot first.';
    return;
  }
  btn.disabled = true;
  const out = [];
  try {
    for (const c of cs) {
      if (!hasScope(c, MINING_SCOPE)) {
        out.push({ c, err: 'No mining ledger permission — log in again under My pilot to allow it.' });
        continue;
      }
      msg.textContent = `Reading ${c.name}'s ledger…`;
      try {
        const led = await authPages(c, `/characters/${c.id}/mining/`, 600e3);
        out.push({ c, led });
      } catch (e) {
        out.push({ c, err: e.message });
      }
    }
    // price every ore type anyone mined, reusing the table's prices when they're for the same hub
    const ids = [...new Set(out.flatMap(x => (x.led || []).map(m => m.type_id)))];
    let n = 0;
    await pool(ids, 4, async id => {
      msg.textContent = `Pricing ${++n} of ${ids.length} ores mined…`;
      if (MNX.priced.has(id) && MNX.hub === h) return;
      try {
        const name = sdName(id),
          cid = (SD.byName && SD.byName.get('compressed ' + name.toLowerCase())) || null,
          row = await mnPriceOne({ id, n: name, cid }, h, st);
        if (row) MNX.priced.set(id, row);
      } catch (e) {}
    });
    MNX.led = { out, h };
    msg.textContent = `${out.length} character${out.length > 1 ? 's' : ''}, valued at ${h.n}.`;
    renderLedger();
  } catch (e) {
    msg.textContent = e.message;
  }
  btn.disabled = false;
};
function renderLedger() {
  const { out } = MNX.led,
    top = MNX.rows.length ? MNX.rows.reduce((a, r) => (r.best > a.best ? r : a)) : null;
  $('#mnLed').innerHTML = out
    .map(({ c, led, err: e }) => {
      if (e) return `<tr><td>${esc(c.name)}</td><td colspan="8" class="mute">${esc(e)}</td></tr>`;
      if (!led.length)
        return `<tr><td>${esc(c.name)}</td><td colspan="8" class="mute">Nothing mined in the last 30 days.</td></tr>`;
      let m3 = 0,
        isk = 0,
        known = 0;
      const days = new Set(),
        byType = new Map();
      led.forEach(x => {
        const r = MNX.priced.get(x.type_id),
          vol = r ? r.vol : (SD.t && SD.t[x.type_id] && +SD.t[x.type_id][5]) || 0,
          v = x.quantity * vol;
        m3 += v;
        days.add(x.date);
        byType.set(x.type_id, (byType.get(x.type_id) || 0) + v);
        if (r) {
          isk += v * r.best;
          known += v;
        }
      });
      const mostly = [...byType.entries()].sort((a, b) => b[1] - a[1])[0],
        perM3 = known ? isk / known : null,
        miner = MN.miners.find(m => m.n.trim().toLowerCase() === c.name.toLowerCase() && mnRate(m)),
        hours = miner ? m3 / mnHour(mnRate(miner), !!mnCut(), miner.hold) : null,
        gain = top && perM3 != null ? (top.best - perM3) * known : null;
      return `<tr><td>${esc(c.name)}</td><td class="num">${int(m3)}</td><td class="num">${int(days.size)}</td><td class="num">${int(m3 / Math.max(1, days.size))}</td><td class="num">${hours == null ? '<span class="mute" title="Add a miner row with this character’s name">—</span>' : int(hours)}</td><td class="num up">${short(isk)}${known < m3 * 0.999 ? ' <span class="mute" title="Some ore couldn’t be priced at this hub">*</span>' : ''}</td><td class="num">${int(perM3)}</td><td>${mostly ? esc(sdName(mostly[0])) : '—'}</td><td class="num">${gain == null ? '<span class="mute" title="Press Price ores above">—</span>' : gain > 0 ? `<span class="up">+${short(gain)}</span> <span class="mute">on ${esc(top.n)}</span>` : '<span class="up">Already the best</span>'}</td></tr>`;
    })
    .join('');
}

document.querySelectorAll('#v-mine th[data-k]').forEach(th =>
  th.addEventListener('click', () => {
    const k = th.dataset.k;
    MNX.dir = MNX.sort === k ? -MNX.dir : k === 'n' || k === 'via' ? 1 : -1;
    MNX.sort = k;
    document.querySelectorAll('#v-mine th[data-k]').forEach(x => x.removeAttribute('aria-sort'));
    th.setAttribute('aria-sort', MNX.dir > 0 ? 'ascending' : 'descending');
    renderMn();
  })
);
function openMine() {
  mnDefaults();
  $('#mnHub').innerHTML = HUBS.map(h => `<option value="${h.k}">${esc(h.n)}</option>`).join('');
  $('#mnHub').value = HUBS.some(h => h.k === MN.hub) ? MN.hub : hub().k;
  $('#mnCat').value = MN.cat;
  $('#mnVar').checked = !!MN.variants;
  $('#mnUp').value = MN.up;
  $('#mnTrip').value = MN.trip || '';
  $('#mnBoost').value = MN.boost || '';
  renderMiners();
  renderMn();
}
// a hold timer started earlier keeps counting (and alerts) even if the Mining tab isn't open; one that ran out more
// than five minutes ago, while the page was closed, just shows Full without a late alert
MN.miners.forEach(m => {
  if (m.end && m.end < Date.now() - 300e3) m.told = true;
});
mnTick();
