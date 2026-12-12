"""End-to-end checks of the site against a mock ESI (see conftest.py). Every test also fails on any
page error or Content Security Policy violation (the `page` fixture checks both)."""
import base64, json, pathlib, subprocess, sys, time

from conftest import ROOT, login


def test_home_loads(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(800)
    assert "Take command of your EVE economy" in page.inner_text("#v-home")


def test_search_uses_static_index(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(800)
    page.fill("#q", "damage control")
    page.wait_for_timeout(200)
    first = page.inner_text("#dd button[role=option]")
    assert first.startswith("Damage Control II")
    assert page.get_attribute("#q", "aria-expanded") == "true"
    assert page.get_attribute("#q", "aria-activedescendant") == "ddo0"


def test_item_page_hauling_uses_local_star_map(page, base_url, esi):
    esi.mode["amarr_markup"] = 1.3
    page.goto(base_url + "#587")
    page.wait_for_timeout(3000)
    assert "Jita → Amarr, 11 jumps" in page.inner_text("#arb")
    page.select_option("#routeF", "secure")
    page.wait_for_timeout(800)
    assert "34" in page.inner_text("#haulT").split("\n")[0]
    assert esi.calls.get("route", 0) == 0, "ESI's retiring GET /route must not be called"


def test_structure_name_is_escaped(page, base_url):
    evil = '<img src=x onerror="window.__pwned=1">'
    page.goto(base_url)
    page.evaluate("e=>localStorage.setItem('emt.customHubs',JSON.stringify([{k:'s1',n:e,full:e,rn:'X',r:'S1',hr:10000002,s:1,sys:30000142,struct:true}]))", evil)
    page.goto(base_url + "#587")
    page.reload()
    page.wait_for_timeout(2500)
    assert page.evaluate("window.__pwned||0") == 0
    assert evil in page.inner_text("#hubT")


def test_appraisal_totals(page, base_url):
    page.goto(base_url + "#appraise")
    page.fill("#apIn", "Tritanium 1000\nFoobar Widget 3")
    page.click("#apGo")
    page.wait_for_timeout(2500)
    stats = page.inner_text("#apStats")
    assert "4,750 ISK" in stats  # 1,000 × best buy 4.75
    assert "Foobar Widget" in page.inner_text("#apBad")


def test_build_calculator_material_efficiency(page, base_url):
    page.goto(base_url + "#621")
    page.wait_for_timeout(2000)
    page.click("#buildBtn")
    page.wait_for_timeout(3000)
    mats = page.inner_text("#mfMatT")
    assert "486,000" in mats  # 540,000 Tritanium at ME 10
    assert "cost index" in page.inner_text("#mfStats")


def test_pi_customs_tax(page, base_url):
    page.goto(base_url + "#pi")
    page.wait_for_timeout(4000)
    page.click("#piTiers button[data-t='1']")
    page.wait_for_timeout(300)
    first = page.inner_text("#piT").split("\n")
    assert any("1,550" in line for line in first[:3])  # export 20×400×10% + import 3000×5×10%×50%


def test_buyback_check_ignores_settings_in_link(page, base_url):
    q = {"v": 1, "t": int(time.time() * 1000), "c": "Heathen's Inc", "k": "X", "cfg": {"rates": {"Ships": 150}}, "i": [[587, 1]], "p": 999999}
    s = base64.urlsafe_b64encode(json.dumps(q).encode()).decode().rstrip("=")
    page.goto(base_url + "#buyback/q/" + s)
    page.wait_for_timeout(2500)
    out = page.inner_text("#bvOut")
    assert "380,000 ISK" in out  # Rifter: buy 475,000 × 80% published rate, not 150%
    assert "the quote asks for more" in out
    assert "settings edited in the seller's browser" in out


def test_token_refresh_runs_once_and_only_rejection_logs_out(page, base_url, esi):
    login(page, base_url, ["esi-wallet.read_character_wallet.v1"], expired=True)
    page.goto(base_url + "#appraise")
    page.wait_for_timeout(500)
    esi.calls["token"] = 0
    expire = "()=>{const x=JSON.parse(localStorage.getItem('emt.chars'));x['90001'].exp=Date.now()-1000;localStorage.setItem('emt.chars',JSON.stringify(x))}"
    page.evaluate(expire)
    states = page.evaluate("async()=>(await Promise.allSettled([1,2,3,4,5,6].map(()=>tokenFor(activeChar())))).map(r=>r.status)")
    assert states == ["fulfilled"] * 6 and esi.calls["token"] == 1
    esi.mode["token"] = "net"
    page.evaluate(expire)
    msg = page.evaluate("async()=>{try{await tokenFor(activeChar());return 'ok'}catch(e){return e.message}}")
    assert "Couldn't refresh" in msg
    assert not page.evaluate("JSON.parse(localStorage.getItem('emt.chars'))['90001'].bad")
    esi.mode["token"] = "bad"
    msg = page.evaluate("async()=>{try{await tokenFor(activeChar());return 'ok'}catch(e){return e.message}}")
    assert "expired" in msg and page.evaluate("JSON.parse(localStorage.getItem('emt.chars'))['90001'].bad")


def test_logout_revokes_refresh_token(page, base_url, esi):
    login(page, base_url, ["esi-wallet.read_character_wallet.v1"])
    page.goto(base_url + "#pilot")
    page.reload()
    page.wait_for_timeout(1000)
    page.click("#plOut")
    page.wait_for_timeout(800)
    assert esi.calls.get("revoke", 0) == 1
    assert page.evaluate("JSON.parse(localStorage.getItem('emt.chars'))") == {}


def test_station_names_survive_a_bad_id_and_large_batches(page, base_url, esi):
    page.goto(base_url)
    page.wait_for_timeout(500)
    ids = list(range(60000001, 60001501)) + [1]
    page.evaluate("ids=>resolveLocs(ids)", ids)
    assert page.evaluate("[locNames.get(60000001),locNames.get(60001500)]") == ["Station 60000001", "Station 60001500"]
    assert esi.calls["names"] >= 3  # 1,000 + 501 split around the bad ID


def test_restore_skips_logins_and_unknown_keys(page, base_url):
    page.goto(base_url)
    backup = {"app": "heathen-eve-market-tracker", "version": 1, "saved": "2026-12-06",
              "data": {"emt.chars": json.dumps({"1": {"id": 1, "refresh": "stolen"}}), "emt.watch": json.dumps([{"id": 34, "n": "Tritanium"}]), "emt.evil": "1"}}
    page.click("#bkRestore")
    page.fill("#bkText", json.dumps(backup))
    page.click("#bkApply")
    page.wait_for_timeout(300)
    assert "2 unknown entries skipped" in page.inner_text("#bkMsg")
    assert page.evaluate("localStorage.getItem('emt.chars')") is None
    page.wait_for_timeout(1200)  # page reloads after restoring


def test_storage_full_is_reported(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(500)
    ok = page.evaluate("()=>{Storage.prototype.setItem=function(){throw new DOMException('full','QuotaExceededError')};return store.set('x',1)}")
    page.wait_for_timeout(100)
    assert ok is False
    assert "storage for the site is full" in page.inner_text("#err")


def test_offline_copy_builds_without_csp(tmp_path):
    out = tmp_path / "single.html"
    subprocess.run([sys.executable, str(ROOT / "tools" / "build_single.py"), str(out)], check=True, capture_output=True)
    html = out.read_text()
    assert "Content-Security-Policy" not in html
    assert '<script src="js/' not in html


def test_autopilot_destination_from_hub_table(page, base_url, esi):
    login(page, base_url, ["esi-ui.write_waypoint.v1"])
    page.goto(base_url + "#587")
    page.reload()
    page.wait_for_timeout(2500)
    page.click("#hubT tr:first-child .wpb")
    page.wait_for_timeout(600)
    assert esi.waypoints == [(60003760, "true", "false")]  # Jita 4-4, replacing the current route


def test_autopilot_sends_a_whole_route_in_order(page, base_url, esi):
    login(page, base_url, ["esi-ui.write_waypoint.v1"])
    page.goto(base_url + "#industry")
    page.reload()
    page.wait_for_timeout(800)
    page.evaluate("()=>{const b=document.createElement('button');b.id='t';document.body.append(b);return sendWaypoints([60003760,60008494,60011866],b,'a test route')}")
    assert esi.waypoints == [(60003760, "true", "false"), (60008494, "false", "false"), (60011866, "false", "false")]
    assert "Sent 3 waypoints" in page.inner_text("#t")


def test_autopilot_asks_for_permission_first(page, base_url, esi):
    login(page, base_url, ["esi-wallet.read_character_wallet.v1"])
    page.goto(base_url + "#587")
    page.reload()
    page.wait_for_timeout(2500)
    page.click("#hubT tr:first-child .wpb")
    page.wait_for_timeout(300)
    assert "needs one more permission" in page.inner_text("#err") and esi.waypoints == []
    page.click("#hubT tr:first-child .wpb")
    page.wait_for_timeout(1500)
    assert esi.sso_urls and "esi-ui.write_waypoint.v1" in esi.sso_urls[-1].replace("%2E", ".")


def test_colonies_show_planet_names(page, base_url, esi):
    now = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))
    esi.extra["/characters/90001/planets/40009077/"] = {"pins": [{"pin_id": 1, "type_id": 3060, "expiry_time": iso(now + 7200),
        "extractor_details": {"product_type_id": 2267, "cycle_time": 1800, "qty_per_cycle": 6000, "heads": [{}] * 8}}]}
    esi.extra["/characters/90001/planets/"] = [{"planet_id": 40009077, "solar_system_id": 30000142, "planet_type": "barren",
        "upgrade_level": 4, "num_pins": 9, "last_update": iso(now - 3600), "owner_id": 90001}]
    login(page, base_url, ["esi-planets.manage_planets.v1"])
    page.goto(base_url + "#pi")
    page.reload()
    page.click("#piModes button[data-m=col]")
    page.wait_for_timeout(3000)
    rows = page.inner_text("#pcT")
    assert "Jita I" in rows and "Planet 40009077" not in rows


def test_autopilot_from_order_book_and_haul(page, base_url, esi):
    esi.mode["amarr_markup"] = 1.3
    login(page, base_url, ["esi-ui.write_waypoint.v1"])
    page.goto(base_url + "#587")
    page.reload()
    page.wait_for_timeout(3000)
    page.click("#sellT tr:first-child .wpb")
    page.wait_for_timeout(500)
    assert esi.waypoints == [(60003760, "true", "false")]
    esi.waypoints.clear()
    page.click("#arb [data-wp]")  # "Route this haul": buy in Jita, then sell in Amarr
    page.wait_for_timeout(800)
    assert esi.waypoints == [(60003760, "true", "false"), (60008494, "false", "false")]


def test_ore_sale_route(page, base_url, esi):
    login(page, base_url, ["esi-ui.write_waypoint.v1"])
    page.goto(base_url + "#ore")
    page.reload()
    page.click("#orModes button[data-m=sell]")
    page.fill("#orIn", "Veldspar 100000\nScordite 50000")
    page.fill("#orSys", "Jita")
    page.click("#orGo")
    page.wait_for_timeout(9000)
    assert page.is_visible("#orWpRow")
    assert "Jita" in page.inner_text("#orWpTxt")
    page.click("#orWp")
    page.wait_for_timeout(1500)
    assert esi.waypoints and esi.waypoints[0][1] == "true"
    assert all(w[1] == "false" for w in esi.waypoints[1:])
    assert len({w[0] for w in esi.waypoints}) == len(esi.waypoints)  # each stop once


def test_pi_colony_button_targets_the_system(page, base_url, esi):
    now = time.time()
    iso = lambda t: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))
    esi.extra["/characters/90001/planets/40009077/"] = {"pins": []}
    esi.extra["/characters/90001/planets/"] = [{"planet_id": 40009077, "solar_system_id": 30000142, "planet_type": "barren",
        "upgrade_level": 4, "num_pins": 9, "last_update": iso(now - 3600), "owner_id": 90001}]
    login(page, base_url, ["esi-planets.manage_planets.v1"])
    page.goto(base_url + "#pi")
    page.reload()
    page.click("#piModes button[data-m=col]")
    page.wait_for_timeout(3000)
    assert page.get_attribute("#pcT .wpb", "data-wp") == "30000142"
    assert "Jita as your destination" in page.get_attribute("#pcT .wpb", "title")


# ---- order-book depth, buy-order minimums, fees (review findings) ----
BOOK = "[{price:150,volume_remain:10000,is_buy_order:true},{price:120,volume_remain:30000,is_buy_order:true},{price:100,volume_remain:60000,is_buy_order:true}]"


def test_walkbook_matches_the_review_example(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(300)
    w = page.evaluate(f"walkBook({BOOK}, 100000)")
    assert w["gross"] == 11_100_000 and w["units"] == 100000 and not w["short"]  # not 15m at the top price


def test_buy_orders_below_their_minimum_are_skipped(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(300)
    # hauling: a 200 ISK buy order wanting at least 5,000 units can't take our 1,000; the 150 ISK one can
    r = page.evaluate("""haul({s:[{price:100,volume_remain:1000}]},
        {b:[{price:200,volume_remain:9000,min_volume:5000,is_buy_order:true},{price:150,volume_remain:9000,min_volume:1,is_buy_order:true}]},
        1e9, 1, 0)""")
    assert r["units"] == 1000 and r["rev"] == 150000
    # ore seller walk and the shared walk follow the same rule
    w = page.evaluate("walkBuys([{price:200,volume_remain:9000,min_volume:5000},{price:150,volume_remain:9000,min_volume:1}], 1000, 0)")
    assert w["gross"] == 150000
    w = page.evaluate("walkBook([{price:200,volume_remain:9000,min_volume:5000,is_buy_order:true},{price:150,volume_remain:9000,is_buy_order:true}], 1000)")
    assert w["gross"] == 150000


def test_appraisal_walks_the_book_and_reports_gaps(page, base_url, esi):
    page.route("**/markets/10000002/orders/?*type_id=36*", lambda r: r.fulfill(status=400, body='{"error":"bad"}',
        headers={"content-type": "application/json", "access-control-allow-origin": "*"}))
    page.goto(base_url + "#appraise")
    page.fill("#apIn", "Tritanium 300000\nMexallon 10\n[Rifter, test]\n200mm AutoCannon II, Republic Fleet EMP S\n200mm AutoCannon II, Republic Fleet EMP S")
    page.click("#apGo")
    page.wait_for_timeout(4000)
    notes = page.inner_text("#apBad")
    assert "Tritanium 200,000 of 300,000" in notes  # two 100,000-unit buy orders
    assert "Couldn't get prices for 1 item type (Mexallon)" in notes
    assert "Republic Fleet EMP S in 2 modules" in notes
    assert "950,000" in page.inner_text("#apT")  # 200,000 × 4.75 that actually fills


def test_buyback_pauses_when_settings_fail_to_load(page, base_url):
    page.route("**/buyback.json", lambda r: r.fulfill(status=500, body="oops"))
    page.goto(base_url + "#buyback")
    page.wait_for_timeout(500)
    page.fill("#bbIn", "Rifter 1")
    page.click("#bbGo")
    page.wait_for_timeout(1500)
    assert "quotes are paused" in page.inner_text("#err")
    assert page.is_hidden("#bbOut")


def test_broker_fee_uses_each_hubs_owner_standings(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(500)
    bf = page.evaluate("""()=>{FS.fs=0;FS.cs=0;FS.br=5;FS.ov='';const a=HUBS.find(h=>h.k!==state.hub);HSTAND.set(a.k,{fs:5,cs:5});
        return [fees().bf, fees(a).bf]}""")
    assert round(bf[0] * 100, 2) == 1.5 and round(bf[1] * 100, 2) == 1.25  # 3% − 1.5% skills − 0.15% − 0.10%


def test_trading_profit_subtracts_journal_fees(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(300)
    s = page.evaluate("""()=>{const tx=[{type_id:34,is_buy:true,quantity:10,unit_price:100,date:'2026-12-01T10:00:00Z'},
        {type_id:34,is_buy:false,quantity:10,unit_price:200,date:'2026-12-02T10:00:00Z'}];
      const j=[{ref_type:'brokers_fee',amount:-50,date:'2026-12-01T09:00:00Z'},{ref_type:'transaction_tax',amount:-30,date:'2026-12-02T10:00:00Z'},
        {ref_type:'player_donation',amount:-999,date:'2026-12-02T10:00:00Z'}];
      const a=profitSeries(tx,0.05,j);return [a[a.length-1].run,a.fees]}""")
    assert s == [920, -80]  # 1,000 profit − 50 broker fee − 30 sales tax; donations ignored


# ---- scanner direction, fee floor, skills from ESI vs set by hand ----
def test_scanner_buys_at_buy_orders_and_sells_at_sell_orders(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(500)
    m = page.evaluate("()=>{FS.acc=5;FS.br=5;FS.fs=0;FS.cs=0;FS.ov='';return netMargin(100,120)}")
    # buy order at 100 (+1.5% broker), sell order at 120 (−1.5% broker −3.375% tax)
    assert abs(m["net"] - (120 * (1 - 0.015 - 0.075 * 0.45) - 101.5)) < 1e-9
    page.goto(base_url + "#scan")
    page.click("#scModes [data-m=station]")
    assert "Your buy order" in page.inner_text("#scStation thead")


def test_npc_broker_fee_never_below_one_percent(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(500)
    assert page.evaluate("()=>{FS.br=5;FS.fs=10;FS.cs=10;FS.ov='';FS.man=false;return fees().bf}") == 0.01


def test_skills_from_esi_unless_set_by_hand(page, base_url, esi):
    esi.extra["/skills/"] = {"skills": [{"skill_id": 16622, "trained_skill_level": 5, "active_skill_level": 5},
                                        {"skill_id": 3446, "trained_skill_level": 3, "active_skill_level": 3}]}
    login(page, base_url, ["esi-skills.read_skills.v1"])
    page.reload()
    page.locator("#fSrc", has_text="From Revan").wait_for(timeout=5000)
    assert page.input_value("#fAcc") == "5" and page.input_value("#fBr") == "3"
    page.select_option("#fBr", "5")
    assert "Your own values" in page.inner_text("#fSrc")
    page.evaluate("syncPilot()")
    page.wait_for_timeout(800)
    assert page.input_value("#fBr") == "5"  # a sync keeps the user's own value
    page.click("#fUseApi")
    assert page.input_value("#fBr") == "3" and "From Revan" in page.inner_text("#fSrc")


def test_fee_source_without_login(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(500)
    assert "Log in under My pilot" in page.inner_text("#fSrc")


# ---- Mining tab ----
def test_mining_yield_maths(page, base_url):
    page.goto(base_url + "#mine")
    page.wait_for_timeout(400)
    r = page.evaluate("""()=>{
      const out={};
      out.rate=mnRate({amt:100,cyc:60,k:2});                       // 200 m³/min
      Object.assign(MN,{up:85,boost:0,hold:0,trip:0}); out.plain=mnHour(200,true);
      Object.assign(MN,{boost:20}); out.boost=mnHour(200,true); out.unboosted=mnHour(200,false);
      Object.assign(MN,{boost:0,up:100,hold:10000,trip:5}); out.trips=mnHour(200,false);
      return out}""")
    assert r["rate"] == 200
    assert abs(r["plain"] - 200 * 60 * 0.85) < 1e-6
    assert abs(r["boost"] - 200 / 0.8 * 60 * 0.85) < 1e-6 and abs(r["unboosted"] - r["plain"]) < 1e-6
    assert abs(r["trips"] - 200 * 60 * 50 / 55) < 1e-6  # 50 min to fill 10,000 m³, then a 5 min trip


def test_mining_picks_base_ores_unless_variants_asked(page, base_url):
    page.goto(base_url + "#mine")
    names = page.evaluate("""async()=>{await sdeReady();const n=(k,v)=>mnOres(k,v).map(x=>x.n);
      return {ore:n('ore',false),oreV:n('ore',true),moon:n('moon',false),ice:n('ice',false)}}""")
    assert "Veldspar" in names["ore"] and "Veldspar II-Grade" not in names["ore"]
    assert "Veldspar II-Grade" in names["oreV"]
    assert "Cobaltite" in names["moon"] and "Copious Cobaltite" not in names["moon"]
    assert "Blue Ice" in names["ice"] and "Blue Ice IV-Grade" not in names["ice"]
    assert not any(n.lower().startswith(("compressed", "batch compressed")) for v in names.values() for n in v)


def test_mining_prices_ores_and_compares_a_booster(page, base_url, esi):
    page.goto(base_url + "#mine")
    page.wait_for_timeout(400)
    page.fill("#mnMiners tr:first-child [data-f=amt]", "100")
    page.fill("#mnMiners tr:first-child [data-f=cyc]", "60")
    page.click("#mnAdd")
    page.fill("#mnMiners tr:last-child [data-f=amt]", "100")
    page.fill("#mnMiners tr:last-child [data-f=cyc]", "60")
    page.fill("#mnUp", "100")
    page.click("#mnGo")
    page.locator("#mnMsg", has_text="ores priced").wait_for(timeout=20000)
    row = page.locator("#mnT tr", has=page.locator("a", has_text="Veldspar")).first
    cells = row.locator("td").all_inner_texts()
    # mock buy orders are 95% of the item's price: Veldspar 20 → 19 ISK a unit; at 0.1 m³ that's 190 ISK/m³,
    # less 4.2% sales tax (Accounting IV). Compressed Veldspar has the default 100 → 95 a unit, per raw unit's m³.
    st = 0.075 * (1 - 0.11 * 4)
    num = lambda c: int(c.replace(",", ""))
    assert num(cells[4]) == round(190 * (1 - st))
    assert num(cells[5]) == round(950 * (1 - st))
    assert cells[1] == "Compressed" and num(cells[2]) == num(cells[5])
    assert num(cells[6]) < num(cells[4])  # refined Tritanium at 4.75 ISK is worth less here
    # two miners at 200 m³/min plus the default critical successes (1% × 200% = +2%), 100% uptime → 24,480 m³/h
    assert "24,480" in page.inner_text("#mnStats")
    assert "Enter the boost" in page.inner_text("#mnCmp")
    page.fill("#mnBoost", "50")  # halves the cycle: the booster adds as much as both miners mine
    page.select_option("#mnPick", label=page.locator("#mnPick option", has_text="Veldspar —").first.inner_text())
    t = page.inner_text("#mnCmp")
    assert "The booster earns more" in t and "Veldspar" in t


# ---- scanner: spreads that can't be traded (the Large Skill Injector at Rens) ----
def _injector(esi):
    o = lambda i, buy, price, q: dict(order_id=9000 + i, is_buy_order=buy, price=price, volume_remain=q, min_volume=1,
                                      location_id=60003760, system_id=30000142, type_id=40520,
                                      issued="2026-12-01T00:00:00Z", duration=90, range="region")
    esi.extra["orders/?order_type=all&type_id=40520"] = [o(1, True, 775600, 4), o(2, True, 758300, 1),
                                                         o(3, False, 748.9e6, 13), o(4, False, 753e6, 1)]
    esi.extra["history/?type_id=40520"] = [{"date": f"2026-11-{d:02d}", "average": 750e6, "highest": 760e6,
                                            "lowest": 740e6, "volume": 27, "order_count": 40} for d in range(1, 29)]


def test_scanner_hides_spreads_that_wont_fill(page, base_url, esi):
    _injector(esi)
    page.goto(base_url + "#scan")
    page.click("#scModes [data-m=station]")
    page.select_option("#scSet", "custom")
    page.fill("#scCustom", "Large Skill Injector\nMerlin")  # Merlin: mock orders and history agree
    page.fill("#scPct", "0")
    page.click("#scGo")
    page.locator("#scMsg", has_text="Scanned 2 items").wait_for(timeout=10000)
    assert "Large Skill Injector" not in page.inner_text("#scT")
    assert "1 item has a buy or sell order priced far from any recent trade" in page.inner_text("#scOddMsg")
    page.check("#scOdd")
    row = page.locator("#scT tr", has_text="Large Skill Injector")
    assert "nobody will sell into it" in row.locator(".warnc").get_attribute("title")


def test_depth_chart_centres_on_recent_trades_when_the_gap_is_huge(page, base_url, esi):
    _injector(esi)
    page.goto(base_url + "#40520")
    t = page.locator("#depth text").filter(has_text="recent trades")
    t.wait_for(state="attached", timeout=10000)
    assert t.text_content() == "recent trades 750m"


# ---- scanner: hub to hub (buy now from sell orders, haul, sell now into buy orders) ----
def test_scanner_hub_to_hub_buys_from_sell_orders_and_sells_into_buy_orders(page, base_url, esi):
    esi.mode["amarr_markup"] = 1.5  # Amarr prices 50% above every other hub
    page.goto(base_url + "#scan")
    page.click("#scModes [data-m=haul]")
    page.select_option("#scSet", "custom")
    page.fill("#scCustom", "Merlin")
    page.fill("#scCargo", "")  # no cargo limit
    page.fill("#scMinP", "0")
    page.fill("#scPct", "0")
    page.click("#scGo")
    page.locator("#scMsg", has_text="Checked 1 items").wait_for(timeout=10000)
    cells = page.locator("#scHT tr").first.locator("td").all_inner_texts()
    # mock books: sell orders at 105, buy orders at 95 (×1.5 in Amarr = 142.5), 2 × 100,000 units each side
    st = 0.075 * (1 - 0.11 * 4)
    assert cells[1] == "Amarr" or cells[3] == "Amarr"
    assert cells[3] == "Amarr" and cells[1] != "Amarr"  # buy cheap elsewhere, sell into Amarr's buy orders
    assert cells[2] == "105" and cells[5].startswith("200,000")
    profit = 200000 * (142.5 * (1 - st) - 105)
    assert cells[7] == "+" + page.evaluate("short", profit)
    # station trading keeps the place-orders maths, under clearer column names
    page.click("#scModes [data-m=station]")
    assert "Your buy order" in page.inner_text("#scStation thead") and page.is_hidden("#scHaul")


def test_mining_hold_fill_time_and_countdown(page, base_url):
    page.goto(base_url + "#mine")
    page.wait_for_timeout(400)
    r = page.evaluate("""()=>{Object.assign(MN,{up:100,boost:0});const m={amt:100,cyc:60,k:2,hold:12000};
      const a=mnFill(m); MN.boost=20; const b=mnFill(m); MN.boost=0; return [a,b]}""")
    assert r == [60, 48]  # 12,000 m³ at 200 m³/min; a 20% shorter cycle mines 250 m³/min
    # a real countdown: a 5 m³ hold at 200 m³/min is full in 1.5 s, then it alerts
    page.evaluate("()=>{window.__full=[];attention=(n,f)=>window.__full.push(f)}")
    page.fill("#mnUp", "100")
    page.fill("#mnMiners tr:first-child [data-f=n]", "Obi")
    page.fill("#mnMiners tr:first-child [data-f=amt]", "100")
    page.fill("#mnMiners tr:first-child [data-f=cyc]", "60")
    page.fill("#mnMiners tr:first-child [data-f=hold]", "5")
    assert page.inner_text("#mnMiners tr:first-child [data-fill]") == "1 min"
    page.click("#mnMiners tr:first-child [data-start]")
    assert page.inner_text("#mnMiners tr:first-child [data-left]") in ("0:01", "0:02")
    page.locator("#mnMiners tr:first-child [data-left]", has_text="Full").wait_for(timeout=5000)
    assert page.evaluate("window.__full") == ["Obi: hold full"]
    assert page.inner_text("#mnMiners tr:first-child [data-stop]") == "Restart"


def test_mining_trend_compares_last_week_with_the_weeks_before(page, base_url):
    page.goto(base_url + "#mine")
    t = page.evaluate("()=>[mnTrend(Array(23).fill(100).concat(Array(7).fill(110))), mnTrend([1,2,3])]")
    assert abs(t[0] - 0.10) < 1e-9 and t[1] is None


def test_mining_ledger_check(page, base_url, esi):
    esi.extra["/mining/"] = [
        {"date": "2026-11-20", "quantity": 6000, "solar_system_id": 30002510, "type_id": 1228},
        {"date": "2026-11-21", "quantity": 4000, "solar_system_id": 30002510, "type_id": 1228},
    ]  # 10,000 Scordite (0.15 m³) = 1,500 m³ over 2 days
    login(page, base_url, ["esi-industry.read_character_mining.v1"])
    page.goto(base_url + "#mine")
    page.wait_for_timeout(500)
    page.click("#mnGo")
    page.locator("#mnMsg", has_text="ores priced").wait_for(timeout=20000)
    page.click("#mnLedGo")
    page.locator("#mnLedMsg", has_text="valued at").wait_for(timeout=10000)
    cells = page.locator("#mnLed tr").first.locator("td").all_inner_texts()
    assert cells[0] == "Revan Heathen" and cells[1] == "1,500" and cells[2] == "2" and cells[3] == "750"
    assert cells[7] == "Scordite"
    assert cells[8].startswith("+") and "on " in cells[8]  # a better ore than Scordite is on the list


def test_mining_critical_successes_add_chance_times_bonus(page, base_url):
    page.goto(base_url + "#mine")
    r = page.evaluate("()=>[mnRate({amt:100,cyc:60,k:2}), mnRate({amt:100,cyc:60,k:2,cc:1.5,cb:250})]")
    assert r[0] == 200 and abs(r[1] - 207.5) < 1e-9  # max skills: 1.5% × 250% = 3.75% more ore on average
    assert page.input_value("#mnMiners tr:first-child [data-f=cc]") == "1"
    assert page.input_value("#mnMiners tr:first-child [data-f=cb]") == "200"


# ---- route danger ----
def _mid_system(page, a=30000142, b=30002187):
    return page.evaluate(f"async()=>{{await brMap();const p=brPath({a},{b},true);return [p[Math.floor(p.length/2)], BR.map.sys[p[Math.floor(p.length/2)]][0], p.length-1]}}")


def test_route_danger_flags_kills_and_low_sec(page, base_url, esi):
    page.goto(base_url)
    mid, name, j = _mid_system(page)
    assert j > 5
    esi.extra["/universe/system_kills/"] = [{"system_id": mid, "ship_kills": 5, "pod_kills": 1, "npc_kills": 40}]
    r = page.evaluate("()=>routeRisk(30000142,30002187,'secure',1e6)")
    assert r["lvl"] == "hot" and r["txt"] == f"6 kills in {name}" and r["kills"] == 6  # NPC kills don't count
    t = page.evaluate("()=>routeRisk(30000142,30002813,'shortest',1e6)")  # Tama is 0.3 low-sec
    assert t["lvl"] == "low" and t["txt"].startswith("Low-sec")


def test_route_danger_counts_less_when_the_cargo_is_cheap(page, base_url, esi):
    page.goto(base_url)
    mid, name, _ = _mid_system(page)
    esi.extra["/universe/system_kills/"] = [{"system_id": mid, "ship_kills": 2, "pod_kills": 0, "npc_kills": 0}]
    cheap = page.evaluate("()=>routeRisk(30000142,30002187,'secure',5e7)")
    rich = page.evaluate("()=>routeRisk(30000142,30002187,'secure',2e9)")
    assert cheap["lvl"] == "some" and rich["lvl"] == "hot" and "worth a gank" in rich["why"]


def test_hub_to_hub_scanner_shows_route_danger(page, base_url, esi):
    esi.mode["amarr_markup"] = 1.5
    page.goto(base_url + "#scan")
    mid, name, _ = _mid_system(page)
    esi.extra["/universe/system_kills/"] = [{"system_id": mid, "ship_kills": 9, "pod_kills": 3, "npc_kills": 0}]
    page.click("#scModes [data-m=haul]")
    page.select_option("#scSet", "custom")
    page.fill("#scCustom", "Merlin")
    page.fill("#scMinP", "0")
    page.fill("#scPct", "0")
    page.select_option("#scRoute", "secure")
    page.click("#scGo")
    page.locator("#scMsg", has_text="Checked 1 items").wait_for(timeout=10000)
    row = page.locator("#scHT tr").first
    assert row.locator("td").nth(1).inner_text() == "Jita"  # equal mock prices everywhere but Amarr: first hub wins
    assert row.locator(".risk").inner_text() == f"12 kills in {name}"


# ---- home: command center ----
def test_home_command_center(page, base_url, esi):
    esi.extra["/industry/jobs/"] = [{
        "job_id": 77, "activity_id": 1, "blueprint_type_id": 950, "product_type_id": 603, "runs": 5,
        "status": "active", "end_date": "2026-01-01T00:00:00Z", "start_date": "2025-12-31T00:00:00Z",
        "facility_id": 60003760, "station_id": 60003760, "installer_id": 90001, "duration": 3600,
        "blueprint_id": 1, "blueprint_location_id": 60003760, "output_location_id": 60003760}]
    login(page, base_url, ["esi-wallet.read_character_wallet.v1", "esi-industry.read_character_jobs.v1"])
    page.evaluate("""()=>localStorage.setItem('emt.mining', JSON.stringify({miners:[
      {uid:'a',n:'Revan Heathen',amt:100,cyc:60,k:2,hold:5000,end:Date.now()+600e3}]}))""")
    page.goto(base_url + "#")
    page.reload()
    page.locator("#dashMsg", has_text="Updated").wait_for(timeout=15000)
    assert page.is_visible("#dash")
    stats = page.inner_text("#dashStats")
    assert "1.23m" in stats and "ISK in wallets" in stats
    act = page.inner_text("#dashAct")
    assert "Revan Heathen: 1 industry job ready to deliver" in act
    assert "Revan Heathen: ore hold full in 10 min" in act
    card = page.inner_text("#dashChars")
    assert "1 ready" in card and "1.23m ISK" in card and "no permission" in card  # PI and orders not granted


def test_home_has_no_command_center_for_guests(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(500)
    assert page.is_hidden("#dash")


# ---- Data panel buttons say what they did ----
def test_rebuild_index_shows_progress_and_result(page, base_url):
    page.goto(base_url)
    page.locator("#idxNote", has_text="static data").wait_for(timeout=10000)
    page.click("#idxRebuild")
    assert page.inner_text("#idxRebuild") == "Rebuilding…" and page.is_disabled("#idxRebuild")
    page.locator("#idxNote", has_text="Rebuilt just now").wait_for(timeout=10000)
    assert page.inner_text("#idxRebuild") == "Rebuild item index" and page.is_enabled("#idxRebuild")
    note = page.inner_text("#idxNote")
    assert "Rebuilt just now" in note and "game data of" in note and "market items" in note


def test_clear_recorded_prices_is_disabled_when_empty_and_reports_what_it_cleared(page, base_url):
    page.goto(base_url)
    page.wait_for_timeout(500)
    assert page.is_disabled("#snapClear") and page.inner_text("#snapClear") == "No recorded prices"
    page.evaluate("""()=>{localStorage.setItem('emt.snap.jita.34', JSON.stringify([[1,5,4],[2,5,4],[3,6,4]]));
                         localStorage.setItem('emt.snap.amarr.34', JSON.stringify([[1,5,4]]))}""")
    page.reload()
    page.wait_for_timeout(500)
    assert page.is_enabled("#snapClear")
    page.click("#snapClear")
    assert page.inner_text("#snapClear") == "Click again to clear"
    page.click("#snapClear")
    assert "Cleared 4 recorded prices for 2 item–hub pairs" in page.inner_text("#snapNote")
    assert page.is_disabled("#snapClear")


# ---- refining: one level per ore processing skill, from the character unless set by hand ----
ORESKILL = {"1230": 60377, "1228": 60377, "62516": 60377, "20": 60378}  # Veldspar/Scordite: Simple; Kernite: Coherent


def _oreskill(page):
    page.route("**/data/oreskill.json", lambda r: r.fulfill(status=200, body=__import__("json").dumps(ORESKILL),
                                                             headers={"content-type": "application/json"}))


def test_refining_uses_each_ores_own_processing_skill(page, base_url):
    _oreskill(page)
    page.goto(base_url + "#ore")
    page.click("#refset summary")
    page.locator("#rsPs select[data-ps='60377']").wait_for(timeout=10000)
    assert page.is_hidden("#rsOp")  # the catch-all ore setting gives way to the per-family ones
    page.select_option("#rsFac", "npc")
    page.select_option("#rsR", "5"); page.select_option("#rsRe", "5"); page.select_option("#rsImp", "0")
    page.fill("#rsTax", "0")
    page.select_option("#rsPs select[data-ps='60377']", "5")
    page.select_option("#rsPs select[data-ps='60378']", "2")
    y = page.evaluate("()=>[netYield('ore', oreInfo('Veldspar').sk), netYield('ore', oreInfo('Kernite').sk)]")
    assert abs(y[0] - 0.5 * 1.15 * 1.10 * 1.10) < 1e-9 and abs(y[1] - 0.5 * 1.15 * 1.10 * 1.04) < 1e-9
    assert "Your own skill levels" in page.inner_text("#rsSrc") or "Log in" in page.inner_text("#rsSrc")


def test_refining_skills_come_from_the_character_unless_set_by_hand(page, base_url, esi):
    _oreskill(page)
    esi.extra["/skills/"] = {"skills": [
        {"skill_id": 3385, "trained_skill_level": 4, "active_skill_level": 4},
        {"skill_id": 3389, "trained_skill_level": 3, "active_skill_level": 3},
        {"skill_id": 60377, "trained_skill_level": 5, "active_skill_level": 5},
        {"skill_id": 60378, "trained_skill_level": 1, "active_skill_level": 1}]}
    login(page, base_url, ["esi-skills.read_skills.v1"])
    page.goto(base_url + "#ore")
    page.reload()
    page.click("#refset summary")
    page.locator("#rsSrc", has_text="Skills from Revan").wait_for(timeout=10000)
    assert page.input_value("#rsR") == "4" and page.input_value("#rsRe") == "3"
    assert page.input_value("#rsPs select[data-ps='60377']") == "5"
    assert page.input_value("#rsPs select[data-ps='60378']") == "1"
    page.select_option("#rsPs select[data-ps='60378']", "4")
    assert "Your own skill levels" in page.inner_text("#rsSrc")
    page.evaluate("syncPilot()")
    page.wait_for_timeout(800)
    assert page.input_value("#rsPs select[data-ps='60378']") == "4"  # a sync keeps the user's own level
    page.click("#rsUseApi")
    assert page.input_value("#rsPs select[data-ps='60378']") == "1" and "Skills from Revan" in page.inner_text("#rsSrc")


def test_training_value_counts_only_where_refining_wins(page, base_url):
    _oreskill(page)
    page.goto(base_url + "#ore")
    page.click("#refset summary")
    page.locator("#rsPs select[data-ps='60377']").wait_for(timeout=10000)
    html = page.evaluate("""()=>{Object.assign(RS,{r:5,re:5,ps:{60377:4,60378:4}});
      const row=(n,s,r)=>({o:{base:n},s:{net:s},r:{net:r},inf:oreInfo(n)});
      return orTrain([row('Veldspar',100,120), row('Scordite',100,99), row('Kernite',100,50)])}""")
    # Simple Ore Processing IV→V: ×1.10/1.08. Veldspar refines anyway: +120×0.0185 = 2.22;
    # Scordite flips from selling (100) to refining (99×1.0185 = 100.83): +0.83. Kernite (Coherent) stays sold.
    assert "Simple Ore Processing" in html and "makes refining Scordite better than selling" in html
    gain = page.evaluate("""()=>{const row=(n,s,r)=>({o:{base:n},s:{net:s},r:{net:r},inf:oreInfo(n)});
      const rows=[row('Veldspar',100,120),row('Scordite',100,99),row('Kernite',100,50)];
      const f=1.10/1.08; return rows.reduce((a,x)=>a+Math.max(x.s.net, x.inf.sk===60377? x.r.net*f : x.r.net),0)
        - rows.reduce((a,x)=>a+Math.max(x.s.net,x.r.net),0)}""")
    assert abs(gain - (120 * (1.10 / 1.08 - 1) + (99 * 1.10 / 1.08 - 100))) < 1e-9
    assert "Coherent Ore Processing" in html and "you’d sell these ores anyway" in html
    assert "Reprocessing" in html and "trained" in html  # Reprocessing V: nothing left to train


# ---- item page: buy now, sell now is the headline, placing orders is the alternative (Caracal at Rens) ----
def test_item_page_shows_buy_now_sell_now_as_a_loss_at_one_station(page, base_url, esi):
    o = lambda i, buy, price: dict(order_id=7000 + i, is_buy_order=buy, price=price, volume_remain=5, min_volume=1,
                                   location_id=60004588, system_id=30002510, type_id=621,
                                   issued="2026-12-01T00:00:00Z", duration=90, range="region")
    esi.extra["orders/?order_type=all&type_id=621"] = [o(1, False, 8250000), o(2, True, 5485000)]
    page.goto(base_url)
    page.evaluate("()=>{state.hub='rens';store.set('hub','rens');state.scope='station'}")
    page.goto(base_url + "#621")
    page.locator("#stats .stat", has_text="Buy now, sell now").wait_for(timeout=10000)
    st = 0.075 * (1 - 0.11 * 4)  # Accounting IV
    loss = 5485000 * (1 - st) - 8250000  # about −3.0m: the 2,765,000 gap plus sales tax
    box = page.locator("#stats .stat", has_text="Buy now, sell now")
    assert box.locator("b").inner_text() == page.evaluate("short", loss) + " ISK"
    assert "neg" in box.get_attribute("class")
    assert "If you place orders instead" in box.inner_text()
    rens = page.locator("#hubT tr", has_text="Rens")
    assert rens.locator("td").nth(6).inner_text() == page.evaluate("short", loss)


def test_with_orders_column_ignores_a_lowball_bid(page, base_url, esi):
    o = lambda i, buy, price, loc, sysid: dict(order_id=7100 + i, is_buy_order=buy, price=price, volume_remain=5, min_volume=1,
                                   location_id=loc, system_id=sysid, type_id=621,
                                   issued="2026-12-01T00:00:00Z", duration=90, range="region")
    # Hek (Metropolis): sell orders at 10.25m, a lowball buy order at 11,970 ISK
    esi.extra["10000042/orders/?order_type=all&type_id=621"] = [o(1, False, 10250000, 60005686, 30002053), o(2, True, 11970, 60005686, 30002053)]
    page.goto(base_url + "#621")
    hek = page.locator("#hubT tr", has_text="Hek")
    hek.locator("td", has_text="won't fill").wait_for(timeout=10000)
    assert "78" not in hek.locator("td").nth(7).inner_text()


# ---- Intel: nearby kills ----
def _k24(page, body, status=200):
    page.route("https://raw.githubusercontent.com/Revanzzt/helm-eve/kills-data/kills24.json",
               lambda r: r.fulfill(status=status, body=__import__("json").dumps(body), headers={"content-type": "application/json",
                                                                                              "access-control-allow-origin": "*"}))


def test_intel_lists_systems_within_range_with_24h_kills(page, base_url):
    page.goto(base_url + "#intel")
    near = page.evaluate("async()=>{await brMap();const d=bfs(30002510,false);const n=[...d].filter(([,j])=>j===1).map(([s])=>s);"
                         "return {n1:n, in5:[...d].filter(([,j])=>j<=5).length, far:[...d].find(([,j])=>j===6)[0]}}")
    one = near["n1"][0]
    _k24(page, {"hours": 24, "to": "2026121014", "sys": {
        "30002510": [3, 1, 40, 1, 0], str(one): [12, 4, 0, 2, 1], str(near["far"]): [99, 99, 0, 0, 0]}})
    page.goto(base_url + "#intel")
    page.fill("#inSys", "rens")
    page.select_option("#inR", "5")
    page.check("#inLow")
    page.click("#inGo")
    page.locator("#inMsg", has_text="systems within 5 jumps of Rens").wait_for(timeout=10000)
    assert f"Kills over the last 24 hours" in page.inner_text("#inMsg")
    assert page.locator("#inT tr").count() == near["in5"]  # every system within 5 jumps, nothing further
    first = page.locator("#inT tr").first.locator("td").all_inner_texts()
    assert first[3] == "1" and first[4] == "16" and first[5] == "12" and first[6] == "4" and first[8] == "3"
    assert "inhot" in page.locator("#inT tr").first.get_attribute("class")
    rens = page.locator("#inT tr.cur").locator("td").all_inner_texts()
    assert rens[0].startswith("Rens") and rens[3] == "0" and rens[4] == "4" and rens[7] == "40"


def test_intel_falls_back_to_ccps_last_hour(page, base_url, esi):
    _k24(page, {}, status=404)
    esi.extra["/universe/system_kills/"] = [{"system_id": 30002510, "ship_kills": 2, "pod_kills": 1, "npc_kills": 7}]
    page.goto(base_url + "#intel")
    page.fill("#inSys", "Rens")
    page.select_option("#inR", "1")
    page.click("#inGo")
    page.locator("#inMsg", has_text="last hour only").wait_for(timeout=10000)
    rens = page.locator("#inT tr.cur").locator("td").all_inner_texts()
    assert rens[4] == "3" and rens[7] == "7" and rens[8] == "3"


def test_intel_unknown_system(page, base_url):
    page.goto(base_url + "#intel")
    page.fill("#inSys", "Nowhereville")
    page.click("#inGo")
    page.locator("#inMsg", has_text="No system called").wait_for(timeout=10000)


# ---- review fixes ----
def test_logging_in_does_not_download_the_item_data(page, base_url, esi):
    _oreskill(page)
    esi.extra["/skills/"] = {"skills": [{"skill_id": 3385, "trained_skill_level": 4, "active_skill_level": 4},
                                        {"skill_id": 60377, "trained_skill_level": 5, "active_skill_level": 5}]}
    login(page, base_url, ["esi-skills.read_skills.v1"])
    seen = []
    page.on("request", lambda r: seen.append(r.url) if "/data/" in r.url else None)
    page.reload()
    page.wait_for_timeout(2500)
    assert not any(u.endswith(("/types.json", "/typematerials.json", "/groups.json")) for u in seen)
    # the character's processing skills still land on the right ore family once the data is loaded
    page.goto(base_url + "#ore")
    page.click("#refset summary")
    page.locator("#rsPs select[data-ps='60377']").wait_for(timeout=10000)
    assert page.input_value("#rsPs select[data-ps='60377']") == "5"
    assert page.input_value("#rsPs select[data-ps='60378']") == "0"  # not trained
    assert page.input_value("#rsR") == "4"


def test_tables_sort_from_the_keyboard(page, base_url):
    _k24(page, {"hours": 24, "to": "2026121014", "sys": {"30002510": [9, 0, 0, 0, 0]}})
    page.goto(base_url + "#intel")
    page.fill("#inSys", "Rens")
    page.select_option("#inR", "2")
    page.click("#inGo")
    page.locator("#inMsg", has_text="systems within").wait_for(timeout=10000)
    btn = page.locator("#v-intel th[data-k=j] button")
    btn.focus()
    page.keyboard.press("Enter")
    assert page.get_attribute("#v-intel th[data-k=j]", "aria-sort") == "ascending"
    assert page.locator("#inT tr").first.locator("td").nth(3).inner_text() == "0"
    page.keyboard.press(" ")
    assert page.get_attribute("#v-intel th[data-k=j]", "aria-sort") == "descending"
    assert page.locator("#inT tr").first.locator("td").nth(3).inner_text() == "2"


def test_command_center_recovers_from_a_failed_refresh(page, base_url, esi):
    login(page, base_url, ["esi-wallet.read_character_wallet.v1"])
    page.goto(base_url + "#")
    page.reload()
    page.locator("#dashMsg", has_text="Updated").wait_for(timeout=15000)
    # a loader that throws straight away is skipped, and the refresh still finishes
    page.evaluate("()=>{window.__lj=loadJobs; loadJobs=()=>{throw new Error('boom')}}")
    page.click("#dashRef")
    page.locator("#dashMsg", has_text="Updated just now").wait_for(timeout=15000)
    page.evaluate("()=>{loadJobs=window.__lj}")
    # an unexpected failure mid-refresh used to leave it stuck on "Updating…" for good
    page.evaluate("()=>{window.__pool=pool; pool=async()=>{throw new Error('boom')}}")
    page.click("#dashRef")
    page.locator("#dashMsg", has_text="Couldn’t update everything").wait_for(timeout=10000)
    assert page.evaluate("DASH.busy") is False
    page.evaluate("()=>{pool=window.__pool}")
    page.click("#dashRef")  # not stuck: it refreshes again
    page.locator("#dashMsg", has_text="Updated just now").wait_for(timeout=15000)


def test_kill_recorder_keeps_the_right_hours_outside_utc(tmp_path):
    import json, os, subprocess, sys, time
    hours = tmp_path / "hours"
    hours.mkdir()
    now = time.time()
    for h, name in [(20, "keep"), (30, "drop")]:
        (hours / (time.strftime("%Y%m%d%H", time.gmtime(now - h * 3600)) + ".json")).write_text(json.dumps({"30002510": [1, 0, 0]}))
    fx = tmp_path / "fx.json"
    fx.write_text(json.dumps([{"system_id": 30002510, "ship_kills": 2, "pod_kills": 0, "npc_kills": 0}]))
    env = dict(os.environ, TZ="America/New_York")  # local time 5 hours behind UTC
    subprocess.run([sys.executable, "tools/kills.py", str(tmp_path), "--fixture", str(fx)], check=True, env=env,
                   cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    roll = json.loads((tmp_path / "kills24.json").read_text())
    assert roll["hours"] == 2 and roll["sys"]["30002510"][0] == 3  # this hour + the 20-hour-old one


def test_intel_suggests_system_names(page, base_url):
    page.goto(base_url + "#intel")
    page.fill("#inSys", "")
    page.type("#inSys", "ren")
    page.locator("#inSysL option").first.wait_for(state="attached", timeout=5000)
    opts = page.eval_on_selector_all("#inSysL option", "els => els.map(e => e.value)")
    assert opts[0].lower().startswith("ren") and "Rens" in opts and len(opts) <= 30


def test_site_address_lives_in_one_place(page, base_url):
    page.goto(base_url)
    assert page.evaluate("[REPO, SITE, SITE_SHORT, ESI_UA.includes(REPO), KILLS_URL.includes(REPO)]") == [
        "Revanzzt/helm-eve", "https://revanzzt.github.io/helm-eve/", "revanzzt.github.io/helm-eve", True, True]


# ---- anonymous visit counter (GoatCounter) ----
def _fake_gc(page):
    js = "window.goatcounter = Object.assign(window.goatcounter || {}, {count: o => (window.__gc = window.__gc || []).push(o.path)});"
    page.route("https://gc.zgo.at/count.js", lambda r: r.fulfill(status=200, body=js, headers={"content-type": "application/javascript"}))


def test_counter_counts_each_tab_by_name_only(page, base_url):
    _fake_gc(page)
    page.goto(base_url)
    page.wait_for_timeout(800)
    page.goto(base_url + "#mine")
    page.goto(base_url + "#mine")  # the same tab again isn't counted twice
    page.goto(base_url + "#34")  # an item page: counted as /item, never the item
    page.goto(base_url + "#intel")
    page.wait_for_timeout(300)
    assert page.evaluate("window.__gc") == ["/home", "/mine", "/item", "/intel"]
    tag = page.locator("script[data-goatcounter]")
    assert tag.get_attribute("data-goatcounter") == "https://revanzzt.goatcounter.com/count"
    assert '"no_onload": true' in tag.get_attribute("data-goatcounter-settings")


def test_a_blocked_counter_breaks_nothing(page, base_url):
    page.route("https://gc.zgo.at/count.js", lambda r: r.abort())  # what an ad blocker does
    page.goto(base_url + "#mine")
    page.goto(base_url + "#scan")
    page.wait_for_timeout(300)
    assert page.is_visible("#v-scan")  # and the fixture's check finds no page errors


def test_offline_copy_has_no_counter(tmp_path):
    import os, subprocess, sys
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = tmp_path / "helm.html"
    subprocess.run([sys.executable, "tools/build_single.py", str(out)], check=True, cwd=root, capture_output=True)
    html = out.read_text()
    assert "goatcounter.com/count" not in html and "gc.zgo.at" not in html and "countView" in html


# ---- Appraisal: where to sell, as is and with reprocessing ----
def test_appraisal_says_where_to_sell_with_autopilot(page, base_url, esi):
    esi.mode["amarr_markup"] = 1.5  # Amarr's buy orders pay 50% more than anywhere else
    page.goto(base_url + "#appraise")
    page.fill("#apIn", "Merlin 3\nTritanium 1000")
    page.click("#apGo")
    page.locator("#apWhere h3", has_text="Where to sell").wait_for(timeout=20000)
    page.locator("#apWhere tbody tr").nth(4).wait_for(timeout=20000)
    txt = page.inner_text("#apWhere")
    assert "Best place to sell as is: Amarr" in txt.replace(" ➜", "")
    assert "Best place if you reprocess" in txt or "doesn't beat selling as is" in txt
    assert page.locator("#apWhere tbody tr").count() == 5  # every hub
    amarr = page.locator("#apWhere div", has_text="Best place to sell as is").first
    assert amarr.locator("[data-wp]").get_attribute("data-wp") == "60008494"  # Amarr VIII Emperor Family Academy
    st = 0.075 * (1 - 0.11 * 4)
    # Merlin default 100 → buy orders 95 ×1.5; Tritanium 5 → 4.75 ×1.5; after sales tax
    expect = (3 * round(95 * 1.5, 2) + 1000 * round(4.75 * 1.5, 2)) * (1 - st)  # prices are whole cents
    assert page.evaluate("()=>AP.where.find(t=>t.h.k==='amarr').sell") == __import__("pytest").approx(expect)


def test_appraisal_reprocess_recommendation_can_differ_from_selling(page, base_url):
    page.goto(base_url + "#appraise")
    page.evaluate("""()=>{const H=k=>HUBS.find(h=>h.k===k);
      AP.rows=[{id:34,name:'x',qty:1},{id:35,name:'y',qty:1},{id:36,name:'z',qty:1}]; AP.hub=H('rens');
      AP.where=[{h:H('jita'),sell:100e6,best:110e6,nRep:1,short:0,fail:0},
                {h:H('hek'),sell:90e6,best:130e6,nRep:2,short:1,fail:0},
                {h:H('rens'),sell:80e6,best:80e6,nRep:0,short:0,fail:0}];
      $('#apWhere').hidden=false; renderWhere()}""")
    t = page.inner_text("#apWhere")
    assert "Best place to sell as is: Jita ➜ — 100m ISK after tax +20m vs Rens" in t
    assert "Best place if you reprocess: Hek ➜ — 130m ISK +50m vs Rens · reprocess 2 of 3 types, sell the rest" in t
    hek = page.locator("#apWhere div", has_text="Best place if you reprocess")
    assert hek.locator("[data-wp]").get_attribute("data-wp") == page.evaluate("String(HUBS.find(h=>h.k==='hek').s)")


# ---- Ore seller: Mineral markets ----
def test_mineral_markets_by_hub_and_best_offers_anywhere(page, base_url, esi):
    esi.mode["amarr_markup"] = 1.5  # every Amarr buy order pays 50% more
    o = lambda i, price, loc, sysid, q=1000000: dict(order_id=8800 + i, is_buy_order=True, price=price, volume_remain=q, min_volume=1,
                                                   location_id=loc, system_id=sysid, type_id=34,
                                                   issued="2026-12-01T00:00:00Z", duration=90, range="region")
    # Tritanium in the Domain: Amarr's station pays 7, a station in Ashab pays 9
    esi.extra["10000043/orders/?order_type=all&type_id=34"] = [o(1, 7.0, 60008494, 30002187), o(2, 9.0, 60008950, 30003491, 500000)]
    page.goto(base_url + "#ore")
    page.click("#orModes [data-m=mkt]")
    page.select_option("#mmSet", "ore")
    page.fill("#mmSys", "Rens")
    page.click("#mmGo")
    page.locator("#mmMsg", has_text="materials checked").wait_for(timeout=30000)
    hub_rows = page.locator("#mmHub tr")
    names = [hub_rows.nth(i).locator("td").first.inner_text() for i in range(hub_rows.count() - 1)]
    assert names == ["Tritanium", "Pyerite", "Mexallon", "Isogen", "Nocxium", "Zydrine", "Megacyte", "Morphite"]
    assert "Amarr" in page.inner_text("#mmSum") and "pays the most for" in page.inner_text("#mmSum")
    trit = page.locator("#mmHub tr", has_text="Tritanium").first
    assert trit.locator("td.mmbest").count() == 1
    first = page.locator("#mmAny tr.mmfirst").first.locator("td").all_inner_texts()
    assert first[0] == "Tritanium" and first[1] == "9.00" and first[3].isdigit() and first[4].startswith("500,000")
    assert first[6] == "+28.6%"  # 9 vs the best hub station's 7
    assert page.locator("#mmAny tr.mmfirst").first.locator("[data-wp]").get_attribute("data-wp") == "60008950"


def test_mineral_markets_lists_moon_and_ice_materials(page, base_url):
    page.goto(base_url + "#ore")
    page.click("#orModes [data-m=mkt]")
    r = page.evaluate("async()=>{await sdeReady();const n=k=>mmMaterials(k).map(sdName);return {moon:n('moon'),ice:n('ice'),ore:n('ore')}}")
    assert len(r["ore"]) == 8 and "Tritanium" not in r["moon"]  # moon ore's minerals stay under Minerals
    assert any(x in r["moon"] for x in ("Cobalt", "Titanium", "Technetium")) and "Heavy Water" in r["ice"]
    new = page.evaluate("()=>mmMaterials('new').map(sdName)")
    assert "Chalcopyrite" in new and "Tritanium" not in new and len(r["ice"]) == 7


# ---- Ore seller: price guide ----
def test_price_steps_follow_eves_four_significant_figures(page, base_url):
    page.goto(base_url + "#ore")
    r = page.evaluate("()=>[tickBelow(1234000), tickBelow(1000), tickBelow(4.75), tickBelow(100), tickBelow(1111000), tickFloor(1234567), tickFloor(99.999), tickBelow(0.01)]")
    assert r == [1233000, 999.9, 4.74, 99.99, 1110000, 1234000, 99.99, None]


def test_history_medians_by_calendar_days(page, base_url):
    page.goto(base_url + "#ore")
    r = page.evaluate("""()=>{const d=(day,avg,v=10)=>({date:`2026-11-${String(day).padStart(2,'0')}`,average:avg,volume:v});
      const h=[d(1,50),d(10,80),d(20,90),d(25,100),d(27,0,0),d(28,120),d(29,110),d(30,130)];
      return [histMedian(h,1),histMedian(h,7),histMedian(h,14),histMedian(h,30),histMedian([],7)]}""")
    # last day 30th: 130; 7 days = 24th–30th (100,120,110,130; the no-trade day is skipped) → 115;
    # 14 days = 17th–30th adds 90 → 110; 30 days = 1st–30th adds 50 and 80 → 100
    assert r == [130, 115, 110, 100, None]


def test_recommended_sell_price_rules(page, base_url):
    page.goto(base_url + "#ore")
    r = page.evaluate("""()=>{FS.acc=4;FS.br=4;FS.fs=0;FS.cs=0;FS.ov='';FS.man=true;
      const a=recommend(110,90,100,hub()), b=recommend(200,90,100,hub()), c=recommend(101,100,100,hub()),
            d=recommend(null,90,100,hub()), e=recommend(80,70,100,hub());
      return {a:[a.price,a.gain>0], b:[b.price,b.why.includes('far above')], c:[c.price,c.gain<0], d:d.price, e:e.why.includes('falling')}}""")
    assert r["a"] == [109.9, True]  # one step under the cheapest seller; nets more than selling now
    assert r["b"] == [100, True]  # cheapest seller far above the 7-day median: list at the median
    assert r["c"] == [100.9, True]  # after broker fee and tax, listing nets less than selling into the 100 bid
    assert r["d"] == 100  # nobody selling: the 7-day median
    assert r["e"] is True  # cheapest seller well below the median: warn the price may be falling


def test_price_guide_in_the_ore_plan(page, base_url):
    page.goto(base_url + "#ore")
    page.click("#orModes [data-m=sell]")
    page.fill("#orIn", "Veldspar 100000")
    page.fill("#orSys", "")
    page.click("#orGo")
    page.locator("#orPG table").wait_for(timeout=30000)
    rows = page.locator("#orPG tbody tr")
    assert rows.count() == 2  # Veldspar and Compressed Veldspar
    v = rows.first.locator("td").all_inner_texts()
    # mock books: Veldspar sells at 21, buy orders 19; mock history averages 100 → seller is far *below* the median
    assert v[0] == "Veldspar" and v[1] == "19.00" and v[2] == "21.00" and v[3] == "20.99"
    assert "falling" in rows.first.locator("td").nth(3).locator("b").get_attribute("title")
    assert v[7] == "100.00" and v[8] == "100.00" and v[9] == "100.00"


# ---- My pilot: recommended price and medians for your own orders ----
def test_my_orders_show_recommended_price_and_medians(page, base_url, esi):
    o = lambda oid, tid, price, buy: dict(order_id=oid, type_id=tid, region_id=10000002, location_id=60003760, price=price,
                                          volume_remain=100, volume_total=100, is_buy_order=buy, issued="2026-12-01T00:00:00Z",
                                          duration=90, range="station", escrow=price * 100 if buy else 0)
    # mock books in Jita: Tritanium sells from 5.25, Pyerite buy orders at 9.50; mock history averages 100
    esi.extra["/characters/90001/orders/"] = [o(501, 34, 6.00, False), o(502, 35, 9.00, True)]
    login(page, base_url, ["esi-markets.read_character_orders.v1"])
    page.goto(base_url + "#pilot")
    page.reload()
    page.locator("#plOrd tr", has_text="Tritanium").wait_for(timeout=15000)
    trit = page.locator("#plOrd tr", has_text="Tritanium").locator("td").all_inner_texts()
    pye = page.locator("#plOrd tr", has_text="Pyerite").locator("td").all_inner_texts()
    assert trit[4].startswith("Outbid") and trit[5] == "5.24"  # one step under the 5.25 seller
    assert "falling" in page.locator("#plOrd tr", has_text="Tritanium").locator("td").nth(5).locator("b").get_attribute("title")
    assert trit[6:10] == ["100.00", "100.00", "100.00", "100.00"]  # last day, 7, 14, 30 days
    assert pye[4].startswith("Outbid") and pye[5] == "9.51"  # one step above the 9.50 buyer
