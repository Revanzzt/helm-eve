#!/usr/bin/env python3
"""Record CCP's hourly kills per system and keep a 24-hour rollup.

CCP's ESI only publishes kills for the last hour (/universe/system_kills/). Run this once an hour (the kills.yml
workflow does) and it saves that hour into DIR/hours/<YYYYMMDDHH>.json, drops hours older than a day, and writes
DIR/kills24.json for the site:

  {"updated": ISO time, "hours": how many hours are summed, "from": first hour, "to": last hour,
   "sys": {systemID: [ship kills, pod kills, NPC kills, ship last hour, pod last hour]}}

Hours GitHub skipped are simply missing, so "hours" can be under 24; the site shows it.

Usage: python3 tools/kills.py DIR [--fixture file.json]   (--fixture reads a saved response instead of ESI)
"""
import calendar
import json
import os
import pathlib
import sys
import time
import urllib.request

URL = "https://esi.evetech.net/universe/system_kills/"
# the repo comes from GitHub Actions when it runs there, so a rename needs no change here
UA = f"HELM-kills-recorder (+https://github.com/{os.environ.get('GITHUB_REPOSITORY', 'Revanzzt/helm-eve')})"
KEEP_HOURS = 24


def fetch():
    req = urllib.request.Request(URL, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r), r.headers.get("Last-Modified") or ""


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    out = pathlib.Path(sys.argv[1])
    hours = out / "hours"
    hours.mkdir(parents=True, exist_ok=True)
    if "--fixture" in sys.argv:
        data, lm = json.loads(pathlib.Path(sys.argv[sys.argv.index("--fixture") + 1]).read_text()), ""
    else:
        data, lm = fetch()
    if not isinstance(data, list):
        sys.exit(f"Unexpected response: {str(data)[:200]}")
    # the hour this snapshot covers: CCP's Last-Modified if given, else now
    t = time.gmtime()
    if lm:
        try:
            t = time.strptime(lm, "%a, %d %b %Y %H:%M:%S GMT")
        except ValueError:
            pass
    stamp = time.strftime("%Y%m%d%H", t)
    snap = {str(x["system_id"]): [x.get("ship_kills", 0), x.get("pod_kills", 0), x.get("npc_kills", 0)] for x in data}
    (hours / f"{stamp}.json").write_text(json.dumps(snap, separators=(",", ":")))
    # keep the last 24 hours that we have
    files = sorted(hours.glob("*.json"))
    cutoff = time.strftime("%Y%m%d%H", time.gmtime(calendar.timegm(t) - (KEEP_HOURS - 1) * 3600))  # UTC, not local
    for f in files:
        if f.stem < cutoff:
            f.unlink()
    files = sorted(hours.glob("*.json"))
    tot = {}
    for f in files:
        for sid, (s, p, n) in json.loads(f.read_text()).items():
            a = tot.setdefault(sid, [0, 0, 0, 0, 0])
            a[0] += s
            a[1] += p
            a[2] += n
    last = json.loads(files[-1].read_text()) if files else {}
    for sid, (s, p, _n) in last.items():
        a = tot.setdefault(sid, [0, 0, 0, 0, 0])
        a[3], a[4] = s, p
    roll = {
        "updated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "hours": len(files),
        "from": files[0].stem if files else None,
        "to": files[-1].stem if files else None,
        "sys": tot,
    }
    (out / "kills24.json").write_text(json.dumps(roll, separators=(",", ":")))
    print(f"{stamp}: {len(snap)} systems this hour; {len(files)} hours summed, {len(tot)} systems")


if __name__ == "__main__":
    main()
