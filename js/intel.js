// ---------- Intel: kills in the systems around you ----------
// CCP publishes kills per system for the last hour only. The kills.yml workflow records that every hour on the
// kills-data branch and keeps a 24-hour total (tools/kills.py); this tab reads it, and falls back to CCP's last
// hour if the file can't be loaded.
const KILLS_URL = `https://raw.githubusercontent.com/${REPO}/kills-data/kills24.json`;
const IN = { rows: [], sort: 'sp', dir: -1, k24: null, at: 0, src: '' };
const INS = Object.assign({ sys: '', r: 5, low: true }, store.get('intel', {}));
$('#inR').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  .map(n => `<option value="${n}">${n} jump${n > 1 ? 's' : ''}</option>`)
  .join('');

// the 24-hour totals: {sys: {id: [ship, pod, npc, ship last hour, pod last hour]}, hours, to}
async function kills24() {
  if (IN.k24 && Date.now() - IN.at < 600e3) return IN.k24;
  try {
    const r = await fetch(KILLS_URL, { cache: 'no-cache' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (!j || !j.sys || !j.hours) throw new Error('no data yet');
    IN.k24 = j;
    IN.src = '24h';
  } catch (e) {
    // fall back to CCP's own last hour
    const r = await esi('/universe/system_kills/', { ttl: 3600e3 });
    const sys = {};
    (r.data || []).forEach(x => {
      sys[x.system_id] = [x.ship_kills || 0, x.pod_kills || 0, x.npc_kills || 0, x.ship_kills || 0, x.pod_kills || 0];
    });
    IN.k24 = { sys, hours: 1, to: null, fallback: e.message };
    IN.src = '1h';
  }
  IN.at = Date.now();
  return IN.k24;
}
// "2026121014" (UTC hour) → "14:00 EVE time"
const inHour = s => (s ? `${s.slice(8, 10)}:00 EVE time` : '');

async function inShow() {
  const btn = $('#inGo'),
    msg = $('#inMsg');
  btn.disabled = true;
  msg.textContent = 'Loading the star map and kills…';
  try {
    const M = await brMap(),
      name = $('#inSys').value.trim(),
      id = M.byName.get(name.toLowerCase());
    if (!id) {
      msg.textContent = name ? `No system called “${name}”. Check the spelling.` : 'Type a system name.';
      btn.disabled = false;
      return;
    }
    const R = +$('#inR').value || 5,
      low = $('#inLow').checked;
    Object.assign(INS, { sys: M.sys[id][0], r: R, low });
    store.set('intel', INS);
    const K = await kills24(),
      d = bfs(id, !low && brHigh(id));
    IN.center = id;
    IN.rows = [];
    d.forEach((j, sid) => {
      if (j > R) return;
      const s = M.sys[sid],
        k = K.sys[sid] || [0, 0, 0, 0, 0];
      IN.rows.push({
        id: sid,
        n: s[0],
        reg: M.reg[s[1]] || '',
        sec: s[2],
        j,
        s: k[0],
        p: k[1],
        npc: k[2],
        sp: k[0] + k[1],
        h: k[3] + k[4],
      });
    });
    msg.textContent =
      IN.src === '24h'
        ? `Kills over the last ${int(K.hours)} hour${K.hours > 1 ? 's' : ''} HELM has recorded, up to ${inHour(K.to)}${K.hours < 24 ? ` (the 24-hour record is still filling up or GitHub skipped ${24 - K.hours} hour${24 - K.hours > 1 ? 's' : ''})` : ''}. ${int(IN.rows.length)} systems within ${R} jump${R > 1 ? 's' : ''} of ${M.sys[id][0]}.`
        : `HELM's 24-hour record isn't available yet, so these are CCP's kills for the last hour only. ${int(IN.rows.length)} systems within ${R} jump${R > 1 ? 's' : ''} of ${M.sys[id][0]}.`;
    renderIntel();
  } catch (e) {
    msg.textContent = 'Couldn’t load kills: ' + e.message;
  }
  btn.disabled = false;
}
function renderIntel() {
  const rows = IN.rows.slice().sort((a, b) => byKey(IN.sort, IN.dir)(a, b) || a.j - b.j || a.n.localeCompare(b.n));
  const sum = k => IN.rows.reduce((a, r) => a + r[k], 0),
    hot = IN.rows.reduce((a, r) => (r.sp > (a ? a.sp : 0) ? r : a), null),
    lbl = IN.src === '24h' ? '24h' : 'last hour';
  $('#inStats').innerHTML = statRow([
    [int(IN.rows.length), 'systems in range'],
    [int(sum('s')), `ship kills (${lbl})`],
    [int(sum('p')), `pod kills (${lbl})`],
    [hot ? esc(hot.n) : '—', hot ? `busiest: ${int(hot.sp)} ships + pods` : 'no ship or pod kills'],
  ]);
  const sec = v => {
    const x = Math.max(0, Math.round(v * 10) / 10);
    return `<span class="${x >= 0.45 ? 'up' : x > 0 ? 'warnc' : 'dn'}">${x.toFixed(1)}</span>`;
  };
  $('#inT').innerHTML = rows.length
    ? rows
        .map(
          r =>
            `<tr class="${r.id === IN.center ? 'cur' : r.sp >= 10 ? 'inhot' : ''}"><td><b>${esc(r.n)}</b>${r.id === IN.center ? ' <span class="mute">· here</span>' : ''}</td><td class="mute">${esc(r.reg)}</td><td class="num">${sec(r.sec)}</td><td class="num">${int(r.j)}</td><td class="num"><b class="${r.sp >= 10 ? 'dn' : r.sp ? '' : 'mute'}">${int(r.sp)}</b></td><td class="num">${int(r.s)}</td><td class="num">${int(r.p)}</td><td class="num mute">${int(r.npc)}</td><td class="num ${r.h ? 'dn' : 'mute'}">${int(r.h)}</td><td>${wpBtn([r.id], r.n + ' as your destination')}</td></tr>`
        )
        .join('')
    : '<tr><td colspan="10" class="empty">No systems in range.</td></tr>';
}
sortable('#v-intel', IN, renderIntel, ['n', 'reg', 'j']);
// suggestions as you type: names that start with it first, then names that contain it (up to 30)
let inNames = null;
$('#inSys').addEventListener('input', async () => {
  const q = $('#inSys').value.trim().toLowerCase(),
    box = $('#inSysL');
  if (q.length < 2) {
    box.innerHTML = '';
    return;
  }
  if (!inNames) {
    const M = await brMap();
    inNames = Object.values(M.sys)
      .map(x => x[0])
      .sort((a, b) => a.localeCompare(b));
  }
  const lc = n => n.toLowerCase(),
    start = inNames.filter(n => lc(n).startsWith(q)),
    mid = inNames.filter(n => !lc(n).startsWith(q) && lc(n).includes(q));
  box.innerHTML = [...start, ...mid]
    .slice(0, 30)
    .map(n => `<option value="${esc(n)}"></option>`)
    .join('');
});
$('#inGo').onclick = inShow;
$('#inSys').addEventListener('keydown', e => {
  if (e.key === 'Enter') inShow();
});
// the active character's current system (needs the location permission HELM already asks for)
$('#inHere').onclick = async () => {
  const c = activeChar(),
    msg = $('#inMsg');
  try {
    const r = await authEsi(c, `/characters/${c.id}/location/`, 30e3),
      M = await brMap();
    $('#inSys').value = M.sys[r.data.solar_system_id][0];
    inShow();
  } catch (e) {
    msg.textContent = 'Couldn’t read your location: ' + e.message;
  }
};
function openIntel() {
  const c = activeChar();
  $('#inHere').hidden = !(c && hasScope(c, 'esi-location.read_location.v1'));
  if (c && !$('#inHere').hidden) $('#inHere').textContent = `Use ${c.name}'s location`;
  $('#inSys').value = INS.sys || (HUBS.find(h => h.k === 'rens') || hub()).n;
  $('#inR').value = INS.r;
  $('#inLow').checked = !!INS.low;
}
