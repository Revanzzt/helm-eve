// HELM (Heathen EVE Logistics & Markets) — Ore seller: plan a sale across hubs, sell vs refine, hangar loading.
// Split out of the old tools.js; scripts share one scope and load in index.html order.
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
  // without a home system the stops keep the plan's order (nearest-first needs somewhere to start from)
  OR.route = home ? await orderStops(home.id, d, $('#orRoute').value === 'secure') : d;
  $('#orWp').textContent =
    OR.route.length > 1 ? `Send sale route to autopilot (${OR.route.length} stops)` : 'Set destination for this sale';
  $('#orWpTxt').textContent =
    (OR.route.length > 1 ? (home ? 'Stops, nearest first from ' + home.name + ': ' : 'Stops: ') : 'Sell at ') +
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
  if (typeof renderPriceGuide === 'function') renderPriceGuide(out);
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
