#!/usr/bin/env python3
"""Build the site's static data files from CCP's Static Data Export (SDE).

Downloads the latest SDE tables (JSON Lines) from sde.evetech.net and writes
compact JSON files into data/ for the site to load on demand:

  data/meta.json           release info, generation time, record counts
  data/types.json          id -> [name, groupID, marketGroupID, metaGroupID, techLevel, volume, portionSize]
  data/groups.json         id -> [name, categoryID]
  data/categories.json     id -> name
  data/blueprints.json     blueprintID -> {p, q, t, m, lim, [rx], [inv]}
  data/typematerials.json  typeID -> [[materialTypeID, quantity], ...]   (reprocessing output per portion)
  data/schematics.json     schematicID -> {n, c, in: [[typeID, qty]], out: [typeID, qty]}
  data/market.json         [[typeID, name], ...] every item sold on the market (site search)
  data/systems.json        systemID -> [name, regionID, security, [gate neighbour systemIDs]]  (k-space)
  data/regions.json        regionID -> name
  data/oreskill.json       ore typeID -> the processing skill's typeID that raises its refining yield
                           (dogma attribute 790, reprocessingSkillType)

Only types that are published, or used by a blueprint, reprocessing output or
PI schematic, are kept, to keep the files small.

Usage:
  python3 tools/build_sde.py                  # download from sde.evetech.net
  python3 tools/build_sde.py --source DIR     # use local <table>.jsonl files (for testing)
"""
import argparse, gzip, io, json, os, pathlib, sys, time, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data"
INDEX_URL = "https://sde.evetech.net/tranquility/latest/"
UA = f"HELM-SDE-builder/1.0 (+https://github.com/{os.environ.get('GITHUB_REPOSITORY', 'Revanzzt/helm-eve')})"
TABLES = ["types", "groups", "categories", "blueprints", "typeMaterials", "planetSchematics"]
LOCAL = False
MAP_TABLES = ["mapSolarSystems", "mapStargates", "mapRegions"]   # optional: the rest still builds without them
OPT_TABLES = ["typeDogma"]   # optional: without it, last week's oreskill.json is kept
REPROCESSING_SKILL_ATTR = 790   # dogma attribute reprocessingSkillType: which skill refines this ore better


def fetch(url, tries=4):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "gzip"})
            with urllib.request.urlopen(req, timeout=120) as r:
                raw = r.read()
                final = r.geturl()
            if raw[:2] == b"\x1f\x8b":
                raw = gzip.decompress(raw)
            return raw, final
        except Exception as e:  # network hiccup: back off and retry
            if i == tries - 1:
                raise
            print(f"  retry {i + 1} for {url}: {e}", file=sys.stderr)
            time.sleep(5 * (i + 1))


def find_table_urls(index):
    """Map table name -> jsonl URL from the release index, whatever its exact shape."""
    urls = {}

    def visit(node, name=None):
        if isinstance(node, dict):
            if "jsonl" in node:
                j = node["jsonl"]
                u = j.get("url") if isinstance(j, dict) else j
                if isinstance(u, str):
                    key = node.get("name") or name or u.rsplit("/", 1)[-1].split(".")[0]
                    urls[key] = u
            for k, v in node.items():
                visit(v, k if isinstance(v, dict) else name)
        elif isinstance(node, list):
            for v in node:
                visit(v, name)

    visit(index.get("tables", index))
    return urls


def read_jsonl(text):
    for line in text.splitlines():
        line = line.strip()
        if line:
            yield json.loads(line)


def load_tables(source):
    data, release = {}, {}
    if source:
        for t in TABLES + MAP_TABLES + OPT_TABLES:
            p = pathlib.Path(source) / f"{t}.jsonl"
            if p.exists() or t in TABLES:
                data[t] = list(read_jsonl(p.read_text(encoding="utf-8")))
        release = {"release": "local", "build": None}
    else:
        raw, final = fetch(INDEX_URL)
        index = json.loads(raw)
        release = {k: index.get(k) for k in ("release", "build", "buildNumber", "releaseDate", "date") if index.get(k) is not None}
        release.setdefault("url", final)
        urls = find_table_urls(index)
        missing = [t for t in TABLES if t not in urls]
        if missing:
            raise SystemExit(f"Release index is missing tables: {missing}. Found: {sorted(urls)[:40]}")
        for t in TABLES + [m for m in MAP_TABLES + OPT_TABLES if m in urls]:
            u = urls[t]
            if not u.startswith("http"):
                u = final.rstrip("/") + "/" + u.lstrip("/")
            print(f"Downloading {t} …")
            raw, _ = fetch(u)
            data[t] = list(read_jsonl(raw.decode("utf-8")))
    return data, release


def en(name):
    if isinstance(name, dict):
        return name.get("en") or next(iter(name.values()), "")
    return name or ""


def key(rec, *alts):
    for k in ("_key",) + alts:
        if k in rec:
            return rec[k]
    raise KeyError(f"no key in record: {list(rec)[:6]}")


def tid_of(x):
    """Item reference inside a nested list: the SDE has used _key, typeID and typeId."""
    for k in ("_key", "typeID", "typeId", "materialTypeID"):
        if k in x:
            return x[k]
    raise KeyError(f"no type id in {x}")


def build(data):
    # blueprints
    bps, used = {}, set()
    for r in data["blueprints"]:
        bid = key(r, "blueprintTypeID")
        acts = r.get("activities") or {}
        entry = {"lim": r.get("maxProductionLimit")}
        mfg, rx = acts.get("manufacturing"), acts.get("reaction")
        main = mfg or rx
        if main and main.get("products"):
            prod = main["products"][0]
            entry.update(p=prod["typeID"], q=prod.get("quantity", 1), t=main.get("time", 0),
                         m=[[x["typeID"], x["quantity"]] for x in main.get("materials", [])])
            if rx and not mfg:
                entry["rx"] = 1
            used.update([bid, prod["typeID"]] + [x["typeID"] for x in main.get("materials", [])])
        inv = acts.get("invention")
        if inv and inv.get("products"):
            entry["inv"] = {"t": inv.get("time", 0),
                            "m": [[x["typeID"], x["quantity"]] for x in inv.get("materials", [])],
                            "p": [[x["typeID"], x.get("quantity", 1), x.get("probability")] for x in inv["products"]]}
            used.update([x["typeID"] for x in inv["products"]] + [x["typeID"] for x in inv.get("materials", [])])
        if "p" in entry or "inv" in entry:
            bps[bid] = entry
    # reprocessing outputs
    tm = {}
    for r in data["typeMaterials"]:
        tid = key(r, "typeID")
        mats = [[x["materialTypeID"], x["quantity"]] for x in (r.get("materials") or [])]
        if mats:
            tm[tid] = mats
            used.add(tid)
            used.update(m for m, _ in mats)
    # PI schematics
    sch = {}
    for r in data["planetSchematics"]:
        sid = key(r, "schematicID")
        ins = [[tid_of(x), x["quantity"]] for x in r.get("types", []) if x.get("isInput")]
        outs = [[tid_of(x), x["quantity"]] for x in r.get("types", []) if not x.get("isInput")]
        if outs:
            sch[sid] = {"n": en(r.get("name")), "c": r.get("cycleTime"), "in": ins, "out": outs[0]}
            used.update([t for t, _ in ins] + [outs[0][0]])
    # types, groups, categories
    types = {}
    for r in data["types"]:
        tid = key(r, "typeID")
        if not (r.get("published") or tid in used):
            continue
        types[tid] = [en(r.get("name")), r.get("groupID"), r.get("marketGroupID") or 0, r.get("metaGroupID") or 0,
                      r.get("techLevel") or 0, r.get("packagedVolume") or r.get("volume") or 0, r.get("portionSize") or 1]
    used_groups = {v[1] for v in types.values()}
    groups = {key(r, "groupID"): [en(r.get("name")), r.get("categoryID")] for r in data["groups"] if key(r, "groupID") in used_groups}
    used_cats = {v[1] for v in groups.values()}
    cats = {key(r, "categoryID"): en(r.get("name")) for r in data["categories"] if key(r, "categoryID") in used_cats}
    # everything sold on the market (for the site's search), sorted by name
    market = sorted(([tid, v[0]] for tid, v in types.items() if v[2]), key=lambda x: x[1].lower())
    return {"types": types, "groups": groups, "categories": cats, "blueprints": bps, "typematerials": tm,
            "schematics": sch, "market": market}


def build_oreskill(data, types, groups):
    """Ore (category 25: asteroid, moon ore, ice) -> the processing skill that refines it better."""
    out = {}
    for r in data["typeDogma"]:
        tid = key(r, "typeID")
        t = types.get(tid)
        if not t or (groups.get(t[1]) or [None, None])[1] != 25:
            continue
        for a in r.get("dogmaAttributes") or []:
            if a.get("attributeID") == REPROCESSING_SKILL_ATTR and a.get("value"):
                out[tid] = int(a["value"])
    names = {types[s][0] for s in set(out.values()) if s in types}
    if len(out) < 50 or not names or not all("Processing" in n for n in names):
        raise ValueError(f"oreskill looks wrong: {len(out)} ores, skills {sorted(names)[:8]}")
    print(f"  ore processing skills: {sorted(names)}")
    return out


def build_map(data):
    """Star map for route planning: k-space systems, security and stargate links."""
    systems = {}
    for r in data["mapSolarSystems"]:
        sid = key(r, "solarSystemID")
        if sid >= 31000000:  # wormhole space has no stargates
            continue
        systems[sid] = [en(r.get("name") or r.get("solarSystemName")), r.get("regionID"),
                        round(float(r.get("securityStatus", r.get("security", 0)) or 0), 3), []]
    gate_sys = {key(g, "stargateID"): g.get("solarSystemID") for g in data["mapStargates"]}
    for g in data["mapStargates"]:
        a, d = g.get("solarSystemID"), g.get("destination") or {}
        b = d.get("solarSystemID") if isinstance(d, dict) else None
        if b is None:
            b = gate_sys.get(d.get("stargateID") if isinstance(d, dict) else d)
        if a in systems and b in systems and b not in systems[a][3]:
            systems[a][3].append(b)
    for v in systems.values():
        v[3].sort()
    used = {v[1] for v in systems.values()}
    regions = {key(r, "regionID"): en(r.get("name") or r.get("regionName")) for r in data["mapRegions"] if key(r, "regionID") in used}
    links = sum(len(v[3]) for v in systems.values())
    if len(systems) < 1000 and not LOCAL:
        raise ValueError(f"only {len(systems)} systems")
    print(f"  map: {len(systems):,} systems, {links // 2:,} gate links, {len(regions)} regions")
    return {"systems": systems, "regions": regions}


def write(files, release):
    OUT.mkdir(exist_ok=True)
    changed = False
    for name, obj in files.items():
        p = OUT / f"{name}.json"
        txt = json.dumps(obj, separators=(",", ":"), sort_keys=True, ensure_ascii=False)
        if not p.exists() or p.read_text(encoding="utf-8") != txt:
            p.write_text(txt, encoding="utf-8")
            changed = True
        print(f"  {name}.json: {len(obj):,} records, {len(txt.encode()) // 1024:,} KB")
    meta_p = OUT / "meta.json"
    old = json.loads(meta_p.read_text()) if meta_p.exists() else {}
    if changed or old.get("source") != release:
        meta = {"source": release, "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "counts": {k: len(v) for k, v in files.items()}}
        meta_p.write_text(json.dumps(meta, indent=1), encoding="utf-8")
        changed = True
    return changed


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--source", help="directory with <table>.jsonl files instead of downloading")
    a = ap.parse_args()
    global LOCAL
    LOCAL = bool(a.source)
    data, release = load_tables(a.source)
    print("Records:", {k: len(v) for k, v in data.items()})
    try:
        files = build(data)
        if all(t in data for t in MAP_TABLES):
            try:
                files.update(build_map(data))
            except Exception as e:  # keep last week's map rather than failing the whole build
                print(f"Map data skipped: {e!r}", file=sys.stderr)
                for t in MAP_TABLES:
                    if data[t]:
                        print(f"Sample {t}: {json.dumps(data[t][0])[:600]}", file=sys.stderr)
        else:
            print("Map tables not in this release; keeping existing systems.json", file=sys.stderr)
        if data.get("typeDogma"):
            try:
                files["oreskill"] = build_oreskill(data, files["types"], files["groups"])
            except Exception as e:  # keep last week's file rather than failing the whole build
                print(f"Ore skills skipped: {e!r}", file=sys.stderr)
                print(f"Sample typeDogma: {json.dumps(data['typeDogma'][0])[:600]}", file=sys.stderr)
        else:
            print("typeDogma not in this release; keeping existing oreskill.json", file=sys.stderr)
    except Exception:
        for t, rows in data.items():  # show one record per table to make schema changes easy to diagnose
            if rows:
                print(f"Sample {t}: {json.dumps(rows[0])[:600]}", file=sys.stderr)
        raise
    changed = write(files, release)
    print("Data changed." if changed else "No changes.")


if __name__ == "__main__":
    main()
