"""Test harness: serves the repository over HTTP and answers every ESI / EVE login call from a mock,
so tests are fast, repeatable and never touch CCP's servers.

Run:  pip install pytest playwright && playwright install chromium && pytest -q tests
"""
import base64, functools, http.server, json, pathlib, threading, time

import pytest
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
TYPES = json.loads((ROOT / "data" / "types.json").read_text())
BY_NAME = {v[0].lower(): int(k) for k, v in TYPES.items()}
HUB_STATION = {10000002: 60003760, 10000043: 60008494, 10000032: 60011866, 10000030: 60004588, 10000042: 60005686}
PRICE = {34: 5, 35: 10, 36: 60, 37: 150, 38: 800, 39: 1000, 40: 1700, 11399: 9000, 587: 500000, 621: 20e6, 2048: 350000, 1230: 20}


def jwt(scopes, cid=90001, name="Revan Heathen"):
    body = {"sub": f"CHARACTER:EVE:{cid}", "name": name, "scp": scopes, "iss": "https://login.eveonline.com",
            "aud": ["53ba382284204b99af18fd363125c154", "EVE Online"], "exp": int(time.time()) + 1200}
    return "h." + base64.urlsafe_b64encode(json.dumps(body).encode()).decode().rstrip("=") + ".s"


class MockEsi:
    """Answers ESI and SSO. Tests can change `.mode` and read `.calls`."""

    def __init__(self):
        self.calls = {}
        self.mode = {"token": "ok", "amarr_markup": 1.0}
        self.extra = {}  # path fragment -> response body, for test-specific endpoints
        self.waypoints = []  # (destination_id, clear_other_waypoints, add_to_beginning) per autopilot call
        self.sso_urls = []

    def count(self, k):
        self.calls[k] = self.calls.get(k, 0) + 1

    def __call__(self, route):
        req = route.request
        url = req.url.split("&user_agent=")[0].split("?user_agent=")[0]
        if url.startswith("http://127.0.0.1"):
            return route.continue_()
        hdr = {"content-type": "application/json", "access-control-allow-origin": "*", "x-pages": "1"}
        if "login.eveonline.com" in url:
            self.count("token" if "/token" in url else "revoke" if "/revoke" in url else "sso")
            if "/authorize" in url:
                self.sso_urls.append(req.url)
                return route.fulfill(status=200, body="<html>EVE login</html>", headers={"content-type": "text/html"})
            if "/revoke" in url:
                return route.fulfill(status=200, body="", headers=hdr)
            if self.mode["token"] == "net":
                return route.abort()
            if self.mode["token"] == "bad":
                return route.fulfill(status=400, body=json.dumps({"error": "invalid_grant"}), headers=hdr)
            time.sleep(0.2)
            return route.fulfill(status=200, headers=hdr, body=json.dumps(
                {"access_token": jwt(["esi-wallet.read_character_wallet.v1"]), "refresh_token": "RT2", "expires_in": 1199}))
        if "esi.evetech.net" not in url:
            return route.fulfill(status=404, body="")
        if "/wallet/transactions/" in url or "/wallet/journal/" in url:
            return route.fulfill(status=200, body="[]", headers=hdr)
        if "/wallet/" in url:
            return route.fulfill(status=200, body="1234567.89", headers=hdr)
        if "/ui/autopilot/waypoint/" in url:
            from urllib.parse import parse_qs, urlparse
            q = parse_qs(urlparse(req.url).query)
            self.waypoints.append((int(q["destination_id"][0]), q["clear_other_waypoints"][0], q["add_to_beginning"][0]))
            return route.fulfill(status=204, body="", headers={"access-control-allow-origin": "*"})
        for frag, body in self.extra.items():
            if frag in url:
                return route.fulfill(status=200, body=json.dumps(body), headers=hdr)
        body = []
        if "/route/" in url:
            self.count("route")
        elif "/characters/" in url and "/orders/" in url:
            body = []  # a character's own market orders: none unless a test sets esi.extra
        elif "/orders/" in url:
            self.count("orders")
            rg = int(url.split("/markets/")[1].split("/")[0])
            t = int(url.split("type_id=")[1].split("&")[0])
            p = PRICE.get(t, 100) * (self.mode["amarr_markup"] if rg == 10000043 else 1)
            body = [dict(order_id=t * 100 + i + rg % 97, is_buy_order=i % 2 == 0, price=round(p * (0.95 if i % 2 == 0 else 1.05), 2),
                         volume_remain=100000, min_volume=1, location_id=HUB_STATION.get(rg, 0), system_id=30000142, type_id=t,
                         issued="2026-12-01T00:00:00Z", duration=90, range="region") for i in range(4)] if rg in HUB_STATION else []
        elif "/history/" in url:
            body = [{"date": f"2026-11-{d:02d}", "average": 100, "highest": 105, "lowest": 95, "volume": 1000, "order_count": 50} for d in range(1, 29)]
        elif "/universe/types/" in url:
            i = int(url.split("/types/")[1].split("/")[0])
            v = TYPES.get(str(i))
            body = {"name": v[0] if v else "X", "group_id": v[1] if v else 1, "volume": v[5] if v else 1, "packaged_volume": v[5] if v else 1, "market_group_id": 1}
        elif "/universe/groups/" in url:
            body = {"name": "Group"}
        elif "/universe/ids/" in url:
            names = json.loads(req.post_data)
            body = {"inventory_types": [{"id": BY_NAME[n.lower()], "name": TYPES[str(BY_NAME[n.lower()])][0]} for n in names if n.lower() in BY_NAME]}
        elif "/universe/names/" in url:
            self.count("names")
            ids = json.loads(req.post_data)
            if len(ids) > 1000 or any(i == 1 for i in ids):  # ESI: max 1,000; any unknown ID fails the whole call
                return route.fulfill(status=404, body=json.dumps({"error": "Ensure all IDs are valid"}), headers=hdr)
            body = [{"id": i, "name": TYPES[str(i)][0], "category": "inventory_type"} if str(i) in TYPES else {"id": i, "name": f"Station {i}", "category": "station"} for i in ids]
        elif "/universe/planets/" in url:
            pid = int(url.split("/universe/planets/")[1].split("/")[0])
            body = {"planet_id": pid, "name": {40009077: "Jita I", 40009078: "Jita II"}.get(pid, f"Planet {pid}"), "system_id": 30000142, "type_id": 11}
        elif "/industry/systems/" in url:
            body = [{"solar_system_id": 30000142, "cost_indices": [{"activity": "manufacturing", "cost_index": 0.05}]}]
        elif "/markets/prices/" in url:
            body = [{"type_id": k, "adjusted_price": v, "average_price": v} for k, v in PRICE.items()]
        route.fulfill(status=200, body=json.dumps(body), headers=hdr)


@pytest.fixture(scope="session")
def base_url():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    handler = functools.partial(Quiet, directory=str(ROOT))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}/index.html"
    srv.shutdown()


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        yield b
        b.close()


@pytest.fixture
def esi():
    return MockEsi()


@pytest.fixture
def page(browser, esi):
    ctx = browser.new_context(viewport={"width": 1300, "height": 1100}, permissions=["clipboard-read", "clipboard-write"])
    pg = ctx.new_page()
    pg.errors, pg.csp = [], []
    pg.on("pageerror", lambda e: pg.errors.append(str(e)))
    pg.on("console", lambda m: pg.csp.append(m.text) if "Content Security Policy" in m.text else None)
    pg.route("**/*", esi)
    yield pg
    assert not pg.errors, f"page errors: {pg.errors}"
    assert not pg.csp, f"CSP violations: {pg.csp}"
    ctx.close()


def login(page, base_url, scopes, expired=False):
    """Seed a logged-in character straight into storage (the SSO redirect itself can't run against a mock)."""
    ch = {"90001": {"id": 90001, "name": "Revan Heathen", "access": jwt(scopes), "refresh": "RT1",
                    "exp": int(time.time() * 1000) + (-1000 if expired else 3600e3), "scopes": scopes}}
    page.goto(base_url)
    page.evaluate("c=>{localStorage.setItem('emt.chars',JSON.stringify(c));localStorage.setItem('emt.activeChar','90001')}", ch)
