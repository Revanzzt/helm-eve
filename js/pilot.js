// HELM (Heathen EVE Logistics & Markets) — Pilot: EVE login (SSO with PKCE), My pilot tab, outbid alerts, extra markets (structures and NPC stations) and ore in hangars.
// Files load in the order index.html lists them (core, market, appraisal … app) and share one global scope.

// ---------- EVE login (SSO with PKCE; no server) ----------
const SSO_AUTH = 'https://login.eveonline.com/v2/oauth/authorize/',
  SSO_TOKEN = 'https://login.eveonline.com/v2/oauth/token',
  SSO_REVOKE = 'https://login.eveonline.com/v2/oauth/revoke';
const ss = {
  get(k) {
    try {
      return JSON.parse(sessionStorage.getItem('emt.' + k));
    } catch (e) {
      return null;
    }
  },
  set(k, v) {
    try {
      v == null ? sessionStorage.removeItem('emt.' + k) : sessionStorage.setItem('emt.' + k, JSON.stringify(v));
    } catch (e) {}
  },
};
async function revokeToken(rt) {
  if (!rt) return;
  try {
    await fetch(SSO_REVOKE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token_type_hint: 'refresh_token', token: rt, client_id: clientId() }),
    });
  } catch (e) {}
}
const CLIENT_ID_BUILTIN = '53ba382284204b99af18fd363125c154';
const SCOPES = [
  'esi-skills.read_skills.v1',
  'esi-characters.read_standings.v1',
  'esi-markets.read_character_orders.v1',
  'esi-wallet.read_character_wallet.v1',
  'esi-industry.read_character_mining.v1',
  'esi-location.read_location.v1',
  'esi-universe.read_structures.v1',
];
const REDIRECT = location.origin + location.pathname.replace(/index\.html$/, '');
const clientId = () => CLIENT_ID_BUILTIN;
const b64url = buf =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const chars = () => store.get('chars', {}),
  saveChars = c => store.set('chars', c);
const activeChar = () => {
  const c = chars(),
    id = store.get('activeChar', 0);
  return c[id] || Object.values(c)[0] || null;
};
const hasScope = (c, sc) => !!c && (c.scopes || []).includes(sc);
function jwtPayload(t) {
  let p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  p += '='.repeat((4 - (p.length % 4)) % 4);
  return JSON.parse(decodeURIComponent(escape(atob(p))));
}
const ASSET_SCOPE = 'esi-assets.read_assets.v1',
  STRUCT_SCOPE = 'esi-markets.structure_markets.v1',
  BP_SCOPE = 'esi-characters.read_blueprints.v1',
  WP_SCOPE = 'esi-ui.write_waypoint.v1',
  OPT_SCOPES = [ASSET_SCOPE, STRUCT_SCOPE, BP_SCOPE, WP_SCOPE];
const wantScopes = () => {
  const w = store.get('wantScopes', null);
  return w || (store.get('wantAssets', false) ? [ASSET_SCOPE] : []);
};
async function login(extra = []) {
  if (location.protocol === 'file:') {
    err(`EVE login only works on the hosted site — open ${SITE} to log in.`);
    return;
  }
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const st = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const sc = [...new Set([...SCOPES, ...wantScopes(), ...extra])];
  ss.set('pkce', { verifier, state: st, hash: location.hash, extra });
  store.set('pkce', null);
  location.href =
    SSO_AUTH +
    '?' +
    new URLSearchParams({
      response_type: 'code',
      redirect_uri: REDIRECT,
      client_id: clientId(),
      scope: sc.join(' '),
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: st,
    });
}
async function tokenReq(body) {
  let r;
  try {
    r = await fetch(SSO_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body),
    });
  } catch (e) {
    throw new Error("Couldn't reach EVE's login service.");
  }
  if (!r.ok) {
    let m = '';
    try {
      const j = await r.json();
      m = j.error_description || j.error || '';
    } catch (e) {}
    const e = new Error(`EVE login error ${r.status}${m ? ': ' + m : ''}`);
    e.status = r.status;
    throw e;
  }
  return r.json();
}
function saveToken(tok) {
  const p = jwtPayload(tok.access_token),
    id = +String(p.sub).split(':').pop(),
    c = chars();
  // sanity-check the token's claims (it came straight from CCP over HTTPS; this catches mix-ups, not forgeries)
  const aud = [].concat(p.aud || []);
  if (
    !/login\.eveonline\.com$/.test(String(p.iss || '').replace(/^https?:\/\//, '')) ||
    !aud.includes('EVE Online') ||
    !aud.includes(clientId()) ||
    !/^CHARACTER:EVE:\d+$/.test(String(p.sub)) ||
    (p.exp && p.exp * 1000 < Date.now() - 300e3)
  )
    throw new Error("EVE's login service returned an unexpected token. Please try logging in again.");
  c[id] = Object.assign(c[id] || {}, {
    id,
    name: p.name,
    access: tok.access_token,
    refresh: tok.refresh_token || (c[id] && c[id].refresh),
    exp: Date.now() + (+tok.expires_in || 1199) * 1000,
    scopes: Array.isArray(p.scp)
      ? p.scp
      : String(p.scp || '')
          .split(' ')
          .filter(Boolean),
    bad: false,
  });
  saveChars(c);
  store.set('activeChar', id);
  return c[id];
}
async function handleCallback() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return;
  const saved = ss.get('pkce') || store.get('pkce', null);
  history.replaceState(null, '', REDIRECT + ((saved && saved.hash) || '#pilot'));
  ss.set('pkce', null);
  store.set('pkce', null);
  if (q.has('error')) {
    if (saved && saved.extra && saved.extra.length) {
      store.set(
        'wantScopes',
        wantScopes().filter(x => !saved.extra.includes(x))
      );
      store.set('wantAssets', false);
      err(
        `EVE refused the extra permission (${q.get('error_description') || q.get('error')}). Add ${saved.extra.join(' and ')} to the app on developers.eveonline.com, then try again. Normal login still works.`
      );
    } else err('EVE login was cancelled or failed: ' + (q.get('error_description') || q.get('error')));
    return;
  }
  if (!saved || saved.state !== q.get('state')) {
    err("EVE login failed a security check (the login didn't start from this page). Please try again.");
    return;
  }
  try {
    const c = saveToken(
      await tokenReq({
        grant_type: 'authorization_code',
        code: q.get('code'),
        client_id: clientId(),
        code_verifier: saved.verifier,
      })
    );
    PILOT.msg = `Logged in as ${c.name}.`;
    const got = OPT_SCOPES.filter(x => hasScope(c, x));
    store.set('wantScopes', [...new Set([...wantScopes(), ...got])]);
    if (saved.extra && saved.extra.length && saved.extra.every(x => hasScope(c, x)))
      PILOT.msg += saved.extra.includes(STRUCT_SCOPE)
        ? ' Structure markets allowed.'
        : saved.extra.includes(BP_SCOPE)
          ? ' Blueprint access allowed.'
          : saved.extra.includes(WP_SCOPE)
            ? ' Autopilot access allowed — press the autopilot button again to send the route.'
            : saved.extra.includes('esi-industry.read_character_jobs.v1')
              ? ' Industry job access allowed.'
              : saved.extra.includes('esi-planets.manage_planets.v1')
                ? ' Planet access allowed.'
                : ' Hangar access allowed.';
    if (saved.extra && saved.extra.includes(STRUCT_SCOPE)) setTimeout(openSM, 300);
  } catch (e) {
    err(e.message);
  }
}
// One refresh at a time per character, across tabs too (Web Locks where available): CCP rotates refresh tokens,
// so two refreshes racing with the same token can make the second fail. Only a rejected refresh token
// (HTTP 400/401) marks the login expired; a network error just fails this request.
const REFRESHING = new Map();
async function tokenFor(c) {
  if (!c) throw new Error('Not logged in.');
  const fresh = () => {
    const x = chars()[c.id] || c;
    return x.access && x.exp - 60e3 > Date.now() ? x.access : null;
  };
  const now = fresh();
  if (now) return now;
  if (REFRESHING.has(c.id)) return REFRESHING.get(c.id);
  const run = async () => {
    const again = fresh();
    if (again) return again; // another tab refreshed while we waited
    const cur = chars()[c.id] || c;
    try {
      return saveTokenKeep(
        await tokenReq({ grant_type: 'refresh_token', refresh_token: cur.refresh, client_id: clientId() }),
        c.id
      ).access;
    } catch (e) {
      if (e.status === 400 || e.status === 401) {
        const all = chars();
        if (all[c.id]) {
          all[c.id].bad = true;
          saveChars(all);
        }
        renderPilotCard();
        throw new Error(`${c.name}'s login has expired — please log in again.`);
      }
      throw new Error(`Couldn't refresh ${c.name}'s login (${e.message}). Try again in a moment.`);
    }
  };
  const p = (
    navigator.locks && navigator.locks.request ? navigator.locks.request('emt-refresh-' + c.id, run) : run()
  ).finally(() => REFRESHING.delete(c.id));
  REFRESHING.set(c.id, p);
  return p;
}
function saveTokenKeep(tok, id) {
  const keep = store.get('activeChar', 0),
    c = saveToken(tok);
  store.set('activeChar', keep || id);
  return c;
}
async function authEsi(c, path, ttl = 300e3) {
  const t = await tokenFor(c);
  const r = await esi(path, { token: t, ttl });
  return r.notFound ? null : r;
}
async function authPages(c, path, ttl = 300e3, maxPg = 50) {
  const first = await authEsi(c, path, ttl);
  if (!first) return [];
  let all = first.data;
  for (let pg = 2; pg <= (first.pages || 1) && pg <= maxPg; pg++) {
    const r = await authEsi(c, path + (path.includes('?') ? '&' : '?') + 'page=' + pg, ttl);
    if (!r || !r.data.length) break;
    all = all.concat(r.data);
  }
  return all;
}
const structCache = new Map();
async function structName(id) {
  const c = activeChar();
  if (!hasScope(c, 'esi-universe.read_structures.v1')) return null;
  if (structCache.has(id)) return structCache.get(id);
  let n = null;
  try {
    const r = await authEsi(c, `/universe/structures/${id}/`, 864e5);
    n = (r && r.data && r.data.name) || null;
  } catch (e) {}
  structCache.set(id, n);
  return n;
}
async function typeNames(ids) {
  const need = [...new Set(ids)].filter(i => !(IDX.map && IDX.map.has(i)) && !ITEMS.some(x => x.id === i));
  const out = [];
  await namesFor(need, out);
  const m = new Map(out.map(x => [x.id, x.name]));
  return id => m.get(id) || nameOf(id);
}
// public owner -> faction lookups for broker-fee standings
async function stationOwner(h) {
  try {
    const s = await esi(`/universe/stations/${h.s}/`, { ttl: 864e5 });
    const corp = s.data.owner;
    const c = await esi(`/corporations/${corp}/`, { ttl: 864e5 });
    return { corp, faction: c.data.faction_id || null };
  } catch (e) {
    return null;
  }
}
const PILOT = { msg: '', data: null, busy: false, syncedAt: 0 };
// your faction and corp standings toward each hub's station owner, for broker fees at other hubs (fees(h))
const HSTAND = new Map();
async function applyStandings() {
  const c = activeChar(),
    sd = PILOT.data && PILOT.data.standings;
  if (!c || !sd) return;
  const o = await stationOwner(hub());
  if (!o) return;
  const val = id => {
    const x = sd.find(s => s.from_id === id);
    return x ? Math.round(x.standing * 100) / 100 : 0;
  };
  PILOT.standApi = { fs: o.faction ? val(o.faction) : 0, cs: val(o.corp) };
  if (!FS.man) {
    Object.assign(FS, PILOT.standApi);
    store.set('fees', FS);
  }
  await pool(
    HUBS.filter(h => !h.struct && h.s),
    3,
    async h => {
      const ow = await stationOwner(h);
      if (ow) HSTAND.set(h.k, { fs: ow.faction ? val(ow.faction) : 0, cs: val(ow.corp) });
    }
  );
  showFees();
  onFees();
}
const SK = {
  Accounting: 'acc',
  'Broker Relations': 'br',
  'Advanced Broker Relations': 'abr',
  Reprocessing: 'r',
  'Reprocessing Efficiency': 're',
};
async function syncPilot() {
  const c = activeChar();
  if (!c || PILOT.busy) return;
  PILOT.busy = true;
  if (PILOT.feeApi && PILOT.feeApi.id !== c.id) PILOT.feeApi = PILOT.standApi = null;
  if (PILOT.refApi && PILOT.refApi.id !== c.id) PILOT.refApi = null;
  PILOT.msg = 'Syncing…';
  renderPilotCard();
  err('');
  const d = { orders: null, tx: null, mining: null, wallet: null, standings: null, skillsApplied: false, errors: [] };
  const tryDo = async (label, sc, fn) => {
    if (!hasScope(c, sc)) {
      d.errors.push(`${label}: permission not granted`);
      return;
    }
    try {
      await fn();
    } catch (e) {
      d.errors.push(`${label}: ${e.message}`);
    }
  };
  try {
    await tokenFor(c);
    await Promise.all([
      tryDo('Skills', 'esi-skills.read_skills.v1', async () => {
        const r = await authEsi(c, `/characters/${c.id}/skills/`, 36e5);
        const sk = r.data.skills || [];
        const ids = sk.map(x => x.skill_id),
          nm = new Map();
        const out = [];
        await namesFor(ids, out);
        out.forEach(x => nm.set(x.id, x.name));
        const lv = {};
        sk.forEach(x => (lv[nm.get(x.skill_id)] = x.active_skill_level ?? x.trained_skill_level));
        PILOT.feeApi = {
          id: c.id,
          acc: lv.Accounting || 0,
          br: lv['Broker Relations'] || 0,
          abr: lv['Advanced Broker Relations'] || 0,
        };
        Object.entries(SK).forEach(([n, k]) => {
          const v = lv[n] || 0;
          if (k in FS && !FS.man) FS[k] = v;
        });
        // Refining: the exact level of every ore processing skill (CCP's static data says which ore each one
        // refines); the catch-all op/mop/iop keep the lowest level of each kind for when that list isn't loaded.
        const lowest = re => {
          const v = Object.entries(lv)
            .filter(([n]) => re.test(n))
            .map(([, x]) => x);
          return v.length ? Math.min(...v) : 0;
        };
        // levels by skill name: matched to ore families only once CCP's item data is loaded for something else,
        // so logging in doesn't download it (rsMapNames in refining.js)
        const psN = {};
        Object.entries(lv).forEach(([n, v]) => {
          if (/ (Ore|Ice) Processing$/.test(n)) psN[n] = v;
        });
        PILOT.refApi = {
          id: c.id,
          r: lv.Reprocessing || 0,
          re: lv['Reprocessing Efficiency'] || 0,
          sm: lv['Scrapmetal Processing'] || 0,
          op: lowest(/(?<!Moon) Ore Processing$/),
          mop: lowest(/Moon Ore Processing$/),
          iop: lv['Ice Processing'] || 0,
          psN,
        };
        if (!RS.man) rsApplyApi();
        if (typeof MF !== 'undefined') {
          MF.ind = lv['Industry'] || 0;
          MF.adv = lv['Advanced Industry'] || 0;
          mfSave();
        }
        store.set('fees', FS);
        store.set('refine', RS);
        showFees();
        showRS();
        d.skillsApplied = true;
        d.skills = { acc: FS.acc, br: FS.br, abr: FS.abr, r: RS.r, re: RS.re, op: RS.op };
      }),
      tryDo('Standings', 'esi-characters.read_standings.v1', async () => {
        const r = await authEsi(c, `/characters/${c.id}/standings/`, 36e5);
        d.standings = r.data;
      }),
      tryDo('Wallet', 'esi-wallet.read_character_wallet.v1', async () => {
        const [w, t, jr] = await Promise.all([
          authEsi(c, `/characters/${c.id}/wallet/`, 120e3),
          authEsi(c, `/characters/${c.id}/wallet/transactions/`, 600e3),
          authPages(c, `/characters/${c.id}/wallet/journal/`, 600e3, 5).catch(() => null),
        ]);
        d.wallet = w.data;
        d.tx = t.data;
        d.journal = jr;
      }),
      tryDo('Orders', 'esi-markets.read_character_orders.v1', async () => {
        const r = await authEsi(c, `/characters/${c.id}/orders/`, 300e3);
        d.orders = r ? r.data : [];
      }),
      tryDo('Mining ledger', 'esi-industry.read_character_mining.v1', async () => {
        d.mining = await authPages(c, `/characters/${c.id}/mining/`, 600e3);
      }),
    ]);
    try {
      const pub = await esi(`/characters/${c.id}/`, { ttl: 864e5 });
      const corp = await esi(`/corporations/${pub.data.corporation_id}/`, { ttl: 864e5 });
      d.corp = corp.data.name;
    } catch (e) {}
    PILOT.data = d;
    PILOT.syncedAt = Date.now();
    PILOT.msg = '';
    await applyStandings();
    checkOutbid();
  } catch (e) {
    PILOT.msg = '';
    err(e.message);
  }
  PILOT.busy = false;
  renderPilotCard();
  if (state.view === 'pilot') renderPilotView();
}
function renderPilotCard() {
  feeSrc();
  if (typeof rsSrc === 'function') rsSrc();
  const box = $('#pilotCard'),
    all = Object.values(chars()),
    c = activeChar(),
    d = PILOT.data;
  $('#orLocL').hidden = !hasScope(c, 'esi-location.read_location.v1');
  $('#orHangBox').hidden = !c;
  if (c && !$('#orHang').disabled)
    $('#orHang').textContent = hasScope(c, ASSET_SCOPE) ? 'Load ore from my hangars' : 'Allow hangar access';
  if (!c) {
    box.innerHTML = `<h2>Pilot</h2><div class="sub">Log in with EVE Online for your own orders, trading profit and mining ledger. Skills and standings fill in automatically. Read-only; your login stays in this browser.</div>
      ${location.protocol === 'file:' ? `<div class="sub" style="color:var(--warn)">Login works on the hosted site only: <a class="il" href="${SITE}">${SITE_SHORT}</a></div>` : `<div class="row"><button class="btn pri" id="plLogin">Log in with EVE Online</button></div>`}
      ${PILOT.msg ? `<div class="sub" style="margin-top:8px">${esc(PILOT.msg)}</div>` : ''}`;
    return;
  }
  const bal =
    d && d.wallet != null ? `<span class="up" title="${isk(d.wallet)} ISK">${short(d.wallet)} ISK</span>` : '';
  box.innerHTML = `<h2>Pilot</h2><div class="who"><img src="https://images.evetech.net/characters/${c.id}/portrait?size=128" alt=""><div style="flex:1;min-width:0"><b>${esc(c.name)}</b><span class="mute" style="font-size:13px">${esc((d && d.corp) || '')}</span><div style="font-size:14px">${bal}</div></div></div>
    ${all.length > 1 ? `<div class="row"><select id="plSwitch" aria-label="Switch character">${all.map(x => `<option value="${x.id}" ${x.id === c.id ? 'selected' : ''}>${esc(x.name)}${x.bad ? ' (log in again)' : ''}</option>`).join('')}</select></div>` : ''}
    ${c.bad ? `<div class="sub" style="color:var(--sell);margin-top:8px">This login has expired. Log in again to refresh it.</div>` : ''}
    <div class="row"><button class="btn pri" id="plSync" ${PILOT.busy ? 'disabled' : ''}>${PILOT.busy ? 'Syncing…' : 'Sync'}</button><a class="btn" href="#pilot" style="display:inline-flex;align-items:center;text-decoration:none">My pilot</a><button class="btn" id="plAdd">${c.bad ? 'Log in again' : 'Add character'}</button><button class="btn" id="plOut">Log out</button>${hasScope(c, STRUCT_SCOPE) ? '<button class="btn" id="plSM">Extra markets</button>' : '<button class="btn" id="plStruct">Allow structure markets</button>'}</div>
    <label class="sub" style="display:flex;gap:8px;align-items:center;margin-top:10px;cursor:pointer"><input type="checkbox" id="obOn" ${store.get('obOn', true) !== false ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--acc)"> Alert me when my orders are outbid${Object.keys(chars()).length > 1 ? ' (all characters)' : ''}</label>
    <div class="sub" style="margin-top:8px">${PILOT.msg ? esc(PILOT.msg) + ' ' : ''}${d ? `Synced ${ago(PILOT.syncedAt)}.${d.skillsApplied ? ' Skills and standings applied to Fees and Refining.' : ''}` : 'Press Sync to load your data.'}${d && d.errors.length ? `<br><span style="color:var(--warn)">${esc(d.errors.join(' · '))}</span>` : ''}</div>`;
}
document.addEventListener('click', e => {
  const id = e.target.id;
  if (id === 'plLogin' || id === 'plAdd' || id === 'plLogin2') login();
  else if (id === 'orHang') loadHangars();
  else if (id === 'plStruct' || id === 'smAllow') login([STRUCT_SCOPE]);
  else if (id === 'plSM') openSM();
  else if (id === 'smClose') $('#smPanel').hidden = true;
  else if (id === 'npcFind') {
    const v = $('#npcSys').value.trim();
    if (v) findStations(v);
  } else if (e.target.closest && e.target.closest('[data-npcsys]'))
    findStations(e.target.closest('[data-npcsys]').dataset.npcsys);
  else if (e.target.closest && e.target.closest('[data-npc]')) addNpcHub(+e.target.closest('[data-npc]').dataset.npc);
  else if (id === 'smAddId') {
    const v = $('#smId').value.replace(/\D/g, '');
    if (v) addStructHub(+v);
  } else if (e.target.closest && e.target.closest('[data-sm]')) addStructHub(+e.target.closest('[data-sm]').dataset.sm);
  else if (e.target.closest && e.target.closest('[data-smrm]'))
    removeStructHub(e.target.closest('[data-smrm]').dataset.smrm);
  else if (e.target.closest && e.target.closest('.hloc')) useHangar(e.target.closest('.hloc').dataset.loc);
  else if (id === 'plSync') syncPilot();
  else if (id === 'plOut') {
    const c = activeChar();
    if (!c) return;
    const all = chars();
    revokeToken(all[c.id] && all[c.id].refresh);
    delete all[c.id];
    saveChars(all);
    store.set('activeChar', +Object.keys(all)[0] || 0);
    PILOT.data = null;
    PILOT.msg = `Logged out ${c.name}.`;
    renderPilotCard();
    if (state.view === 'pilot') renderPilotView();
    if (activeChar()) syncPilot();
  } else if (id === 'plToOre') pilotToOre();
});
document.addEventListener('change', e => {
  if (e.target.id === 'obOn') {
    store.set('obOn', e.target.checked);
    if (e.target.checked) {
      unlockAudio();
      checkOutbid();
    }
    return;
  }
  if (e.target.id === 'plSwitch') {
    store.set('activeChar', +e.target.value);
    PILOT.data = null;
    renderPilotCard();
    syncPilot();
  }
});
$('#orLoc').onclick = async () => {
  const c = activeChar();
  try {
    const r = await authEsi(c, `/characters/${c.id}/location/`, 30e3),
      sid = r.data.solar_system_id;
    let n = null;
    try {
      await brMap();
      n = BR.map.sys[sid] && BR.map.sys[sid][0];
    } catch (e) {}
    if (!n) n = (await esi(`/universe/systems/${sid}/`, { ttl: 864e5 })).data.name;
    $('#orSys').value = n;
    store.set('orSys', n);
  } catch (e) {
    err(e.message);
  }
};
// ---------- outbid alerts ----------
// What to change one of your orders to. Sell: one step under the cheapest competitor, or the 7-day median when that
// competitor is far above recent trades. Buy: one step above the highest competitor, warning when that pays more than
// the 7-day median. Keep when yours is already the best; nothing when the order couldn't be checked.
function recOrder(o, status, comp, beat, m7) {
  if (status === 'ok') return { price: o.price, keep: true, why: 'Yours is already the best price here.' };
  if (status !== 'out') return null; // couldn't check this order (structure access, errors)
  if (!o.is_buy_order) {
    if (comp == null)
      return m7 != null ? { price: tickFloor(m7), why: 'No other sellers here: the 7-day median.' } : null;
    if (m7 != null && comp > m7 * 1.25)
      return {
        price: tickFloor(m7),
        why: `The cheapest competitor (${isk(comp)}) is far above recent trades: the 7-day median instead.`,
      };
    const falling = m7 != null && comp < m7 * 0.85;
    return {
      price: beat,
      warn: falling,
      why: `One step under the cheapest competitor (${isk(comp)}).${falling ? ' That is well below the 7-day median — the price may be falling.' : ''}`,
    };
  }
  if (comp == null) return { price: o.price, keep: true, why: 'No other buyers here.' };
  const over = m7 != null && beat > m7;
  return {
    price: beat,
    warn: over,
    why: `One step above the highest competitor (${isk(comp)}).${over ? ` That pays more than the 7-day median (${isk(m7)}) — you may be overpaying.` : ''}`,
  };
}
async function orderStatus(o, ch) {
  let book;
  if (o.location_id >= 1e9 && o.region_id !== GLOBAL_REGION) {
    const c = ch || activeChar();
    if (!hasScope(c, STRUCT_SCOPE)) return { status: 'na', why: 'scope' };
    try {
      book = (await structOrders(o.location_id, c)).filter(x => x.type_id === o.type_id);
    } catch (e) {
      return { status: 'na', why: e.status === 403 ? 'access' : 'err' };
    }
  } else book = await getOrders(o.region_id, o.type_id);
  const others = book.filter(
    x => x.order_id !== o.order_id && x.is_buy_order === !!o.is_buy_order && x.location_id === o.location_id
  );
  const better = others.filter(x => (o.is_buy_order ? x.price > o.price + 1e-6 : x.price < o.price - 1e-6));
  const comp = others.length
    ? o.is_buy_order
      ? Math.max(...others.map(x => x.price))
      : Math.min(...others.map(x => x.price))
    : null;
  if (!better.length) return { status: 'ok', n: 0, comp };
  return {
    status: 'out',
    n: better.length,
    comp,
    beat: o.is_buy_order ? over(Math.max(...better.map(x => x.price))) : under(Math.min(...better.map(x => x.price))),
  };
}
const OB = { items: [] };
async function checkOutbid() {
  if (store.get('obOn', true) === false) return;
  const seen = store.get('obSeen', {}),
    inited = store.get('obInit', {}),
    fresh = [];
  let changed = false;
  for (const c of Object.values(chars())) {
    if (c.bad || !hasScope(c, 'esi-markets.read_character_orders.v1')) continue;
    let ords;
    try {
      const r = await authEsi(c, `/characters/${c.id}/orders/`, 300e3);
      ords = r ? r.data : [];
    } catch (e) {
      continue;
    }
    const live = new Set();
    await pool(ords, 6, async o => {
      const k = c.id + ':' + o.order_id;
      live.add(k);
      let st;
      try {
        st = await orderStatus(o, c);
      } catch (e) {
        return;
      }
      if (st.status === 'out') {
        if (!seen[k]) {
          seen[k] = { t: Date.now() };
          changed = true;
          if (inited[c.id]) fresh.push({ c, o, st });
        }
      } else if (seen[k]) {
        delete seen[k];
        changed = true;
      }
    });
    Object.keys(seen).forEach(k => {
      if (k.startsWith(c.id + ':') && !live.has(k)) {
        delete seen[k];
        changed = true;
      }
    });
    if (!inited[c.id]) {
      inited[c.id] = 1;
      store.set('obInit', inited);
    }
  }
  if (changed) store.set('obSeen', seen);
  if (fresh.length) {
    const tn = await typeNames(fresh.map(f => f.o.type_id));
    fresh.forEach(f => (f.n = tn(f.o.type_id)));
    OB.items = OB.items.concat(fresh).slice(-12);
    renderAlerts();
    notifyOutbid(fresh);
  }
  if (state.view === 'pilot' && PILOT.data) renderPilotView();
}
function notifyOutbid(list) {
  attention(
    list.map(f => ({
      title: `Outbid: ${f.n}`,
      body: `${f.c.name}'s ${f.o.is_buy_order ? 'buy' : 'sell'} order at ${isk(f.o.price)} was beaten. Price to beat: ${isk(f.st.beat)} ISK.`,
    })),
    `Outbid — ${list[0].n}`
  );
}
let pvBusy = null,
  pvAgain = false;
function renderPilotView() {
  if (pvBusy) {
    pvAgain = true;
    return pvBusy;
  }
  pvBusy = renderPilotViewNow()
    .catch(e => err(e.message))
    .finally(() => {
      pvBusy = null;
      if (pvAgain) {
        pvAgain = false;
        renderPilotView();
      }
    });
  return pvBusy;
}
async function renderPilotViewNow() {
  const c = activeChar(),
    d = PILOT.data;
  ['plOrdC', 'plTxC', 'plMineC', 'plPotC'].forEach(i => ($('#' + i).hidden = !d));
  $('#plStats').hidden = !d;
  if (!c) {
    $('#plTitle').textContent = 'My pilot';
    $('#plActs').innerHTML =
      location.protocol === 'file:'
        ? '<span class="mute">Open the hosted site to log in.</span>'
        : '<button class="btn pri" id="plLogin2">Log in with EVE Online</button>';
    return;
  }
  $('#plTitle').textContent = c.name;
  $('#plActs').innerHTML = d
    ? ''
    : PILOT.busy
      ? '<span class="mute">Syncing…</span>'
      : '<button class="btn pri" id="plSync">Sync now</button>';
  if (!d) return;
  const f = fees(),
    st = f.st,
    tn = await typeNames([
      ...(d.orders || []).map(o => o.type_id),
      ...(d.tx || []).map(t => t.type_id),
      ...(d.mining || []).map(m => m.type_id),
    ]);
  // orders
  const ords = d.orders || [];
  let outbid = 0,
    sellVal = 0,
    escrow = 0;
  const rows = [];
  await pool(ords, 6, async o => {
    let comp = null,
      status = 'na',
      beat = null,
      m = {};
    // price history in the order's region, for the medians and the recommendation
    try {
      const hist = await getHistory(o.region_id, o.type_id);
      m = { d1: histMedian(hist, 1), d7: histMedian(hist, 7), d14: histMedian(hist, 14), d30: histMedian(hist, 30) };
    } catch (e) {}
    try {
      const st = await orderStatus(o, c);
      status = st.status;
      comp = st.comp ?? null;
      beat = st.beat ?? null;
      o._n = st.n || 0;
      o._why = st.why;
      if (status === 'out') outbid++;
    } catch (e) {}
    if (o.is_buy_order) escrow += o.escrow || 0;
    else sellVal += o.price * o.volume_remain;
    rows.push({ o, comp, status, beat, m, rec: recOrder(o, status, comp, beat, m.d7) });
  });
  rows.sort(
    (a, b) =>
      (a.status === 'out' ? 0 : 1) - (b.status === 'out' ? 0 : 1) || tn(a.o.type_id).localeCompare(tn(b.o.type_id))
  );
  const now = Date.now(),
    exp = o => {
      const dd = (Date.parse(o.issued) + o.duration * 864e5 - now) / 864e5;
      return dd < 1 ? Math.max(0, Math.round(dd * 24)) + 'h' : Math.floor(dd) + 'd';
    };
  $('#plOrd').innerHTML = rows.length
    ? rows
        .map(
          ({ o, comp, status, m, rec }) =>
            `<tr><td><a class="il nm" href="#${o.type_id}"><img src="${IMG(o.type_id)}" alt=""><span>${esc(tn(o.type_id))}</span></a></td><td>${o.is_buy_order ? '<span class="up">Buy</span>' : '<span class="dn">Sell</span>'}</td><td class="num">${isk(o.price)}</td><td class="num mute">${isk(comp)}</td><td class="${status === 'ok' ? 'st-ok' : status === 'out' ? 'st-bad' : 'st-na'}">${status === 'ok' ? 'Best price' : status === 'out' ? `Outbid by ${o._n}` : o._why === 'scope' ? 'Allow structure markets' : o._why === 'access' ? 'No market access' : 'Not checked'}</td><td class="num">${!rec ? '—' : rec.keep ? `<span class="mute" title="${esc(rec.why)}">keep ${isk(rec.price)}</span>` : `<b class="${rec.warn ? 'warnc' : 'hl'}" title="${esc(rec.why)}">${isk(rec.price)}</b>`}</td>${['d1', 'd7', 'd14', 'd30'].map(k => `<td class="num mute">${m[k] == null ? '—' : isk(m[k])}</td>`).join('')}<td class="num">${int(o.volume_remain)} / ${int(o.volume_total)}</td><td class="loc"><span data-loc="${o.location_id}"></span>${wpBtn([o.location_id], "this order's station as your destination")}</td><td class="num mute">${exp(o)}</td></tr>`
        )
        .join('')
    : `<tr><td colspan="13" class="empty">${d.orders ? 'No active market orders.' : 'Orders not available.'}</td></tr>`;
  $('#plOrdSum').textContent = d.orders ? `${ords.length} active · ${outbid} outbid` : '';
  resolveLocs(ords.map(o => o.location_id));
  // trading profit
  const by = new Map();
  (d.tx || []).forEach(t => {
    const k = t.type_id,
      x = by.get(k) || { id: k, bq: 0, bv: 0, sq: 0, sv: 0 };
    if (t.is_buy) {
      x.bq += t.quantity;
      x.bv += t.quantity * t.unit_price;
    } else {
      x.sq += t.quantity;
      x.sv += t.quantity * t.unit_price;
    }
    by.set(k, x);
  });
  const txr = [...by.values()]
    .map(x => {
      const ab = x.bq ? x.bv / x.bq : null,
        as = x.sq ? x.sv / x.sq : null,
        pr = ab != null && x.sq ? x.sv * (1 - st) - x.sq * ab : null;
      return Object.assign(x, { ab, as, pr, mg: pr != null && ab ? pr / (x.sq * ab) : null });
    })
    .sort((a, b) => (b.pr ?? -Infinity) - (a.pr ?? -Infinity));
  const totP = txr.reduce((a, x) => a + (x.pr || 0), 0),
    dates = (d.tx || []).map(t => t.date).sort();
  POT.series = profitSeries(d.tx || [], st, d.journal);
  const feesPaid = POT.series.fees;
  drawPot();
  $('#plTx').innerHTML = txr.length
    ? txr
        .map(
          x =>
            `<tr><td><a class="il nm" href="#${x.id}"><img src="${IMG(x.id)}" alt=""><span>${esc(tn(x.id))}</span></a></td><td class="num">${x.bq ? int(x.bq) : '—'}</td><td class="num">${isk(x.ab)}</td><td class="num">${x.sq ? int(x.sq) : '—'}</td><td class="num">${isk(x.as)}</td><td class="num ${x.pr == null ? '' : x.pr >= 0 ? 'up' : 'dn'}"><b>${x.pr == null ? '—' : (x.pr > 0 ? '+' : '') + short(x.pr)}</b></td><td class="num">${pct(x.mg)}</td></tr>`
        )
        .join('')
    : `<tr><td colspan="7" class="empty">${d.tx ? 'No recent transactions.' : 'Wallet not available.'}</td></tr>`;
  $('#plTxSum').textContent = dates.length
    ? `${String(dates[0]).slice(0, 10)} to ${String(dates[dates.length - 1]).slice(0, 10)}`
    : '';
  // mining
  const mm = new Map();
  (d.mining || []).forEach(m => {
    const x = mm.get(m.type_id) || { id: m.type_id, q: 0, sys: new Map() };
    x.q += m.quantity;
    x.sys.set(m.solar_system_id, (x.sys.get(m.solar_system_id) || 0) + m.quantity);
    mm.set(m.type_id, x);
  });
  const mr = [...mm.values()].sort((a, b) => b.q - a.q),
    h = hub();
  let mval = 0;
  await pool(mr, 6, async x => {
    try {
      x.b = best(await getOrders(h.r, x.id), h, true).buy;
    } catch (e) {
      x.b = null;
    }
    x.v = x.b != null ? x.b * x.q * (1 - st) : null;
    mval += x.v || 0;
    const top = [...x.sys.entries()].sort((a, b) => b[1] - a[1])[0];
    x.sysId = top && top[0];
  });
  const sysIds = [...new Set(mr.map(x => x.sysId).filter(Boolean))],
    sysN = new Map();
  try {
    await brMap();
  } catch (e) {}
  await Promise.all(
    sysIds.map(async i => {
      const s = BR.map && BR.map.sys[i];
      if (s) {
        sysN.set(i, s[0]);
        return;
      }
      try {
        sysN.set(i, (await esi(`/universe/systems/${i}/`, { ttl: 864e5 })).data.name);
      } catch (e) {}
    })
  );
  PILOT.mine = { rows: mr, tn, sysN };
  $('#plMine').innerHTML = mr.length
    ? mr
        .map(
          x =>
            `<tr><td><a class="il nm" href="#${x.id}"><img src="${IMG(x.id)}" alt=""><span>${esc(tn(x.id))}</span></a></td><td class="num">${int(x.q)}</td><td class="num">${isk(x.b)}</td><td class="num up">${x.v == null ? '—' : short(x.v)}</td><td class="mute">${esc(sysN.get(x.sysId) || '')}</td></tr>`
        )
        .join('')
    : `<tr><td colspan="5" class="empty">${d.mining ? 'Nothing mined in the last 30 days.' : 'Mining ledger not available.'}</td></tr>`;
  $('#plToOre').disabled = !mr.length;
  $('#plMineSum').textContent = mr.length ? `${mr.length} ore types` : '';
  $('#plStats').innerHTML = [
    ['', 'Wallet', d.wallet != null ? short(d.wallet) + ' ISK' : '—', 'balance now'],
    [
      outbid ? 'neg' : 'pos',
      'Outbid orders',
      d.orders ? `${outbid} of ${ords.length}` : '—',
      d.orders ? `${short(sellVal)} ISK listed for sale` : 'no access',
    ],
    [
      totP >= 0 ? 'pos' : 'neg',
      'Trading profit',
      d.tx
        ? (() => {
            const v = d.journal && POT.series.length ? POT.series[POT.series.length - 1].run : totP;
            return (v > 0 ? '+' : '') + short(v) + ' ISK';
          })()
        : '—',
      d.journal
        ? `recent transactions, after ${short(-feesPaid)} ISK broker fees and sales tax`
        : 'recent transactions, after estimated sales tax',
    ],
    ['pos', 'Mined, 30 days', d.mining ? short(mval) + ' ISK' : '—', `raw value at ${esc(h.n)}`],
  ]
    .map(([cl, l, v, s2]) => `<div class="stat ${cl}"><span>${l}</span><b>${v}</b><i class="mute">${s2}</i></div>`)
    .join('');
}
// ---------- structure markets as hubs ----------
async function openSM() {
  const p = $('#smPanel'),
    c = activeChar();
  p.hidden = false;
  $('#smMsg').textContent = '';
  renderSMList();
  p.scrollIntoView({ block: 'nearest' });
  if (!c) {
    $('#smNeed').innerHTML = '<div class="sub">Log in with EVE Online (Pilot panel) to add player structures.</div>';
    $('#smCands').innerHTML = '';
    return;
  }
  if (!hasScope(c, STRUCT_SCOPE)) {
    $('#smNeed').innerHTML =
      `<div class="row"><button class="btn pri" id="smAllow">Allow structure markets</button><span class="mute" style="font-size:13px">Needs <code>${STRUCT_SCOPE}</code> on the app at developers.eveonline.com.</span></div>`;
    $('#smCands').innerHTML = '';
    return;
  }
  $('#smNeed').innerHTML = '<div class="sub">Structures from your orders and assets:</div>';
  $('#smCands').innerHTML = '<span class="mute">Looking…</span>';
  const ids = new Set();
  ((PILOT.data && PILOT.data.orders) || []).forEach(o => {
    if (o.location_id >= 1e9) ids.add(o.location_id);
  });
  if (hasScope(c, ASSET_SCOPE)) {
    try {
      const a = await authPages(c, `/characters/${c.id}/assets/`, 600e3);
      const items = new Set(a.map(x => x.item_id));
      a.forEach(x => {
        if (x.location_id >= 1e9 && !items.has(x.location_id) && x.location_type !== 'solar_system')
          ids.add(x.location_id);
      });
    } catch (e) {}
  }
  const list = [...ids].filter(id => !HUBS.some(h => h.s === id));
  const named = await Promise.all(list.map(async id => ({ id, n: await structName(id) })));
  $('#smCands').innerHTML = named.length
    ? named
        .map(
          x =>
            `<button class="hloc" data-sm="${x.id}"><b title="${esc(x.n || 'Structure ' + x.id)}">${esc(x.n || 'Structure ' + x.id)}</b><span>Add as a market</span></button>`
        )
        .join('')
    : '<span class="mute" style="font-size:13px">None found — add one by ID below. In game, the ID is the number at the end of a structure\'s link when you drag it into chat.</span>';
}
async function addStructHub(id) {
  const c = activeChar(),
    msg = $('#smMsg');
  if (!c || !id) return;
  msg.textContent = 'Checking access…';
  try {
    const r = await authEsi(c, `/universe/structures/${id}/`, 864e5);
    if (!r || !r.data) throw new Error('Structure not found, or not visible to ' + c.name + '.');
    const sy = await esi(`/universe/systems/${r.data.solar_system_id}/`, { ttl: 864e5 });
    const co = await esi(`/universe/constellations/${sy.data.constellation_id}/`, { ttl: 864e5 });
    await authEsi(c, `/markets/structures/${id}/`, 300e3);
    const name = r.data.name,
      h = {
        k: 's' + id,
        n: name.length > 34 ? name.slice(0, 33) + '…' : name,
        full: name,
        rn: sy.data.name,
        r: 'S' + id,
        hr: co.data.region_id,
        s: id,
        sys: r.data.solar_system_id,
        struct: true,
      };
    const list = store.get('customHubs', []).filter(x => x.k !== h.k);
    list.push(h);
    store.set('customHubs', list);
    if (!HUBS.some(x => x.k === h.k)) HUBS.push(h);
    renderHubSelect();
    renderSMList();
    msg.textContent = `Added ${name}. Pick it in the hub menu at the top.`;
    $('#smId').value = '';
    document.querySelectorAll(`[data-sm="${id}"]`).forEach(b => b.remove());
  } catch (e) {
    msg.textContent =
      e.status === 403 ? `${c.name} doesn't have market access there (or the structure has no market).` : e.message;
  }
}
const NPC_PRESETS = ['Tash-Murkon Prime', 'Oursulaert', 'Perimeter', 'Botane', 'Agil', 'Stacmon'];
const NPCC = new Map();
$('#npcPre').innerHTML = NPC_PRESETS.map(n => `<button class="btn sm" data-npcsys="${esc(n)}">${esc(n)}</button>`).join(
  ''
);
async function findStations(sysName) {
  const msg = $('#npcMsg'),
    out = $('#npcList');
  msg.textContent = `Looking up ${sysName}…`;
  out.innerHTML = '';
  try {
    const r = await esi('/universe/ids/', { method: 'POST', body: [sysName], ttl: 864e5 });
    const sy = r.data && r.data.systems && r.data.systems[0];
    if (!sy) {
      msg.textContent = `No system called “${sysName}”. Check the spelling.`;
      return;
    }
    const si = await esi(`/universe/systems/${sy.id}/`, { ttl: 864e5 }),
      st = si.data.stations || [];
    if (!st.length) {
      msg.textContent = `${sy.name} has no NPC stations.`;
      return;
    }
    const co = await esi(`/universe/constellations/${si.data.constellation_id}/`, { ttl: 864e5 }),
      region = co.data.region_id;
    const names = [];
    await namesFor(st, names);
    const nm = new Map(names.map(x => [x.id, x.name]));
    const cnt = new Map();
    try {
      (await getOrders(region, 34)).forEach(o => cnt.set(o.location_id, (cnt.get(o.location_id) || 0) + 1));
    } catch (e) {}
    const list = st
      .map(id => ({ id, name: nm.get(id) || 'Station ' + id, n: cnt.get(id) || 0 }))
      .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
    list.forEach(x => NPCC.set(x.id, { name: x.name, sys: sy.id, sysName: sy.name, region }));
    out.innerHTML = list
      .map(
        x =>
          `<button class="hloc" data-npc="${x.id}" ${HUBS.some(h => h.s === x.id) ? 'aria-pressed="true"' : ''}><b title="${esc(x.name)}">${esc(x.name)}</b><span>${x.n ? `${int(x.n)} Tritanium orders — ${x.n >= 20 ? 'busy market' : 'some trade'}` : 'little or no trade'}${HUBS.some(h => h.s === x.id) ? ' · added' : ''}</span></button>`
      )
      .join('');
    msg.textContent = `${st.length} station${st.length === 1 ? '' : 's'} in ${sy.name}, busiest market first. Click one to add it.`;
  } catch (e) {
    msg.textContent = e.message;
  }
}
function addNpcHub(id) {
  const x = NPCC.get(id);
  if (!x) return;
  if (HUBS.some(h => h.s === id)) {
    $('#npcMsg').textContent = 'Already added.';
    return;
  }
  const h = {
    k: 'n' + id,
    n: x.name.length > 34 ? x.name.slice(0, 33) + '…' : x.name,
    full: x.name,
    rn: x.sysName,
    r: x.region,
    s: id,
    sys: x.sys,
    npc: true,
  };
  const list = store.get('customHubs', []).filter(y => y.k !== h.k);
  list.push(h);
  store.set('customHubs', list);
  HUBS.push(h);
  renderHubSelect();
  renderSMList();
  $('#npcMsg').textContent = `Added ${x.name}. Pick it in the hub menu at the top.`;
  document.querySelectorAll(`[data-npc="${id}"]`).forEach(b => {
    b.setAttribute('aria-pressed', 'true');
  });
}
function removeStructHub(k) {
  store.set(
    'customHubs',
    store.get('customHubs', []).filter(x => x.k !== k)
  );
  const i = HUBS.findIndex(h => h.k === k);
  if (i >= 0) HUBS.splice(i, 1);
  if (state.hub === k) {
    state.hub = 'jita';
    store.set('hub', 'jita');
  }
  renderHubSelect();
  renderSMList();
  if (state.type) loadMarket();
}
function renderSMList() {
  const l = HUBS.filter(h => h.struct || h.npc);
  $('#smList').innerHTML = l.length
    ? `<div class="sub" style="margin-top:10px">Your extra markets:</div>` +
      l
        .map(
          h =>
            `<div class="al"><div><b>${esc(h.full || h.n)}</b><br><span class="mute">${esc(h.rn)}</span></div><button class="x" data-smrm="${esc(h.k)}" aria-label="Remove ${esc(h.n)}">×</button></div>`
        )
        .join('')
    : '';
}

// ---------- ore in hangars ----------
const HANG = { locs: null };
async function loadHangars() {
  await sdeReady();
  const c = activeChar(),
    btn = $('#orHang'),
    msg = $('#orHangMsg');
  if (!c) return;
  if (!hasScope(c, ASSET_SCOPE)) {
    if (location.protocol === 'file:') {
      err('Open the hosted site to allow hangar access.');
      return;
    }
    login([ASSET_SCOPE]);
    return;
  }
  btn.disabled = true;
  msg.textContent = 'Reading your assets…';
  err('');
  $('#orHangList').innerHTML = '';
  try {
    const assets = await authPages(c, `/characters/${c.id}/assets/`, 600e3);
    msg.textContent = `Checking ${int(assets.length)} items for ore…`;
    const tn = await typeNames(assets.map(a => a.type_id));
    const byId = new Map(assets.map(a => [a.item_id, a]));
    const top = a => {
      let x = a,
        guard = 0;
      while (x.location_type === 'item' && byId.has(x.location_id) && guard++ < 10) x = byId.get(x.location_id);
      return { loc: x.location_id, kind: x.location_type };
    };
    const locs = new Map(),
      nid = new Map();
    for (const a of assets) {
      const n = tn(a.type_id);
      if (!oreInfo(n)) continue;
      nid.set(n, a.type_id);
      const t = top(a);
      const key = t.kind === 'solar_system' ? 'space:' + t.loc : String(t.loc);
      const L = locs.get(key) || { key, loc: t.loc, kind: t.kind, items: new Map(), units: 0 };
      L.items.set(n, (L.items.get(n) || 0) + a.quantity);
      L.units += a.quantity;
      locs.set(key, L);
    }
    if (!locs.size) {
      msg.textContent = 'No asteroid ore found in your hangars, containers or ships.';
      btn.disabled = false;
      return;
    }
    const arr = [...locs.values()];
    await pool(arr, 4, async L => {
      try {
        if (L.kind === 'solar_system') {
          const sy = await esi(`/universe/systems/${L.loc}/`, { ttl: 864e5 });
          L.name = 'In space · ' + sy.data.name;
          L.sys = sy.data.name;
        } else if (L.loc >= 1e9) {
          const r = await authEsi(c, `/universe/structures/${L.loc}/`, 864e5);
          L.name = (r && r.data && r.data.name) || 'Player structure';
          if (r && r.data && r.data.solar_system_id) {
            const sy = await esi(`/universe/systems/${r.data.solar_system_id}/`, { ttl: 864e5 });
            L.sys = sy.data.name;
          }
        } else {
          const st = await esi(`/universe/stations/${L.loc}/`, { ttl: 864e5 });
          L.name = st.data.name;
          const sy = await esi(`/universe/systems/${st.data.system_id}/`, { ttl: 864e5 });
          L.sys = sy.data.name;
        }
      } catch (e) {
        L.name = L.name || (L.loc >= 1e9 ? 'Player structure' : 'Location ' + L.loc);
      }
      let m3 = 0;
      for (const [n, q] of L.items) {
        try {
          m3 += q * (await volOf(nid.get(n)));
        } catch (e) {}
      }
      L.m3 = m3;
    });
    arr.sort((a, b) => b.units - a.units);
    HANG.locs = arr;
    const tot = arr.reduce((a, L) => a + L.units, 0),
      types = new Set(arr.flatMap(L => [...L.items.keys()]));
    $('#orHangList').innerHTML =
      arr
        .map(
          L =>
            `<div class="hlocw"><button class="hloc" data-loc="${esc(L.key)}"><b title="${esc(L.name)}">${esc(L.name)}</b><span>${int(L.units)} units · ${L.items.size} ore type${L.items.size === 1 ? '' : 's'}${L.m3 ? ` · ${int(L.m3)} m³` : ''}</span></button>${wpBtn([L.loc], `${L.name} as your destination`)}</div>`
        )
        .join('') +
      (arr.length > 1
        ? `<button class="hloc all" data-loc="*"><b>All locations together</b><span>${int(tot)} units · ${types.size} ore types</span></button>`
        : '');
    msg.textContent = `Found ore in ${arr.length} location${arr.length === 1 ? '' : 's'}. Pick one to price it.`;
  } catch (e) {
    err(e.message);
    msg.textContent = '';
  }
  btn.disabled = false;
}
function useHangar(key) {
  const arr = HANG.locs;
  if (!arr) return;
  const sel = key === '*' ? arr : arr.filter(L => L.key === key);
  if (!sel.length) return;
  const tot = new Map();
  sel.forEach(L => L.items.forEach((q, n) => tot.set(n, (tot.get(n) || 0) + q)));
  $('#orIn').value = [...tot.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([n, q]) => `${n}\t${q}`)
    .join('\n');
  store.set('orIn', $('#orIn').value);
  const sys = key === '*' ? sel[0].sys : sel[0].sys;
  if (sys) {
    $('#orSys').value = sys;
    store.set('orSys', sys);
  }
  document.querySelectorAll('.hloc').forEach(b => b.setAttribute('aria-pressed', b.dataset.loc === key));
  $('#orGo').click();
}

function pilotToOre() {
  const m = PILOT.mine;
  if (!m || !m.rows.length) return;
  $('#orIn').value = m.rows.map(x => `${m.tn(x.id)}\t${x.q}`).join('\n');
  store.set('orIn', $('#orIn').value);
  const tally = new Map();
  m.rows.forEach(x => x.sys.forEach((q, sid) => tally.set(sid, (tally.get(sid) || 0) + q)));
  const top = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top && m.sysN.get(top[0])) {
    $('#orSys').value = m.sysN.get(top[0]);
    store.set('orSys', $('#orSys').value);
  }
  orMode('sell');
  location.hash = 'ore';
  setTimeout(() => $('#orGo').click(), 50);
}

// ---------- autopilot: send waypoints to the EVE client (esi-ui.write_waypoint.v1) ----------
// The first destination replaces the current route; the rest are added in order. Destinations can be
// systems, stations or structures. The game must be running and logged in as that character.
let wpBusy = false,
  wpAsked = false; // the second press after the permission message starts EVE's login
async function sendWaypoints(ids, btn, what, msgEl) {
  const c = activeChar(),
    label = btn ? btn.textContent : '';
  const say = (t, ms) => {
    if (!btn) return;
    btn.textContent = t;
    if (ms) setTimeout(() => (btn.textContent = label), ms);
  };
  ids = ids.filter(Boolean);
  if (!ids.length || wpBusy) return;
  if (!c) {
    err('Log in with EVE Online (Pilot panel) to send routes to your autopilot.');
    return;
  }
  if (!hasScope(c, WP_SCOPE)) {
    if (wpAsked) return login([WP_SCOPE]);
    wpAsked = true;
    const small = btn && btn.classList.contains('wpb');
    if (!small) say('Allow autopilot access');
    err(
      `Sending ${what || 'routes'} to EVE needs one more permission: setting autopilot waypoints for ${c.name}. ` +
        `Press ${small ? 'the ➜ button' : '"Allow autopilot access"'} again to grant it. If EVE refuses, add ${WP_SCOPE} to the app's scopes on developers.eveonline.com first.`
    );
    return;
  }
  wpBusy = true;
  err('');
  try {
    for (let i = 0; i < ids.length; i++) {
      if (ids.length > 1) say(`Sending ${i + 1} of ${ids.length}…`);
      const t = await tokenFor(c);
      await esi(
        `/ui/autopilot/waypoint/?add_to_beginning=false&clear_other_waypoints=${i === 0}&destination_id=${ids[i]}`,
        { method: 'POST', token: t, ttl: 0 }
      );
    }
    say(
      ids.length > 1
        ? `Sent ${ids.length} waypoints ✓`
        : btn && btn.classList.contains('wpb')
          ? '✓'
          : 'Destination set ✓',
      4000
    );
    if (msgEl)
      msgEl.textContent = `${ids.length > 1 ? `Sent ${ids.length} waypoints` : 'Set the destination'} to ${c.name}'s autopilot at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. If the route in game didn't change, check EVE is running and logged in as ${c.name}.`;
  } catch (e) {
    say(label);
    err(
      e.status === 403
        ? `EVE refused the autopilot request — log in again and allow autopilot access for ${c.name}.`
        : `Couldn't set the autopilot: ${e.message}`
    );
  } finally {
    wpBusy = false;
  }
}
// A small ➜ button that sets one destination, or several in order (data-wp="id,id,…").
const wpBtn = (ids, what) =>
  ids.filter(Boolean).length
    ? `<button type="button" class="wpb" data-wp="${ids.filter(Boolean).join(',')}" title="${esc(`Set ${what} in EVE's autopilot`)}" aria-label="${esc(`Set ${what} in EVE's autopilot`)}">➜</button>`
    : '';
document.addEventListener('click', e => {
  const b = e.target.closest('[data-wp]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  const ids = b.dataset.wp.split(',').map(Number).filter(Boolean);
  sendWaypoints(
    ids,
    b,
    ids.length > 1 ? 'a route' : 'a destination',
    b.dataset.wpMsg ? document.getElementById(b.dataset.wpMsg) : null
  );
});
// Order stops (each {loc, sys}) nearest-first from a start system, using the star map; unknown systems go last.
async function orderStops(startSys, stops, secure) {
  try {
    await brMap();
  } catch (e) {
    return stops;
  }
  const left = stops.slice(),
    out = [];
  let cur = startSys;
  while (left.length) {
    let bi = 0,
      bd = Infinity;
    left.forEach((s, i) => {
      const d = s.sys ? brJumps(cur, s.sys, secure && brHigh(cur)) : Infinity;
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    const s = left.splice(bi, 1)[0];
    out.push(s);
    if (s.sys) cur = s.sys;
  }
  return out;
}
