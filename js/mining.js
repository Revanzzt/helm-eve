// ---------- Mining: what each ore is worth per m³ and per hour for your miners ----------
// Yield comes from the numbers the game shows on a fitted module (Show Info → Mining amount, Activation time), which
// already include skills, ship, rigs, implants and crystals, so the site doesn't need to model fittings.
// Values reuse the Ore seller's pieces: oreInfo/netYield (refining), minBest (mineral buy orders), fees (sales tax).
const MN_DEF = { miners: [], up: 85, hold: 0, trip: 0, boost: 0, hub: '', cat: 'ore', variants: false };
const MN = Object.assign({}, MN_DEF, store.get('mining', {}));
const MNX = { rows: [], sort: 'best', dir: -1, tok: 0, pick: '', busy: false };
const mnSave = () => store.set('mining', MN);
const LAST_BAND = 0.9; // "Buy orders last" counts buy orders within 10% of the top price

// m³ per minute of one miner, as the game shows it (before boost, uptime and trips)
const mnRate = m => {
  const a = +m.amt || 0,
    c = +m.cyc || 0,
    k = +m.k || 0;
  return a > 0 && c > 0 && k > 0 ? (a * k * 60) / c : 0;
};
// m³ per hour actually mined: boost shortens the cycle, uptime trims it, unload trips pause it
function mnHour(rate, boosted) {
  if (!rate) return 0;
  const cut = Math.min(90, Math.max(0, +MN.boost || 0)) / 100,
    r = boosted && cut ? rate / (1 - cut) : rate,
    hold = +MN.hold || 0,
    trip = +MN.trip || 0,
    // time to fill the hold, then the trip; per minute that leaves r × fill / (fill + trip)
    eff = hold > 0 && trip > 0 ? r * (hold / r / (hold / r + trip)) : r;
  return eff * 60 * (Math.min(100, Math.max(1, +MN.up || 85)) / 100);
}
function mnFleet() {
  const rates = MN.miners.map(mnRate).filter(r => r > 0);
  const base = rates.reduce((a, r) => a + mnHour(r, false), 0),
    boosted = rates.reduce((a, r) => a + mnHour(r, true), 0);
  return {
    n: rates.length,
    base,
    boosted,
    avg: rates.length ? base / rates.length : 0,
    now: +MN.boost ? boosted : base,
  };
}

// ---------- miners table ----------
function mnDefaults() {
  if (MN.miners.length) return;
  const names = Object.values(chars())
    .map(c => c.name)
    .filter(Boolean);
  MN.miners = (names.length ? names : ['Miner 1']).map(n => ({ n, amt: '', cyc: '', k: 2 }));
}
function renderMiners() {
  $('#mnMiners').innerHTML = MN.miners
    .map(
      (m, i) => `<tr data-i="${i}">
      <td><input class="inp" data-f="n" value="${esc(m.n)}" aria-label="Miner name" style="width:130px"></td>
      <td class="num"><input class="inp" data-f="amt" type="number" min="0" step="0.1" inputmode="decimal" value="${esc(m.amt)}" aria-label="Mining amount in m³ for ${esc(m.n)}" style="width:96px"></td>
      <td class="num"><input class="inp" data-f="cyc" type="number" min="0" step="0.1" inputmode="decimal" value="${esc(m.cyc)}" aria-label="Activation time in seconds for ${esc(m.n)}" style="width:96px"></td>
      <td class="num"><input class="inp" data-f="k" type="number" min="0" max="8" step="1" inputmode="numeric" value="${esc(m.k)}" aria-label="Modules fitted on ${esc(m.n)}" style="width:60px"></td>
      <td class="num" data-rate>${mnRate(m) ? (+mnRate(m).toFixed(1)).toLocaleString('en-US') : '—'}</td>
      <td><button type="button" class="btn sm" data-del aria-label="Remove ${esc(m.n)}">Remove</button></td></tr>`
    )
    .join('');
}
$('#mnMiners').addEventListener('input', e => {
  const tr = e.target.closest('tr'),
    f = e.target.dataset.f;
  if (!tr || !f) return;
  const m = MN.miners[+tr.dataset.i];
  m[f] = e.target.value;
  tr.querySelector('[data-rate]').textContent = mnRate(m) ? (+mnRate(m).toFixed(1)).toLocaleString('en-US') : '—';
  mnSave();
  renderMn();
});
$('#mnMiners').addEventListener('click', e => {
  if (!e.target.closest('[data-del]')) return;
  MN.miners.splice(+e.target.closest('tr').dataset.i, 1);
  mnSave();
  renderMiners();
  renderMn();
});
$('#mnAdd').onclick = () => {
  MN.miners.push({ n: 'Miner ' + (MN.miners.length + 1), amt: '', cyc: '', k: 2 });
  mnSave();
  renderMiners();
  const ins = $('#mnMiners').querySelectorAll('tr:last-child input');
  if (ins[1]) ins[1].focus();
  renderMn();
};
[
  ['mnUp', 'up'],
  ['mnHold', 'hold'],
  ['mnTrip', 'trip'],
  ['mnBoost', 'boost'],
].forEach(([id, k]) =>
  $('#' + id).addEventListener('input', () => {
    MN[k] = +$('#' + id).value || 0;
    mnSave();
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

// ---------- pricing ----------
$('#mnGo').onclick = async () => {
  await sdeReady();
  const my = ++MNX.tok,
    h = HUBS.find(x => x.k === MN.hub) || hub(),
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
    let done = 0;
    await pool(list, 4, async o => {
      if (my !== MNX.tok) return;
      try {
        const [vol, ro, co] = await Promise.all([
          volOf(o.id),
          getOrders(h.r, o.id),
          o.cid ? getOrders(h.r, o.cid) : Promise.resolve([]),
        ]);
        if (!(vol > 0)) throw new Error('no volume');
        const R = best(ro, h, true),
          C = best(co, h, true),
          row = { id: o.id, n: o.n, vol, raw: null, comp: null, ref: null, lim: {} };
        if (R.buy != null) {
          row.raw = (R.buy / vol) * (1 - st);
          row.lim.raw = [{ have: mnDepth(R), per: 1 }];
        }
        // one compressed unit holds one raw unit's ore (since CCP's 2022 compression change)
        if (C.buy != null) {
          row.comp = (C.buy / vol) * (1 - st);
          row.lim.comp = [{ have: mnDepth(C), per: 1 }];
        }
        const inf = oreInfo(o.n);
        if (inf) {
          const y = netYield(inf.cat),
            P = inf.portion || 100;
          let v = 0,
            ok = true;
          const lim = [];
          for (const [m, q] of Object.entries(inf.mins)) {
            const b = await minBest(h, m),
              per = (Math.round(q * inf.mult) * y) / P; // mineral units from one raw unit
            if (b.buy == null) {
              ok = false;
              break;
            }
            v += per * b.buy;
            lim.push({ have: mnDepth(b), per });
          }
          if (ok && v > 0) {
            row.ref = (v / vol) * (1 - st);
            row.lim.ref = lim;
          }
        }
        const opts = [
          ['Raw', row.raw, 'raw'],
          ['Compressed', row.comp, 'comp'],
          ['Refined', row.ref, 'ref'],
        ].filter(x => x[1] != null);
        if (opts.length) {
          const top = opts.reduce((a, x) => (x[1] > a[1] ? x : a));
          row.via = top[0];
          row.best = top[1];
          row.key = top[2];
          MNX.rows.push(row);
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
    renderMn();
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
function renderMn() {
  const F = mnFleet();
  const top = MNX.rows.length ? MNX.rows.reduce((a, r) => (r.best > a.best ? r : a)) : null;
  $('#mnStats').innerHTML = [
    [int(F.now), 'm³ mined per hour, whole fleet'],
    [F.n, F.n === 1 ? 'miner with yield set' : 'miners with yield set'],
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
            `<tr><td><a class="il" href="#${r.id}">${esc(r.n)}</a></td><td>${esc(r.via)}</td><td class="num"><b>${int(r.best)}</b></td><td class="num">${r.hr == null ? '<span class="mute" title="Set your miners’ yield above">—</span>' : short(r.hr)}</td>${cell(r.raw, r.key === 'raw')}${cell(r.comp, r.key === 'comp')}${cell(r.ref, r.key === 'ref')}<td class="num">${mnHrs(r.last)}</td></tr>`
        )
        .join('')
    : `<tr><td colspan="8" class="empty">${MNX.busy ? 'Pricing…' : MNX.tok ? 'No prices found at this hub.' : 'Press Price ores.'}</td></tr>`;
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
  $('#mnHold').value = MN.hold || '';
  $('#mnTrip').value = MN.trip || '';
  $('#mnBoost').value = MN.boost || '';
  renderMiners();
  renderMn();
}
