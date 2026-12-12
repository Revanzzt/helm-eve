// HELM (Heathen EVE Logistics & Markets) — Ore seller's price guide: a recommended price for listing a sell order,
// and the median traded price over the last day, week, two weeks and month, for each ore in the plan.
// Scripts share one scope and load in index.html order.
const PG = { tok: 0, items: [] };

// EVE accepts order prices with at most 4 significant figures (0.01 ISK steps under 100 ISK): the step at a price
const tickAt = p => Math.max(0.01, Math.pow(10, Math.floor(Math.log10(p)) - 3));
// the highest valid price below p (one step under the cheapest seller)
function tickBelow(p) {
  if (!(p > 0.01)) return null;
  const t = tickAt(p * (1 - 1e-9)), // the step just below p (1,000 → 999.9, not 999)
    v = (Math.ceil(p / t - 1e-9) - 1) * t;
  return +v.toFixed(t < 1 ? 2 : 0);
}
// a price rounded down onto a valid step
const tickFloor = p => {
  const t = tickAt(p);
  return +(Math.floor(p / t + 1e-9) * t).toFixed(t < 1 ? 2 : 0);
};

// median of CCP's daily average traded price over the last n calendar days (days without trades don't count)
function histMedian(hist, n) {
  if (!hist || !hist.length) return null;
  const last = hist[hist.length - 1].date,
    from = new Date(Date.parse(last) - (n - 1) * 864e5).toISOString().slice(0, 10);
  return median(hist.filter(d => d.date >= from && d.volume > 0).map(d => d.average));
}

// What to list at: one step under the cheapest seller, unless that seller is far above recent trades (then the
// weekly median, rounded onto a valid step). If listing nets less than selling now after broker fee and tax,
// say so.
function recommend(sell, buy, m7, h) {
  const f = fees(h),
    now = buy != null ? buy * (1 - f.st) : null;
  let price, why;
  if (sell == null && m7 == null) return null;
  if (sell == null) {
    price = tickFloor(m7);
    why = 'Nobody is selling here: listed at the 7-day median.';
  } else if (m7 != null && sell > m7 * 1.25) {
    price = tickFloor(m7);
    why = `The cheapest seller (${isk(sell)}) is far above recent trades: listed at the 7-day median instead.`;
  } else {
    price = tickBelow(sell);
    why = `One price step under the cheapest seller (${isk(sell)}).`;
    if (m7 != null && sell < m7 * 0.85)
      why += ' That seller is well below the 7-day median — the price may be falling.';
  }
  const net = price * (1 - f.bf - f.st);
  return { price, net, now, gain: now == null ? null : net - now, why, bf: f.bf };
}

async function renderPriceGuide(out) {
  const box = $('#orPG'),
    my = ++PG.tok;
  PG.items = [];
  out.forEach(({ o, forms }) =>
    forms.forEach(fm =>
      PG.items.push({ n: fm.t.name || (fm.f === 'Compressed' ? 'Compressed ' : '') + o.base, id: fm.t.id, qty: o.qty })
    )
  );
  if (!PG.items.length) {
    box.innerHTML = '';
    return;
  }
  const h = HUBS.find(x => x.k === store.get('pgHub', '')) || hub();
  box.innerHTML = `<div class="card pgcard"><div class="dhead"><h2 style="font-size:22px">Price guide</h2><label class="mute" style="margin-left:auto">At<select id="pgHub">${HUBS.filter(
    x => x.s && x.r
  )
    .map(x => `<option value="${x.k}" ${x.k === h.k ? 'selected' : ''}>${esc(x.n)}</option>`)
    .join('')}</select></label></div><div class="sub">Loading prices and history at ${esc(h.n)}…</div></div>`;
  $('#pgHub').onchange = () => {
    store.set('pgHub', $('#pgHub').value);
    renderPriceGuide(out);
  };
  const rows = [];
  await pool(PG.items, 4, async it => {
    try {
      const [o, hist] = await Promise.all([getOrders(h.r, it.id), getHistory(h.r, it.id).catch(() => [])]);
      const b = best(o, h, true),
        m = { d1: histMedian(hist, 1), d7: histMedian(hist, 7), d14: histMedian(hist, 14), d30: histMedian(hist, 30) },
        last = hist.length ? hist[hist.length - 1] : null,
        vol7 = hist.length ? hist.slice(-7).reduce((a, d) => a + d.volume, 0) / Math.min(7, hist.length) : null;
      rows.push({ ...it, sell: b.sell, buy: b.buy, m, last, vol7, rec: recommend(b.sell, b.buy, m.d7, h) });
    } catch (e) {
      rows.push({ ...it, err: e.message });
    }
  });
  if (my !== PG.tok) return;
  rows.sort(
    (a, b) => PG.items.indexOf(PG.items.find(x => x.id === a.id)) - PG.items.indexOf(PG.items.find(x => x.id === b.id))
  );
  const p = v => (v == null ? '<span class="mute">—</span>' : isk(v));
  box.querySelector('.sub').outerHTML =
    `<div class="scroll" style="max-height:none"><table><thead><tr><th>Item</th><th class="num" title="Top buy order at the station">Sell now</th><th class="num" title="Cheapest sell order at the station">Cheapest seller</th><th class="num">Recommended sell price</th><th class="num" title="Per unit after broker fee and sales tax, if it fills">Nets per unit</th><th class="num" title="Listing at the recommended price against selling into the top buy order now, per unit, after fees">vs selling now</th><th class="num" title="CCP's average traded price on the last day with trades">Last day</th><th class="num" title="Median of the daily average traded price">7 days</th><th class="num">14 days</th><th class="num">30 days</th><th class="num" title="Average units traded per day over the last week, region-wide">Traded / day</th></tr></thead><tbody>${rows
      .map(r => {
        if (r.err)
          return `<tr><td>${esc(r.n)}</td><td colspan="10" class="mute">Couldn't load: ${esc(r.err)}</td></tr>`;
        const x = r.rec;
        return `<tr><td><a class="il nm" href="#${r.id}"><img src="${IMG(r.id)}" alt=""><span>${esc(r.n)}</span></a></td><td class="num">${p(r.buy)}</td><td class="num">${p(r.sell)}</td><td class="num">${x ? `<b class="hl" title="${esc(x.why)}">${isk(x.price)}</b>` : '<span class="mute">—</span>'}</td><td class="num">${x ? isk(x.net) : '—'}</td><td class="num">${!x || x.gain == null ? '—' : x.gain > 0 ? `<span class="up" title="If it fills; selling now is instant">+${isk(x.gain)}</span>` : `<span class="dn" title="Listing nets less than selling into the top buy order now">sell now</span>`}</td><td class="num" title="${r.last ? esc(r.last.date) : ''}">${p(r.m.d1)}</td><td class="num">${p(r.m.d7)}</td><td class="num">${p(r.m.d14)}</td><td class="num">${p(r.m.d30)}</td><td class="num mute">${r.vol7 == null ? '—' : int(r.vol7)}</td></tr>`;
      })
      .join('')}</tbody></table></div>
    <div class="note">Recommended sell price is for listing your own sell order at ${esc(h.n)} station: one price step under the cheapest seller there (EVE allows only 4 significant figures, so the step at 1,234,000 is 1,000 ISK and under 100 ISK it's 0.01), or the 7-day median when the cheapest seller is far above recent trades. Hover it for the reason. “Nets per unit” takes off your broker fee (${(fees(h).bf * 100).toFixed(2)}%) and sales tax; “sell now” means the top buy order pays as much once fees are counted. Medians use CCP's daily average traded price in ${h.rn ? esc(h.rn) : 'the hub’s region'} over the last 1, 7, 14 and 30 calendar days with trades.</div>`;
}
