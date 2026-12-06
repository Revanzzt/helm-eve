// ---------- Planetary Industry: chain margins + my colonies ----------
// Customs tax: export = base value × tax; import = base value × tax × 50%. Base values per unit by tier (CCP):
const PI_BASE = [5, 400, 7200, 60000, 1200000];
const PI_SCOPE = 'esi-planets.manage_planets.v1';
OPT_SCOPES.push(PI_SCOPE);
// which planet types have each raw (P0) resource
const P0_ON = {
  'Aqueous Liquids': 'Barren, Gas, Ice, Oceanic, Storm, Temperate',
  Autotrophs: 'Temperate',
  'Base Metals': 'Barren, Gas, Lava, Plasma, Storm',
  'Carbon Compounds': 'Barren, Oceanic, Temperate',
  'Complex Organisms': 'Oceanic, Temperate',
  'Felsic Magma': 'Lava',
  'Heavy Metals': 'Ice, Lava, Plasma',
  'Ionic Solutions': 'Gas, Storm',
  Microorganisms: 'Barren, Ice, Oceanic, Temperate',
  'Noble Gas': 'Gas, Ice, Storm',
  'Noble Metals': 'Barren, Plasma',
  'Non-CS Crystals': 'Lava, Plasma',
  'Planktic Colonies': 'Ice, Oceanic',
  'Reactive Gas': 'Gas',
  'Suspended Plasma': 'Lava, Plasma, Storm',
};
const PIS = Object.assign(
  { hub: '', inMode: 'sell', outMode: 'sell', tax: 10, p0free: false, tier: 0 },
  store.get('pi', {})
);
const PIX = { tab: store.get('piTab', 'margins'), tok: 0 };
const piSave = () => store.set('pi', PIS);

async function piStatic() {
  if (PIX.S) return PIX.S;
  const [sch, t] = await Promise.all([sde('schematics'), sde('types')]);
  const byOut = new Map();
  for (const id in sch) byOut.set(sch[id].out[0], sch[id]);
  const tier = new Map(),
    tierOf = id => {
      if (tier.has(id)) return tier.get(id);
      const s = byOut.get(id);
      const v = s ? 1 + Math.max(...s.in.map(([i]) => tierOf(i))) : 0;
      tier.set(id, v);
      return v;
    };
  const ids = new Set();
  for (const id in sch) {
    ids.add(sch[id].out[0]);
    sch[id].in.forEach(([i]) => ids.add(i));
  }
  ids.forEach(tierOf);
  const name = id => (t[id] && t[id][0]) || nameOf(id);
  const raw = id => {
    const s = byOut.get(id);
    if (!s) return [id];
    return [...new Set(s.in.flatMap(([i]) => raw(i)))];
  };
  return (PIX.S = { sch, byOut, tier, ids: [...ids], name, raw });
}

// ---------- margins ----------
async function piMargins() {
  const my = ++PIX.tok;
  let S;
  try {
    S = await piStatic();
  } catch (e) {
    $('#piMsg').textContent = e.message;
    return;
  }
  const h = HUBS.find(x => x.k === PIS.hub) || hub(),
    f = fees(),
    P = new Map();
  let n = 0;
  $('#piMsg').textContent = `Pricing ${S.ids.length} planetary items at ${h.n}…`;
  await pool(S.ids, 6, async id => {
    P.set(id, await priceAt(h, id));
    if (++n % 15 === 0 && my === PIX.tok)
      $('#piMsg').textContent = `Pricing planetary items at ${h.n}: ${n} of ${S.ids.length}`;
  });
  if (my !== PIX.tok) return;
  const tax = Math.max(0, +PIS.tax || 0) / 100;
  const inP = id => {
    if (PIS.p0free && S.tier.get(id) === 0) return 0;
    const p = P.get(id) || {};
    return PIS.inMode === 'sell' ? p.sell : p.buy;
  };
  const outP = id => {
    const p = P.get(id) || {};
    return PIS.outMode === 'sell'
      ? p.sell != null
        ? p.sell * (1 - f.bf - f.st)
        : null
      : p.buy != null
        ? p.buy * (1 - f.st)
        : null;
  };
  const rows = [];
  for (const sid in S.sch) {
    const s = S.sch[sid],
      [oid, oq] = s.out,
      t = S.tier.get(oid);
    let cost = 0,
      miss = 0,
      imp = 0;
    s.in.forEach(([i, q]) => {
      const v = inP(i);
      if (v == null) miss++;
      else cost += v * q;
      imp += PI_BASE[S.tier.get(i)] * q * tax * 0.5;
    });
    const ov = outP(oid),
      value = ov == null ? null : ov * oq,
      exp = PI_BASE[t] * oq * tax;
    const profit = value == null || miss ? null : value - cost - imp - exp;
    rows.push({
      sid,
      oid,
      oq,
      t,
      c: s.c,
      ins: s.in,
      cost,
      miss,
      value,
      taxes: imp + exp,
      profit,
      ph: profit == null ? null : (profit * 3600) / s.c,
    });
  }
  PIX.rows = rows;
  PIX.P = P;
  PIX.h = h;
  renderPiMargins();
  $('#piMsg').textContent =
    `Prices at ${h.n}${PIS.p0free ? '; raw materials counted as free (you extract them)' : ''}. Profit per hour is for one factory running non-stop.`;
}
function renderPiMargins() {
  const S = PIX.S,
    rows = PIX.rows;
  if (!rows) return;
  document.querySelectorAll('#piTiers button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.t === PIS.tier));
  const v = rows.filter(r => !PIS.tier || r.t === PIS.tier).sort((a, b) => (b.ph ?? -1e18) - (a.ph ?? -1e18));
  const pr = x => (x == null ? '—' : `<span class="${x >= 0 ? 'up' : 'dn'}">${short(x)}</span>`);
  $('#piT').innerHTML = v
    .map(
      r => `<tr><td><a class="il nm" href="#${r.oid}"><img src="${IMG(r.oid)}" alt=""><span>${esc(S.name(r.oid))}</span></a></td><td>P${r.t}</td>
    <td class="mute" style="font-size:13px" title="Raw materials in the full chain: ${esc(S.raw(r.oid).map(S.name).join(', '))}">${r.ins.map(([i, q]) => `${int(q)} ${esc(S.name(i))}`).join(' + ')} → ${int(r.oq)}</td>
    <td class="num">${r.miss ? '<span class="mute">no sellers</span>' : short(r.cost)}</td><td class="num">${short(r.taxes)}</td><td class="num">${r.value == null ? '—' : short(r.value)}</td><td class="num">${pr(r.profit)}</td><td class="num">${r.ph == null ? '—' : `<b>${pr(r.ph)}</b>`}</td></tr>`
    )
    .join('');
  const p0 = S.ids.filter(i => S.tier.get(i) === 0).sort((a, b) => S.name(a).localeCompare(S.name(b)));
  $('#piP0').innerHTML = p0
    .map(i => {
      const p = PIX.P.get(i) || {};
      return `<tr><td><a class="il nm" href="#${i}"><img src="${IMG(i)}" alt=""><span>${esc(S.name(i))}</span></a></td><td class="mute">${esc(P0_ON[S.name(i)] || '')}</td><td class="num">${isk(p.sell ?? null)}</td><td class="num">${isk(p.buy ?? null)}</td></tr>`;
    })
    .join('');
}
function piForm() {
  $('#piHub').innerHTML = HUBS.map(h => `<option value="${h.k}">${esc(h.n)}</option>`).join('');
  $('#piHub').value = PIS.hub || hub().k;
  $('#piIn').value = PIS.inMode;
  $('#piOut').value = PIS.outMode;
  $('#piTax').value = PIS.tax;
  $('#piFree').checked = !!PIS.p0free;
}
$('#piForm').addEventListener('input', e => {
  const k = { piHub: 'hub', piIn: 'inMode', piOut: 'outMode', piTax: 'tax', piFree: 'p0free' }[e.target.id];
  if (!k) return;
  PIS[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  piSave();
  clearTimeout(PIX.t);
  PIX.t = setTimeout(piMargins, e.target.id === 'piTax' ? 400 : 0);
});
document.querySelectorAll('#piTiers button').forEach(
  b =>
    (b.onclick = () => {
      PIS.tier = +b.dataset.t;
      piSave();
      renderPiMargins();
    })
);

// ---------- my colonies ----------
const PCOL = { list: null, busy: false, errs: [], at: 0, seen: new Set(store.get('piSeen', [])) };
async function loadColonies(quiet) {
  const cs = Object.values(chars()).filter(c => !c.bad && hasScope(c, PI_SCOPE));
  if (!cs.length || PCOL.busy) return;
  PCOL.busy = true;
  PCOL.errs = [];
  if (!quiet) renderColonies();
  let S;
  try {
    S = await piStatic();
  } catch (e) {
    PCOL.errs.push(e.message);
  }
  const list = [];
  await pool(cs, 2, async c => {
    try {
      const r = await authEsi(c, `/characters/${c.id}/planets/`, 600e3);
      await pool(r ? r.data : [], 3, async p => {
        try {
          const d = await authEsi(c, `/characters/${c.id}/planets/${p.planet_id}/`, 600e3);
          list.push(Object.assign({ ch: c.name, chId: c.id }, p, { pins: (d && d.data && d.data.pins) || [] }));
        } catch (e) {
          PCOL.errs.push(`${c.name}: ${e.message}`);
        }
      });
    } catch (e) {
      PCOL.errs.push(`${c.name}: ${e.message}`);
    }
  });
  // Planet names ("Jita IV") come from /universe/planets/{id}/ — the general /universe/names/ lookup doesn't cover
  // planets. They never change, so they're cached for a week.
  await pool(
    [...new Set(list.map(p => p.planet_id))].filter(id => !locNames.get(id)),
    4,
    async id => {
      try {
        const r = await esi(`/universe/planets/${id}/`, { ttl: 7 * 864e5 });
        if (r.data && r.data.name) locNames.set(id, r.data.name);
      } catch (e) {}
    }
  );
  try {
    await brMap();
  } catch (e) {}
  const h = hub(),
    f = fees(),
    val = new Map();
  const stored = new Set();
  list.forEach(p => p.pins.forEach(x => (x.contents || []).forEach(ct => stored.add(ct.type_id))));
  await pool([...stored], 6, async id => {
    const b = await priceAt(h, id);
    val.set(id, b.buy != null ? b.buy * (1 - f.st) : 0);
  });
  const tn = S ? S.name : nameOf;
  for (const p of list) {
    const sys = BR.map && BR.map.sys[p.solar_system_id];
    p.name = locNames.get(p.planet_id) || (sys ? `Planet in ${sys[0]}` : 'Planet ' + p.planet_id);
    p.ext = p.pins
      .filter(x => x.extractor_details)
      .map(x => ({
        id: x.pin_id,
        prod: x.extractor_details.product_type_id,
        heads: (x.extractor_details.heads || []).length,
        q: x.extractor_details.qty_per_cycle,
        cyc: x.extractor_details.cycle_time,
        end: x.expiry_time ? Date.parse(x.expiry_time) : null,
      }));
    const fac = new Map();
    p.pins
      .filter(x => x.schematic_id || (x.factory_details && x.factory_details.schematic_id))
      .forEach(x => {
        const sid = x.schematic_id || x.factory_details.schematic_id,
          s = S && S.sch[sid];
        const n = s ? tn(s.out[0]) : 'Schematic ' + sid;
        fac.set(n, (fac.get(n) || 0) + 1);
      });
    p.fac = [...fac.entries()].sort((a, b) => b[1] - a[1]);
    p.store = 0;
    p.items = new Map();
    p.pins.forEach(x =>
      (x.contents || []).forEach(ct => {
        p.store += (val.get(ct.type_id) || 0) * ct.amount;
        p.items.set(ct.type_id, (p.items.get(ct.type_id) || 0) + ct.amount);
      })
    );
    p.endMin = p.ext.length ? Math.min(...p.ext.map(e => e.end || Infinity)) : null;
  }
  if (!PCOL.list)
    list.forEach(p =>
      p.ext.forEach(e => {
        if (e.end && e.end <= Date.now()) PCOL.seen.add(`${p.planet_id}:${e.id}:${e.end}`);
      })
    );
  PCOL.list = list.sort((a, b) => (a.endMin ?? Infinity) - (b.endMin ?? Infinity));
  PCOL.tn = tn;
  PCOL.at = Date.now();
  PCOL.busy = false;
  store.set('piSeen', [...PCOL.seen].slice(-500));
  renderColonies();
  piTick();
}
function piTick() {
  if (!PCOL.list) return;
  const now = Date.now(),
    stop = [];
  PCOL.list.forEach(p =>
    p.ext.forEach(e => {
      const k = `${p.planet_id}:${e.id}:${e.end}`;
      if (e.end && e.end <= now && !PCOL.seen.has(k)) {
        PCOL.seen.add(k);
        stop.push({ p, e });
      }
    })
  );
  if (stop.length) {
    store.set('piSeen', [...PCOL.seen].slice(-500));
    if (store.get('piAlert', true) !== false)
      attention(
        stop.map(({ p, e }) => ({
          title: `Extractor stopped: ${p.name}`,
          body: `${p.ch}'s ${PCOL.tn(e.prod)} extractor has finished its program. Restart it in game.`,
        })),
        `Extractor stopped — ${stop[0].p.name}`
      );
  }
  if (state.view === 'pi' && PIX.tab === 'col') renderColonies();
}
function renderColonies() {
  if (state.view !== 'pi' || PIX.tab !== 'col') return;
  const c = activeChar(),
    any = Object.values(chars()).some(x => hasScope(x, PI_SCOPE));
  $('#pcActs').innerHTML = !c
    ? '<span class="mute">Log in to see your colonies.</span>'
    : `${any ? `<button class="btn pri" id="pcLoad" ${PCOL.busy ? 'disabled' : ''}>${PCOL.busy ? 'Loading…' : 'Refresh colonies'}</button>` : ''}${!hasScope(c, PI_SCOPE) ? `<button class="btn ${any ? '' : 'pri'}" id="pcAllow">Allow planet access${Object.keys(chars()).length > 1 ? ' for ' + esc(c.name) : ''}</button>` : ''}<label class="sub" style="display:flex;flex-direction:row;gap:8px;align-items:center;align-self:center;cursor:pointer"><input type="checkbox" id="pcAlert" ${store.get('piAlert', true) !== false ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--acc)"> Alert me when an extractor stops</label>`;
  $('#pcMsg').innerHTML =
    (c && !any
      ? `Colonies need one more read-only permission. Add <code>${PI_SCOPE}</code> to the app's scopes on developers.eveonline.com first.`
      : PCOL.list
        ? `Updated ${ago(PCOL.at)}. Storage is valued at ${esc(hub().n)} buy orders after tax.`
        : '') +
    (PCOL.errs.length ? ` <span style="color:var(--warn)">${esc(PCOL.errs.slice(0, 3).join(' · '))}</span>` : '');
  const L = PCOL.list;
  if (!L) {
    $('#pcStats').hidden = true;
    $('#pcT').innerHTML =
      `<tr><td colspan="6" class="empty">${PCOL.busy ? 'Loading colonies…' : 'No colonies loaded yet.'}</td></tr>`;
    return;
  }
  const now = Date.now(),
    stopped = L.filter(p => p.ext.some(e => e.end && e.end <= now)),
    soon = L.filter(p => p.ext.some(e => e.end && e.end > now && e.end - now < 12 * 3600e3)),
    store_ = L.reduce((a, p) => a + p.store, 0);
  const nxt = L.flatMap(p => p.ext.filter(e => e.end && e.end > now).map(e => ({ p, e }))).sort(
    (a, b) => a.e.end - b.e.end
  )[0];
  $('#pcStats').hidden = false;
  $('#pcStats').innerHTML = [
    [
      '',
      'Colonies',
      int(L.length),
      `${int(new Set(L.map(p => p.ch)).size)} character${new Set(L.map(p => p.ch)).size === 1 ? '' : 's'}`,
    ],
    [stopped.length ? 'neg' : '', 'Stopped', int(stopped.length), 'extractor programs finished'],
    [
      soon.length ? '' : '',
      'Ending within 12h',
      int(soon.length),
      nxt ? `next: ${esc(nxt.p.name)} in ${dur((nxt.e.end - now) / 1000)}` : '',
    ],
    ['', 'In storage', short(store_) + ' ISK', 'launchpads, storage and factories'],
  ]
    .map(([cl, l, b, s]) => `<div class="stat ${cl}"><span>${l}</span><b>${b}</b><i class="mute">${s}</i></div>`)
    .join('');
  $('#pcT').innerHTML =
    L.map(p => {
      const ex = p.ext.length
        ? p.ext
            .map(e => {
              const left = e.end ? (e.end - now) / 1000 : null;
              return `<div>${esc(PCOL.tn(e.prod))} <span class="mute">· ${e.heads} head${e.heads === 1 ? '' : 's'} · ${int(Math.round((e.q * 3600) / e.cyc))}/h at start</span> · ${left == null ? '<span class="mute">not running</span>' : left <= 0 ? '<b style="color:var(--sell)">Stopped</b>' : left < 12 * 3600 ? `<b style="color:var(--warn)">${dur(left)}</b>` : dur(left)}</div>`;
            })
            .join('')
        : '<span class="mute">No extractors</span>';
      const fa = p.fac.length ? p.fac.map(([n, k]) => `${k}× ${esc(n)}`).join('<br>') : '<span class="mute">—</span>';
      const it = [...p.items.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([i, a]) => `${int(a)} ${esc(PCOL.tn(i))}`)
        .join(', ');
      return `<tr><td><b>${esc(p.name)}</b>${wpBtn([p.solar_system_id], `${(BR.map && BR.map.sys[p.solar_system_id] ? BR.map.sys[p.solar_system_id][0] : 'this planet\'s system')} as your destination (EVE can't target a planet itself)`)}<div class="mute" style="font-size:13px">${esc(p.planet_type[0].toUpperCase() + p.planet_type.slice(1))} · level ${p.upgrade_level} · ${p.num_pins} structures</div></td><td>${esc(p.ch)}</td><td style="font-size:14px">${ex}</td><td style="font-size:14px">${fa}</td><td class="num" title="${esc(it)}">${p.store ? short(p.store) : '—'}</td><td class="num mute">${ago(Date.parse(p.last_update))}</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="empty">No colonies found.</td></tr>';
}
document.addEventListener('click', e => {
  const id = e.target.id;
  if (id === 'pcLoad') loadColonies();
  else if (id === 'pcAllow') login([PI_SCOPE]);
});
document.addEventListener('change', e => {
  if (e.target.id === 'pcAlert') {
    store.set('piAlert', e.target.checked);
    if (e.target.checked && 'Notification' in window && Notification.permission === 'default')
      Notification.requestPermission().catch(() => {});
  }
});
setInterval(piTick, 30e3);
setInterval(() => loadColonies(true), 15 * 60e3);
setTimeout(() => {
  if (location.protocol !== 'file:' && Object.values(chars()).some(c => !c.bad && hasScope(c, PI_SCOPE)))
    loadColonies(true);
}, 5000);

// ---------- tab ----------
function piTab(t) {
  PIX.tab = t;
  store.set('piTab', t);
  document.querySelectorAll('#piModes button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === t));
  $('#piMar').hidden = t !== 'margins';
  $('#piCol').hidden = t !== 'col';
  if (t === 'margins') {
    piForm();
    if (!PIX.rows) piMargins();
    else renderPiMargins();
  } else {
    renderColonies();
    if (!PCOL.list && !PCOL.busy) loadColonies();
  }
}
document.querySelectorAll('#piModes button').forEach(b => (b.onclick = () => piTab(b.dataset.m)));
function openPi() {
  if (location.protocol === 'file:') {
    $('#piMsg').textContent = 'PI data loads from the hosted site only.';
  }
  piTab(PIX.tab);
}
