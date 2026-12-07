// ---------- Industry: BPO shopping route planner ----------
// 1) sell orders for each wanted blueprint in the chosen regions (ESI),
// 2) pick stations: greedy set cover that favours stations near the stops already chosen,
//    allowing a price premium over the cheapest seller, then drops stops that aren't needed,
// 3) order the stops: nearest neighbour + 2-opt on jump counts from the star map in data/systems.json.
const BR = {
  map: null,
  offers: null,
  types: null,
  busy: false,
  stop: false,
  res: null,
  prem: store.get('brPrem', 10),
  hs: store.get('brHs', true),
  regs: null,
};

async function brMap() {
  if (BR.map) return BR.map;
  const [sys, reg] = await Promise.all([sde('systems'), sde('regions')]);
  const byName = new Map();
  for (const id in sys) byName.set(sys[id][0].toLowerCase(), +id);
  return (BR.map = { sys, reg, byName });
}
const brHigh = id => {
  const s = BR.map.sys[id];
  return !!s && s[2] >= 0.45;
};
// jumps from one system to every other (breadth-first over stargates); high-sec only if asked
const bfsCache = new Map();
function bfs(from, hs) {
  const k = from + (hs ? 'h' : '');
  if (bfsCache.has(k)) return bfsCache.get(k);
  const S = BR.map.sys,
    d = new Map([[from, 0]]),
    q = [from];
  for (let i = 0; i < q.length; i++) {
    const a = q[i],
      da = d.get(a);
    for (const b of S[a] ? S[a][3] : []) {
      if (d.has(b) || (hs && !brHigh(b))) continue;
      d.set(b, da + 1);
      q.push(b);
    }
  }
  if (bfsCache.size > 400) bfsCache.clear();
  bfsCache.set(k, d);
  return d;
}
const brJumps = (a, b, hs) => {
  if (a === b) return 0;
  const v = bfs(a, hs).get(b);
  return v == null ? Infinity : v;
};
// The systems on a shortest route (walking back along the breadth-first distances), or null if there is none.
function brPath(a, b, hs) {
  const d = bfs(a, hs);
  if (!d.has(b)) return null;
  const S = BR.map.sys,
    path = [b];
  let cur = b;
  while (cur !== a) {
    const n = (S[cur] ? S[cur][3] : []).find(x => d.get(x) === d.get(cur) - 1);
    if (n == null) return null;
    path.push(n);
    cur = n;
  }
  return path.reverse();
}
// Ship and pod kills per system in the last hour (CCP updates this hourly; NPC kills are left out).
async function sysKills() {
  const r = await esi('/universe/system_kills/', { ttl: 3600e3 });
  return new Map((r.data || []).map(x => [x.system_id, (x.ship_kills || 0) + (x.pod_kills || 0)]));
}
// How dangerous a hauling route looks right now: low-sec on the way, or systems with recent ship and pod kills.
// value (ISK carried) makes kills count for more: gankers pick fat haulers.
const RISK_HOT = 5;
async function routeRisk(aSys, bSys, flag, value) {
  await brMap();
  const hs = flag === 'secure' && brHigh(aSys),
    path = brPath(aSys, bSys, hs);
  if (!path) return null;
  let K = new Map();
  try {
    K = await sysKills();
  } catch (e) {}
  const S = BR.map.sys,
    secs = path.map(id => (S[id] ? S[id][2] : 1)),
    minSec = Math.min(...secs),
    low = path.filter(id => S[id] && S[id][2] < 0.45),
    hits = path.map(id => ({ id, n: S[id] ? S[id][0] : String(id), k: K.get(id) || 0 })).filter(x => x.k > 0),
    kills = hits.reduce((a, x) => a + x.k, 0),
    worst = hits.sort((x, y) => y.k - x.k)[0] || null,
    big = value >= 1e9;
  let lvl, txt;
  if (low.length) {
    lvl = 'low';
    txt = `Low-sec (${Math.max(0, minSec).toFixed(1)})`;
  } else if (worst && (worst.k >= RISK_HOT || (big && worst.k >= 2))) {
    lvl = 'hot';
    txt = `${worst.k} kills in ${worst.n}`;
  } else if (kills) {
    lvl = 'some';
    txt = `${kills} kill${kills > 1 ? 's' : ''} on route`;
  } else {
    lvl = 'quiet';
    txt = 'Quiet';
  }
  const why =
    `${path.length - 1} jumps, lowest security ${Math.max(0, minSec).toFixed(1)}. ` +
    (kills
      ? `Ship and pod kills in the last hour: ${hits
          .slice(0, 5)
          .map(x => `${x.n} ${x.k}`)
          .join(', ')}${hits.length > 5 ? ', …' : ''}.`
      : 'No ship or pod kills on the route in the last hour.') +
    (big && kills ? ` You'd be carrying ${short(value)} ISK — worth a gank.` : '') +
    (low.length ? ` Passes ${low.length} low/null-sec system${low.length > 1 ? 's' : ''}.` : '');
  return { path, kills, worst, minSec, lvl, txt, why };
}
const riskCell = r =>
  r == null
    ? '<span class="mute">—</span>'
    : `<span class="risk ${r.lvl}" title="${esc(r.why)}">${esc(r.txt)}</span>`;
const secTxt = s => {
  const v = Math.max(0, Math.round(s * 10) / 10);
  return `<span style="color:${v >= 0.5 ? 'var(--buy)' : v > 0 ? 'var(--warn)' : 'var(--sell)'}">${v.toFixed(1)}</span>`;
};

// ---------- UI: start, regions ----------
function brStart() {
  const n = $('#brSys').value.trim().toLowerCase();
  return BR.map && BR.map.byName.get(n);
}
function brRegions() {
  const st = brStart(),
    hs = $('#brHs').checked;
  $('#brSysMsg').textContent = st ? '' : 'Unknown system — type its exact name, e.g. Jita.';
  if (!st) {
    $('#brRegs').innerHTML = '';
    return;
  }
  const d = bfs(st, hs && brHigh(st)),
    best = new Map();
  for (const [s, j] of d) {
    const r = BR.map.sys[s][1];
    if (hs && !brHigh(s)) continue;
    if (!best.has(r) || j < best.get(r)) best.set(r, j);
  }
  const list = [...best.entries()]
    .filter(([r]) => BR.map.reg[r])
    .sort((a, b) => a[1] - b[1])
    .slice(0, 40);
  const saved = store.get('brRegs', null);
  if (!BR.regs || BR.regsFor !== st + '|' + hs) {
    BR.regs = new Set(saved && BR.regsFor == null ? saved : list.filter(([, j]) => j <= 8).map(([r]) => r));
    BR.regsFor = st + '|' + hs;
  }
  $('#brRegs').innerHTML = list
    .map(
      ([r, j]) =>
        `<label class="chip t brreg"><input type="checkbox" data-r="${r}" ${BR.regs.has(r) ? 'checked' : ''}> ${esc(BR.map.reg[r])} <span class="mute">${j === 0 ? 'here' : j + 'j'}</span></label>`
    )
    .join('');
  brEstimate();
}
function brEstimate() {
  const n = (BR.types || []).length,
    r = BR.regs ? BR.regs.size : 0;
  $('#brEst').textContent = n
    ? `${int(n)} blueprint${n === 1 ? '' : 's'} × ${r} region${r === 1 ? '' : 's'}: up to ${int(n * r)} order lookups, fewer after checking which regions sell each one${n * r > 4000 ? ' — this will take several minutes' : ''}.`
    : 'Pick blueprints on the Missing T1 BPOs tab first, then press Plan buying route.';
}

// ---------- fetching offers ----------
async function regionTypes(r) {
  const first = await esi(`/markets/${r}/types/`, { ttl: 3600e3 });
  let all = first.data || [];
  for (let p = 2; p <= (first.pages || 1); p++) {
    const x = await esi(`/markets/${r}/types/?page=${p}`, { ttl: 3600e3 });
    if (!x.data || !x.data.length) break;
    all = all.concat(x.data);
  }
  return new Set(all);
}
async function brFetch() {
  if (BR.busy) {
    BR.stop = true;
    return;
  }
  const types = BR.types || [];
  if (!types.length) {
    brEstimate();
    return;
  }
  const regs = [...BR.regs];
  if (!regs.length) {
    $('#brMsg').textContent = 'Tick at least one region.';
    return;
  }
  BR.busy = true;
  BR.stop = false;
  $('#brGo').textContent = 'Stop';
  $('#brProgRow').hidden = false;
  err('');
  const prog = (i, n, m) => {
    $('#brProg i').style.width = (n ? (100 * i) / n : 0) + '%';
    $('#brMsg').textContent = m;
  };
  try {
    prog(0, 1, 'Checking which regions sell each blueprint…');
    const sold = new Map();
    await pool(regs, 3, async r => {
      try {
        sold.set(r, await regionTypes(r));
      } catch (e) {
        sold.set(r, null);
      }
    });
    const jobs = [];
    types.forEach(t =>
      regs.forEach(r => {
        const s = sold.get(r);
        if (!s || s.has(t.id)) jobs.push([t.id, r]);
      })
    );
    const offers = new Map(types.map(t => [t.id, []]));
    let done = 0;
    await pool(jobs, 8, async ([t, r]) => {
      if (BR.stop) return;
      try {
        const x = await esi(`/markets/${r}/orders/?order_type=sell&type_id=${t}`, { ttl: 600e3 });
        for (const o of x.data || [])
          if (!o.is_buy_order && o.location_id < 1e9 && o.volume_remain > 0)
            offers.get(t).push({ loc: o.location_id, sys: o.system_id, p: o.price });
      } catch (e) {}
      if (++done % 20 === 0 || done === jobs.length)
        prog(done, jobs.length, `Reading sell orders: ${int(done)} of ${int(jobs.length)}`);
    });
    // keep the cheapest order per station
    for (const [t, L] of offers) {
      const m = new Map();
      L.forEach(o => {
        const c = m.get(o.loc);
        if (!c || o.p < c.p) m.set(o.loc, o);
      });
      offers.set(t, [...m.values()]);
    }
    BR.offers = offers;
    BR.stopped = BR.stop;
    const locs = new Set();
    offers.forEach(L => L.forEach(o => locs.add(o.loc)));
    await resolveLocs([...locs]);
    brPlanAll();
  } catch (e) {
    err(e.message);
  }
  BR.busy = false;
  $('#brGo').textContent = 'Find sellers and plan';
  $('#brProgRow').hidden = true;
}

// ---------- planning ----------
function brPlan(prem, hs, start) {
  const offers = BR.offers,
    types = BR.types,
    ok = o => !hs || brHigh(o.sys);
  const cheap = new Map(),
    allowed = new Map(),
    none = [];
  for (const t of types) {
    const L = (offers.get(t.id) || []).filter(o => ok(o) && brJumps(start, o.sys, hs && brHigh(start)) < Infinity);
    if (!L.length) {
      none.push(t);
      continue;
    }
    const c = Math.min(...L.map(o => o.p));
    cheap.set(t.id, c);
    allowed.set(
      t.id,
      L.filter(o => o.p <= c * (1 + prem / 100) + 0.01)
    );
  }
  const hsR = hs && brHigh(start);
  // station -> set of types it can supply
  const st = new Map();
  for (const [t, L] of allowed)
    for (const o of L) {
      let s = st.get(o.loc);
      if (!s) {
        s = { loc: o.loc, sys: o.sys, t: new Map() };
        st.set(o.loc, s);
      }
      s.t.set(t, o.p);
    }
  const left = new Set(allowed.keys()),
    chosen = [];
  const near = sys => Math.min(brJumps(start, sys, hsR), ...chosen.map(c => brJumps(c.sys, sys, hsR)));
  while (left.size) {
    let best = null,
      bs = -1;
    for (const s of st.values()) {
      if (chosen.includes(s)) continue;
      let n = 0;
      for (const t of s.t.keys()) if (left.has(t)) n++;
      if (!n) continue;
      const sc = n / (near(s.sys) + 2);
      if (sc > bs) {
        bs = sc;
        best = s;
      }
    }
    if (!best) break;
    chosen.push(best);
    for (const t of best.t.keys()) left.delete(t);
  }
  // drop stops whose blueprints the other stops can supply (fewest items first)
  const cover = set => {
    for (const t of allowed.keys()) {
      if (!set.some(s => s.t.has(t))) return false;
    }
    return true;
  };
  for (const s of [...chosen].sort((a, b) => a.t.size - b.t.size)) {
    const rest = chosen.filter(x => x !== s);
    if (cover(rest)) chosen.splice(chosen.indexOf(s), 1);
  }
  // order: nearest neighbour from the start, then 2-opt
  const order = [];
  let cur = start;
  const pool_ = [...chosen];
  while (pool_.length) {
    let bi = 0;
    pool_.forEach((s, i) => {
      if (brJumps(cur, s.sys, hsR) < brJumps(cur, pool_[bi].sys, hsR)) bi = i;
    });
    cur = pool_[bi].sys;
    order.push(pool_.splice(bi, 1)[0]);
  }
  const D = (a, b) => brJumps(a, b, hsR),
    len = o => o.reduce((a, s, i) => a + D(i ? o[i - 1].sys : start, s.sys), 0);
  for (let imp = true, g = 0; imp && g < 50; g++) {
    imp = false;
    for (let i = 0; i < order.length - 1; i++)
      for (let k = i + 1; k < order.length; k++) {
        const a = i ? order[i - 1].sys : start,
          b = order[i].sys,
          c = order[k].sys,
          d = k + 1 < order.length ? order[k + 1].sys : null;
        const before = D(a, b) + (d ? D(c, d) : 0),
          after = D(a, c) + (d ? D(b, d) : 0);
        if (after < before) {
          order.splice(i, k - i + 1, ...order.slice(i, k + 1).reverse());
          imp = true;
        }
      }
  }
  // buy each blueprint at the cheapest chosen stop that sells it
  const stops = order.map(s => ({ loc: s.loc, sys: s.sys, items: [] }));
  for (const t of types) {
    if (!allowed.has(t.id)) continue;
    let bi = -1,
      bp = Infinity;
    stops.forEach((s, i) => {
      const p = order[i].t.get(t.id);
      if (p != null && p < bp) {
        bp = p;
        bi = i;
      }
    });
    if (bi >= 0) stops[bi].items.push({ ...t, p: bp, c: cheap.get(t.id) });
  }
  const fin = stops.filter(s => s.items.length);
  let prev = start,
    j = 0;
  fin.forEach(s => {
    s.j = D(prev, s.sys);
    j += s.j;
    prev = s.sys;
  });
  const cost = fin.reduce((a, s) => a + s.items.reduce((b, x) => b + x.p, 0), 0),
    min = [...cheap.values()].reduce((a, b) => a + b, 0);
  return { stops: fin, jumps: j, cost, min, none, prem, found: cheap.size };
}
function brPlanAll() {
  if (!BR.offers) return;
  const start = brStart(),
    hs = $('#brHs').checked;
  if (!start) return;
  // a higher premium allows every station a lower one does, so never show a worse route for it
  const ps = [...new Set([0, 5, 10, 20, 35, 50, BR.prem])].sort((a, b) => a - b),
    plans = [];
  const better = (a, b) =>
    a.found !== b.found
      ? a.found > b.found
      : a.jumps !== b.jumps
        ? a.jumps < b.jumps
        : a.stops.length !== b.stops.length
          ? a.stops.length < b.stops.length
          : a.cost <= b.cost;
  for (const p of ps) {
    let r = brPlan(p, hs, start);
    const prev = plans[plans.length - 1];
    if (prev && !better(r, prev)) r = Object.assign({}, prev, { prem: p });
    plans.push(r);
  }
  BR.res = plans.find(r => r.prem === BR.prem);
  BR.trade = plans.filter(r => [0, 5, 10, 20, 35, 50].includes(r.prem));
  renderBR();
}
function renderBR() {
  const r = BR.res;
  if (!r) {
    $('#brOut').hidden = true;
    return;
  }
  $('#brOut').hidden = false;
  const name = l => locNames.get(l) || 'Station ' + l,
    sy = id => BR.map.sys[id] || ['?', 0, 0];
  $('#brStats').innerHTML = [
    [
      'Stops',
      int(r.stops.length),
      `${int(r.found)} of ${int(BR.types.length)} blueprints found${BR.stopped ? ' (stopped early)' : ''}`,
    ],
    ['Jumps', int(r.jumps), `from ${esc(sy(brStart())[0])}${$('#brHs').checked ? ', high-sec only' : ''}`],
    ['Total cost', short(r.cost) + ' ISK', `+${short(r.cost - r.min)} over buying every one at its cheapest seller`],
  ]
    .map(([l, b, s]) => `<div class="stat"><span>${l}</span><b>${b}</b><i class="mute">${s}</i></div>`)
    .join('');
  $('#brTrade').innerHTML = BR.trade
    .map(
      t =>
        `<tr ${t.prem === r.prem ? 'class="sel"' : ''} data-p="${t.prem}" style="cursor:pointer"><td>${t.prem === 0 ? 'Cheapest only' : 'Up to +' + t.prem + '%'}</td><td class="num">${int(t.stops.length)}</td><td class="num">${int(t.jumps)}</td><td class="num">${short(t.cost)} ISK</td><td class="num">${t.cost > r.min ? '+' + short(t.cost - r.min) : '—'}</td></tr>`
    )
    .join('');
  $('#brWpRow').hidden = !r.stops.length;
  $('#brWp').textContent = `Send route to autopilot (${r.stops.length} stop${r.stops.length === 1 ? '' : 's'})`;
  $('#brStops').innerHTML =
    r.stops
      .map((s, i) => {
        const y = sy(s.sys),
          c = s.items.reduce((a, x) => a + x.p, 0);
        return `<details class="brstop" ${r.stops.length <= 6 ? 'open' : ''}><summary><b>${i + 1}.</b> <span>${esc(name(s.loc))}</span> <span class="mute">· ${esc(y[0])} ${secTxt(y[2])} · ${s.j === 0 ? (i ? 'same system' : 'start here') : s.j + ' jump' + (s.j === 1 ? '' : 's')} · ${s.items.length} blueprint${s.items.length === 1 ? '' : 's'} · ${short(c)} ISK</span> <button class="btn sm brcopy" data-i="${i}">Copy multibuy</button><button class="btn sm" data-wp="${s.loc}" data-wp-msg="brWpMsg" title="Set this station as your autopilot destination in EVE">Set destination</button></summary>
      <table><tbody>${s.items
        .sort((a, b) => a.n.localeCompare(b.n))
        .map(
          x =>
            `<tr><td><a class="il nm" href="#${x.prod}"><img src="${BPIMG(x.id)}" alt=""><span>${esc(x.n)}</span></a></td><td class="num">${isk(x.p)}</td><td class="num mute">${x.p > x.c + 0.01 ? '+' + ((x.p / x.c - 1) * 100).toFixed(1) + '% vs cheapest' : 'cheapest'}</td></tr>`
        )
        .join('')}</tbody></table></details>`;
      })
      .join('') || '<p class="empty">No sellers found in these regions.</p>';
  $('#brNone').innerHTML = r.none.length
    ? `<b>Not found${$('#brHs').checked ? ' in high-sec' : ''} in the ticked regions (${r.none.length}):</b> ${r.none
        .slice(0, 60)
        .map(t => esc(t.n.replace(/ Blueprint$/, '')))
        .join(', ')}${r.none.length > 60 ? '…' : ''}. Tick more regions to search further.`
    : '';
}

// ---------- events ----------
function brOpen(fromMiss) {
  if (fromMiss) {
    BR.types = (IND.missView || []).slice();
    BR.offers = null;
    BR.res = null;
  }
  indTab('route');
}
async function renderRoute() {
  try {
    await brMap();
  } catch (e) {
    $('#brEst').textContent = e.message;
    return;
  }
  if (!$('#brSys').value) {
    let s = store.get('brSys', '');
    if (!s) {
      const h = hub();
      s = (h && h.sys && BR.map.sys[h.sys] && BR.map.sys[h.sys][0]) || 'Jita';
    }
    $('#brSys').value = s;
  }
  $('#brLocB').hidden = !hasScope(activeChar(), 'esi-location.read_location.v1');
  $('#brHs').checked = BR.hs;
  $('#brPrem').value = BR.prem;
  $('#brPremV').textContent = '+' + BR.prem + '%';
  $('#brWhat').textContent =
    BR.types && BR.types.length ? `${int(BR.types.length)} blueprints from your Missing T1 BPOs selection.` : '';
  brRegions();
  renderBR();
}
$('#brSys').addEventListener('change', () => {
  store.set('brSys', $('#brSys').value.trim());
  BR.regs = null;
  store.set('brRegs', null);
  brRegions();
  brPlanAll();
});
$('#brHs').addEventListener('change', () => {
  BR.hs = $('#brHs').checked;
  store.set('brHs', BR.hs);
  BR.regs = null;
  brRegions();
  brPlanAll();
});
$('#brPrem').addEventListener('input', () => {
  BR.prem = +$('#brPrem').value;
  store.set('brPrem', BR.prem);
  $('#brPremV').textContent = '+' + BR.prem + '%';
  brPlanAll();
});
$('#brRegs').addEventListener('change', e => {
  const r = +e.target.dataset.r;
  if (!r) return;
  e.target.checked ? BR.regs.add(r) : BR.regs.delete(r);
  store.set('brRegs', [...BR.regs]);
  brEstimate();
});
$('#brGo').onclick = brFetch;
$('#brLocB').onclick = async () => {
  const c = activeChar();
  try {
    const r = await authEsi(c, `/characters/${c.id}/location/`, 30e3);
    await brMap();
    $('#brSys').value = BR.map.sys[r.data.solar_system_id][0];
    $('#brSys').dispatchEvent(new Event('change'));
  } catch (e) {
    err(e.message);
  }
};
$('#brWp').onclick = () => {
  if (!BR.res) return;
  sendWaypoints(
    BR.res.stops.map(s => s.loc),
    $('#brWp'),
    'the buying route',
    $('#brWpMsg')
  );
};
document.addEventListener('click', e => {
  if (e.target.id === 'indPlan') brOpen(true);
  const tr = e.target.closest('#brTrade tr[data-p]');
  if (tr) {
    BR.prem = +tr.dataset.p;
    store.set('brPrem', BR.prem);
    $('#brPrem').value = BR.prem;
    $('#brPremV').textContent = '+' + BR.prem + '%';
    brPlanAll();
  }
  if (e.target.classList.contains('brcopy')) {
    e.preventDefault();
    const s = BR.res.stops[+e.target.dataset.i];
    navigator.clipboard.writeText(s.items.map(x => `${x.n} 1`).join('\n')).then(
      () => {
        e.target.textContent = 'Copied';
        setTimeout(() => (e.target.textContent = 'Copy multibuy'), 1500);
      },
      () => err('Copy failed — your browser blocked clipboard access.')
    );
  }
});
