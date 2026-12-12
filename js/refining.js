// HELM (Heathen EVE Logistics & Markets) — Refining setup: yields, ore data, mineral prices, one level per ore processing skill.
// Split out of the old tools.js; scripts share one scope and load in index.html order.
// ---------- reprocessing ----------
const MIN = {
  Tritanium: 34,
  Pyerite: 35,
  Mexallon: 36,
  Isogen: 37,
  Nocxium: 38,
  Zydrine: 39,
  Megacyte: 40,
  Morphite: 11399,
};
// FALLBACK ONLY: the hosted site uses CCP's static data (data/typematerials.json, see oreInfoSde below). These hand-made
// tables are used just by the offline single-file copy, which has no data/ folder.
// Minerals per 100-unit portion at 100% yield (EVE University wiki, checked against EVE Ref). Grades add 5/10/15%.
const ORE = {
  Veldspar: { Tritanium: 400 },
  Scordite: { Tritanium: 150, Pyerite: 110 },
  Pyroxeres: { Pyerite: 90, Mexallon: 30 },
  Plagioclase: { Tritanium: 175, Mexallon: 70 },
  Omber: { Pyerite: 90, Isogen: 75 },
  Kernite: { Mexallon: 60, Isogen: 120 },
  Jaspet: { Mexallon: 150, Nocxium: 50 },
  Hemorphite: { Isogen: 240, Nocxium: 90 },
  Hedbergite: { Pyerite: 450, Nocxium: 120 },
  'Dark Ochre': { Mexallon: 1360, Isogen: 1200, Nocxium: 320 },
  Gneiss: { Pyerite: 2000, Mexallon: 1500, Isogen: 800 },
  Crokite: { Pyerite: 800, Mexallon: 2000, Nocxium: 800 },
  Bistot: { Pyerite: 3200, Mexallon: 1200, Zydrine: 160 },
  Arkonor: { Pyerite: 3200, Mexallon: 1200, Megacyte: 120 },
  Mercoxit: { Morphite: 140 },
  Spodumain: { Tritanium: 48000, Isogen: 1000, Nocxium: 160, Zydrine: 80, Megacyte: 40 },
  Bezdnacine: { Tritanium: 40000, Isogen: 4800, Megacyte: 128 },
  Rakovene: { Tritanium: 40000, Isogen: 3200, Zydrine: 200 },
  Talassonite: { Tritanium: 40000, Nocxium: 960, Megacyte: 32 },
  Eifyrium: { Zydrine: 266 },
  Ytirium: { Isogen: 240 },
  Ducinium: { Megacyte: 170 },
  Mordunium: { Pyerite: 97 },
  Kylixium: { Tritanium: 300, Pyerite: 200, Mexallon: 550 },
  Griemeer: { Tritanium: 250, Isogen: 80 },
  Nocxite: { Tritanium: 900, Pyerite: 150, Nocxium: 105 },
  Hezorime: { Tritanium: 2000, Isogen: 120, Zydrine: 60 },
  Ueganite: { Tritanium: 800, Megacyte: 40 },
};
// Moon ore per 100 units (EVE University wiki per 1,000 m3; moon ore is 10 m3 a unit; checked against EVE Ref).
const MOON = {
  Bitumens: { Pyerite: 6000, Mexallon: 400, Hydrocarbons: 65 },
  Coesite: { Pyerite: 2000, Mexallon: 400, Silicates: 65 },
  Sylvite: { Pyerite: 4000, Mexallon: 400, 'Evaporite Deposits': 65 },
  Zeolites: { Pyerite: 8000, Mexallon: 400, 'Atmospheric Gases': 65 },
  Cobaltite: { Cobalt: 40 },
  Euxenite: { Scandium: 40 },
  Scheelite: { Tungsten: 40 },
  Titanite: { Titanium: 40 },
  Chromite: { Chromium: 40, Hydrocarbons: 10 },
  Otavite: { Cadmium: 40, 'Atmospheric Gases': 10 },
  Sperrylite: { Platinum: 40, 'Evaporite Deposits': 10 },
  Vanadinite: { Vanadium: 40, Silicates: 10 },
  Carnotite: { Technetium: 50, Cobalt: 10, 'Atmospheric Gases': 15 },
  Cinnabar: { Mercury: 50, Tungsten: 10, 'Evaporite Deposits': 15 },
  Pollucite: { Caesium: 50, Scandium: 10, Hydrocarbons: 15 },
  Zircon: { Hafnium: 50, Titanium: 10, Silicates: 15 },
  Loparite: { Promethium: 22, Platinum: 10, Scandium: 20, Hydrocarbons: 20 },
  Monazite: { Neodymium: 22, Chromium: 10, Tungsten: 20, 'Evaporite Deposits': 20 },
  Xenotime: { Dysprosium: 22, Vanadium: 10, Cobalt: 20, 'Atmospheric Gases': 20 },
  Ytterbite: { Thulium: 22, Cadmium: 10, Titanium: 20, Silicates: 20 },
};
// +15% / +100% moon variants by rarity class
const MOONV = {
  Bitumens: 'Brimful,Glistening',
  Coesite: 'Brimful,Glistening',
  Sylvite: 'Brimful,Glistening',
  Zeolites: 'Brimful,Glistening',
  Cobaltite: 'Copious,Twinkling',
  Euxenite: 'Copious,Twinkling',
  Scheelite: 'Copious,Twinkling',
  Titanite: 'Copious,Twinkling',
  Chromite: 'Lavish,Shimmering',
  Otavite: 'Lavish,Shimmering',
  Sperrylite: 'Lavish,Shimmering',
  Vanadinite: 'Lavish,Shimmering',
  Carnotite: 'Replete,Glowing',
  Cinnabar: 'Replete,Glowing',
  Pollucite: 'Replete,Glowing',
  Zircon: 'Replete,Glowing',
  Loparite: 'Bountiful,Shining',
  Monazite: 'Bountiful,Shining',
  Xenotime: 'Bountiful,Shining',
  Ytterbite: 'Bountiful,Shining',
};
// Ice per single unit (EVE University wiki, checked against EVE Ref). IV-Grade = old enriched names.
const ICE = {};
[
  ['Clear Icicle', 'Helium Isotopes', 'Enriched Clear Icicle'],
  ['White Glaze', 'Nitrogen Isotopes', 'Pristine White Glaze'],
  ['Blue Ice', 'Oxygen Isotopes', 'Thick Blue Ice'],
  ['Glacial Mass', 'Hydrogen Isotopes', 'Smooth Glacial Mass'],
].forEach(([b, iso, old]) => {
  ICE[b] = { 'Heavy Water': 69, 'Liquid Ozone': 35, 'Strontium Clathrates': 1, [iso]: 414 };
  const v = { 'Heavy Water': 104, 'Liquid Ozone': 55, 'Strontium Clathrates': 1, [iso]: 483 };
  ICE[b + ' IV-Grade'] = v;
  ICE[old] = v;
});
Object.assign(ICE, {
  'Glare Crust': { 'Heavy Water': 1381, 'Liquid Ozone': 691, 'Strontium Clathrates': 35 },
  'Dark Glitter': { 'Heavy Water': 691, 'Liquid Ozone': 1381, 'Strontium Clathrates': 69 },
  Gelidus: { 'Heavy Water': 345, 'Liquid Ozone': 691, 'Strontium Clathrates': 104 },
  Krystallos: { 'Heavy Water': 173, 'Liquid Ozone': 691, 'Strontium Clathrates': 173 },
});
const ICEL = new Map(Object.keys(ICE).map(k => [k.toLowerCase(), k]));
const MOONL = new Map();
Object.entries(MOONV).forEach(([b, v]) => {
  MOONL.set(b.toLowerCase(), { b, m: 1 });
  const [a, c] = v.split(',');
  MOONL.set((a + ' ' + b).toLowerCase(), { b, m: 1.15 });
  MOONL.set((c + ' ' + b).toLowerCase(), { b, m: 2 });
  MOONL.set((b + ' ii-grade').toLowerCase(), { b, m: 1.15 });
  MOONL.set((b + ' iii-grade').toLowerCase(), { b, m: 2 });
});
// Pre-Catalyst variant names (II, III, IV grade), so older pastes still match.
const ALIAS = new Map();
'Veldspar:Concentrated,Dense,Stable;Scordite:Condensed,Massive,Glossy;Pyroxeres:Solid,Viscous,Opulent;Plagioclase:Azure,Rich,Sparkling;Omber:Silvery,Golden,Platinoid;Kernite:Luminous,Fiery,Resplendant;Jaspet:Pure,Pristine,Immaculate;Hemorphite:Vivid,Radiant,Scintillating;Hedbergite:Vitric,Glazed,Lustrous;Gneiss:Iridescent,Prismatic,Brilliant;Dark Ochre:Onyx,Obsidian,Jet;Spodumain:Bright,Gleaming,Dazzling;Crokite:Sharp,Crystalline,Pellucid;Bistot:Triclinic,Monoclinic,Cubic;Arkonor:Crimson,Prime,Flawless;Mercoxit:Magma,Vitreous;Mordunium:Plum,Prize,Plunder;Ytirium:Bootleg,Firewater,Moonshine;Eifyrium:Doped,Boosted,Augmented;Ducinium:Noble,Royal,Imperial;Griemeer:Clear,Inky,Opaque;Hezorime:Dull,Serrated,Sharp;Kylixium:Kaolin,Argil,Adobe;Nocxite:Fragrant,Intoxicating,Ambrosial;Ueganite:Foggy,Overcast,Stormy'
  .split(';')
  .forEach(r => {
    const [b, v] = r.split(':');
    v.split(',').forEach((a, i) => ALIAS.set((a + ' ' + b).toLowerCase(), { b, m: [1.05, 1.1, 1.15][i] }));
  });
// CCP static data (data/*.json) — preferred over the hand-made tables above when available
const SD = {};
function sdeAll() {
  if (!SD.p)
    SD.p = Promise.all([...['types', 'groups', 'typematerials'].map(sde), sde('oreskill').catch(() => null)])
      .then(([t, g, m, sk]) => {
        SD.t = t;
        SD.g = g;
        SD.m = m;
        SD.sk = sk; // ore typeID -> processing skill typeID (null until the weekly data update has it)
        if (typeof rsMapNames === 'function') rsMapNames();
        SD.byName = new Map();
        for (const id in t) SD.byName.set(t[id][0].toLowerCase(), +id);
        return SD;
      })
      .catch(e => {
        SD.p = null;
        throw e;
      });
  return SD.p;
}
const sdeReady = () => sdeAll().catch(() => null);
const sdCat = id => {
  const t = SD.t && SD.t[id],
    g = t && SD.g[t[1]];
  return g ? { cat: g[1], group: g[0] } : null;
};
const sdName = id => (SD.t && SD.t[id] && SD.t[id][0]) || nameOf(id);
function oreInfoSde(name) {
  if (!SD.t) return null;
  const id = SD.byName.get(String(name).trim().toLowerCase()),
    mats = id && SD.m[id],
    c = id && sdCat(id);
  if (!mats || !c || c.cat !== 25) return null;
  const cat = /\bice\b/i.test(c.group) ? 'ice' : /moon/i.test(c.group) ? 'moon' : 'ore',
    mins = {};
  mats.forEach(([m, q]) => {
    mins[sdName(m)] = q;
    MATID.set(sdName(m), m);
  });
  return {
    base: String(name)
      .replace(/^(batch\s+)?compressed\s+/i, '')
      .trim(),
    mult: 1,
    mins,
    cat,
    portion: SD.t[id][6] || (cat === 'ice' ? 1 : 100),
    id,
    sk: SD.sk ? SD.sk[id] || 0 : undefined, // 0: CCP lists no processing skill for this ore
    src: 'sde',
  };
}
function oreInfo(name) {
  const sd = oreInfoSde(name) || oreInfoSde('Compressed ' + name);
  if (sd) return sd;
  let n = String(name)
      .replace(/^(batch\s+)?compressed\s+/i, '')
      .trim(),
    mult = 1;
  const ic = ICEL.get(n.toLowerCase());
  if (ic) return { base: ic, mult: 1, mins: ICE[ic], cat: 'ice', portion: 1 };
  const mo = MOONL.get(n.toLowerCase());
  if (mo) return { base: mo.b, mult: mo.m, mins: MOON[mo.b], cat: 'moon', portion: 100 };
  const g = n.match(/^(.*?)\s+(II|III|IV)-Grade$/i);
  if (g) {
    n = g[1];
    mult = { II: 1.05, III: 1.1, IV: 1.15 }[g[2].toUpperCase()];
  } else {
    const a = ALIAS.get(n.toLowerCase());
    if (a) {
      n = a.b;
      mult = a.m;
    }
  }
  const key = Object.keys(ORE).find(k => k.toLowerCase() === n.toLowerCase());
  return key ? { base: key, mult, mins: ORE[key], cat: 'ore', portion: 100 } : null;
}
// ps: level of each ore processing skill (skill typeID -> 0–5); op/mop/iop are the fallbacks when CCP's ore → skill
// list isn't loaded. man: the user set these by hand, so a pilot sync leaves them alone (see rsSrc).
const RS_DEF = {
  fac: 'npc',
  rig: '0',
  sec: 'high',
  r: 5,
  re: 5,
  op: 4,
  mop: 0,
  iop: 0,
  sm: 0,
  imp: '0',
  tax: 0,
  ps: {},
  man: false,
};
let RS = Object.assign({}, RS_DEF, store.get('refine', {}));
const FACN = { npc: 'NPC station', cit: 'Citadel / EC', ath: 'Athanor', tat: 'Tatara' };
// the level that refines this ore better: its own processing skill if known, else the old per-kind setting
const rsLevel = (cat, sk) =>
  sk === 0
    ? 0
    : sk && RS.ps && RS.ps[sk] != null
      ? +RS.ps[sk] || 0
      : cat === 'moon'
        ? +RS.mop || 0
        : cat === 'ice'
          ? +RS.iop || 0
          : +RS.op || 0;
function refineYield(cat, sk) {
  const rig = +RS.rig,
    pl = rsLevel(cat, sk),
    base =
      RS.fac === 'npc'
        ? 50
        : (50 + rig) *
          (1 + (rig > 0 ? { high: 0, low: 0.06, null: 0.12 }[RS.sec] : 0)) *
          (1 + ({ cit: 0, ath: 0.02, tat: 0.055 }[RS.fac] || 0));
  return (base / 100) * (1 + 0.03 * RS.r) * (1 + 0.02 * RS.re) * (1 + 0.02 * pl) * (1 + (+RS.imp || 0));
}
const netYield = (cat, sk) => refineYield(cat, sk) * (1 - Math.min(100, Math.max(0, +RS.tax || 0)) / 100);
function refineOut(info, qty) {
  const y = netYield(info.cat, info.sk),
    P = info.portion || 100,
    batches = Math.floor(qty / P),
    out = {};
  for (const [m, q] of Object.entries(info.mins)) out[m] = Math.floor(batches * Math.round(q * info.mult) * y);
  return { out, batches, left: qty - batches * P, y, P };
}
const MATID = new Map(Object.entries(MIN));
const scrapYield = () => 0.5 * (1 + 0.02 * (+RS.sm || 0)) * (1 - Math.min(100, Math.max(0, +RS.tax || 0)) / 100);
async function matId(name) {
  if (MATID.has(name)) return MATID.get(name);
  if (SD.byName && SD.byName.has(name.toLowerCase())) {
    const i = SD.byName.get(name.toLowerCase());
    MATID.set(name, i);
    return i;
  }
  const m = await resolveNames([name]);
  const t = m.get(name.toLowerCase());
  MATID.set(name, t ? t.id : null);
  return t ? t.id : null;
}
async function minBest(h, m) {
  const id = await matId(m);
  if (!id) return { b: [], buy: null, sell: null };
  return best(await getOrders(h.r, id), h, true);
}
['rsR', 'rsRe', 'rsOp', 'rsMop', 'rsIop', 'rsSm'].forEach(
  id =>
    ($('#' + id).innerHTML = [0, 1, 2, 3, 4, 5]
      .map(l => `<option value="${l}">Level ${['0', 'I', 'II', 'III', 'IV', 'V'][l]}</option>`)
      .join(''))
);
// ---------- ore processing skills, one per ore family (from CCP's static data) ----------
// skill typeID -> { n: name, cat: 'ore' | 'moon' | 'ice', ores: [base names] }
function rsSkills() {
  if (!SD.sk || !SD.t) return [];
  const by = new Map();
  for (const id in SD.sk) {
    const sk = SD.sk[id],
      c = sdCat(id),
      n = SD.t[id] && SD.t[id][0];
    if (!n || /^(batch |ancient )?compressed /i.test(n)) continue;
    if (!by.has(sk))
      by.set(sk, {
        id: sk,
        n: sdName(sk),
        cat: c && /\bice\b/i.test(c.group) ? 'ice' : c && /moon/i.test(c.group) ? 'moon' : 'ore',
        ores: new Set(),
      });
    by.get(sk).ores.add(c ? c.group : n);
  }
  return [...by.values()].sort((a, b) => a.n.localeCompare(b.n));
}
function showPs() {
  const L = rsSkills(),
    box = $('#rsPs');
  // with CCP's list loaded, the per-family levels replace the three catch-all settings
  ['rsOp', 'rsMop', 'rsIop'].forEach(id => ($('#' + id).closest('label').hidden = !!L.length));
  box.hidden = !L.length;
  if (!L.length) return;
  RS.ps = RS.ps || {};
  // first time: start each family from the old catch-all level for its kind of ore
  L.forEach(k => {
    if (RS.ps[k.id] == null)
      RS.ps[k.id] = k.cat === 'moon' ? +RS.mop || 0 : k.cat === 'ice' ? +RS.iop || 0 : +RS.op || 0;
  });
  box.innerHTML = `<div class="sub" style="margin:6px 0">Ore processing skills — each one raises the yield of the ores it lists:</div><div class="row">${L.map(
    k =>
      `<label title="${esc([...k.ores].join(', '))}">${esc(k.n.replace(/ Processing$/, ''))}<select data-ps="${k.id}">${[
        0, 1, 2, 3, 4, 5,
      ]
        .map(l => `<option value="${l}" ${+RS.ps[k.id] === l ? 'selected' : ''}>Level ${LVL[l]}</option>`)
        .join('')}</select></label>`
  ).join('')}</div>`;
}
$('#rsPs').addEventListener('change', e => {
  const sel = e.target.closest('[data-ps]');
  if (!sel) return;
  RS.ps[sel.dataset.ps] = +sel.value;
  RS.man = true;
  rsChanged();
});
// Where the refining skills come from: the logged-in character, or the user (like Fees & skills).
function rsSrc() {
  const el = $('#rsSrc'),
    c = typeof activeChar === 'function' ? activeChar() : null,
    api = typeof PILOT !== 'undefined' && PILOT.refApi && c && PILOT.refApi.id === c.id ? PILOT.refApi : null;
  if (!el) return;
  if (!c) el.textContent = 'Skills set by hand. Log in under My pilot to fill them from your character.';
  else if (!api)
    el.textContent = hasScope(c, 'esi-skills.read_skills.v1')
      ? `Press Sync under My pilot to load ${c.name}'s skills.`
      : `Skills set by hand — ${c.name}'s login doesn't include skills access.`;
  else
    el.innerHTML = RS.man
      ? `Your own skill levels. <button type="button" class="btn sm" id="rsUseApi">Use ${esc(c.name)}'s skills</button>`
      : `Skills from ${esc(c.name)}: Reprocessing ${LVL[api.r]}, Reprocessing Efficiency ${LVL[api.re]} and each ore processing skill. Changing a skill switches to your own.`;
}
$('#rsSrc').addEventListener('click', e => {
  if (e.target.id !== 'rsUseApi') return;
  RS.man = false;
  rsApplyApi();
  rsChanged();
});
// copy the character's levels into the setup (pilot.js fills PILOT.refApi when it syncs)
function rsApplyApi() {
  const a = typeof PILOT !== 'undefined' && PILOT.refApi;
  if (!a) return;
  Object.assign(RS, { r: a.r, re: a.re, sm: a.sm, op: a.op, mop: a.mop, iop: a.iop, psN: a.psN || {} });
  rsMapNames();
}
// the character's processing skills arrive by name; once CCP's ore → skill list is loaded, set each family's level
// (a skill the character hasn't trained is level 0). Hand-set levels are left alone.
function rsMapNames() {
  if (RS.man || !RS.psN || !SD.sk || !SD.t) return;
  RS.ps = RS.ps || {};
  rsSkills().forEach(k => (RS.ps[k.id] = RS.psN[k.n] || 0));
  store.set('refine', RS);
}
function showRS() {
  showPs();
  rsSrc();
  $('#rsSm').value = RS.sm || 0;
  $('#rsMop').value = RS.mop || 0;
  $('#rsIop').value = RS.iop || 0;
  $('#rsFac').value = RS.fac;
  $('#rsRig').value = RS.rig;
  $('#rsSec').value = RS.sec;
  $('#rsR').value = RS.r;
  $('#rsRe').value = RS.re;
  $('#rsOp').value = RS.op;
  $('#rsImp').value = RS.imp;
  $('#rsTax').value = RS.tax;
  const up = RS.fac !== 'npc';
  $('#rsRig').disabled = !up;
  $('#rsSec').disabled = !up || +RS.rig === 0;
  const span = cat => {
    const L = rsSkills().filter(k => k.cat === cat),
      ys = (L.length ? L.map(k => refineYield(cat, k.id)) : [refineYield(cat)]).map(y => (y * 100).toFixed(1)),
      lo = Math.min(...ys),
      hi = Math.max(...ys);
    return lo === hi ? `${hi}%` : `${lo}–${hi}%`;
  };
  $('#rsSum').textContent =
    `${span('ore')} ore · ${span('moon')} moon · ${span('ice')} ice · ${(0.5 * (1 + 0.02 * (+RS.sm || 0)) * 100).toFixed(1)}% scrap${+RS.tax ? ` − ${RS.tax}% tax` : ''} · ${FACN[RS.fac]}${up && +RS.rig ? ` · T${RS.rig === '3' ? 2 : 1} rig, ${RS.sec}-sec` : ''}`;
}
// the per-family skill list needs CCP's static data, so load it when the setup is first opened
$('#refset').addEventListener('toggle', () => {
  if ($('#refset').open) sdeReady().then(showRS);
});
const RS_SKILL = ['rsR', 'rsRe', 'rsOp', 'rsMop', 'rsIop', 'rsSm'];
['rsFac', 'rsRig', 'rsSec', 'rsR', 'rsRe', 'rsOp', 'rsMop', 'rsIop', 'rsSm', 'rsImp', 'rsTax'].forEach(id =>
  $('#' + id).addEventListener('input', () => {
    RS = {
      ps: RS.ps || {},
      psN: RS.psN,
      man: RS.man || RS_SKILL.includes(id),
      fac: $('#rsFac').value,
      rig: $('#rsRig').value,
      sec: $('#rsSec').value,
      r: +$('#rsR').value,
      re: +$('#rsRe').value,
      op: +$('#rsOp').value,
      mop: +$('#rsMop').value,
      iop: +$('#rsIop').value,
      sm: +$('#rsSm').value,
      imp: $('#rsImp').value,
      tax: +$('#rsTax').value || 0,
    };
    rsChanged();
  })
);
function rsChanged() {
  store.set('refine', RS);
  showRS();
  if (state.type && state.view === 'item') renderRepCard();
  if (AP.rows) apReprocess().then(() => apWhere());
  if (OR.res) $('#orMsg').textContent = 'Refining setup changed — press Plan sale to update.';
  if (CP.rows.length)
    $('#cpMsg').textContent = 'Refining setup changed — press Find profits to update the Refine column.';
}
