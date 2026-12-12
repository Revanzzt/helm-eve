# HELM — Heathen EVE Logistics & Markets

*Take command of your EVE economy.* Markets · Mining · Logistics · Industry · Intelligence. Powered by Heathen's Inc.

Built for **Heathen's Inc**.

**Live site: https://revanzzt.github.io/helm-eve/**

HELM runs entirely in your browser and reads live data from CCP's public [ESI API](https://esi.evetech.net/). There's no server and no cost. Logging in with EVE is optional.

## Features

- **Search every item.** Search covers every item sold on the market, from CCP's static data, so it's instant. If that data isn't available (for example in the offline copy), the site builds its own index of items traded in The Forge from ESI instead.
- **Item pages:**
  - best sell and buy price at the hub station or across the whole region
  - spread, plus net trade margin after your fees
  - price history chart with a 20-day average, daily low–high range and volume
  - live sell and buy order books
- **Hub comparison and hauling.** Covers Jita, Amarr, Dodixie, Rens and Hek. Hauling works through the real order books and respects your cargo size. Jumps are counted on CCP's star map (shortest or high-sec), buy orders with a minimum quantity you can't meet are skipped, and routes can be ranked by profit or profit per jump. **Route danger** walks each route system by system and flags low-sec on the way, or ship and pod kills in the last hour from CCP (5 or more in one system, or 2 or more when the cargo is worth a billion ISK); hover it for the systems. The trading scanner's **Hub to hub** mode does the same across a whole item list: buy now from sell orders at one hub, sell now into buy orders at another.
- **Your order.** Shows whether your order has been outbid and the price to beat, following EVE's four-significant-digit rule. It also shows the update fee (with Advanced Broker Relations) and profit if filled.
- **Price alerts.** Checked every 5 minutes while the page is open. A triggered alert plays a sound, flashes the tab title and can show a desktop notification.
- **Recorded prices.** Watchlist items get their best sell and buy saved every 5 minutes. You see 24h trend lines in the watchlist and a Recorded chart on item pages.
- **Appraisal.** Paste inventory, cargo, contracts or EFT fittings to get sell value, buy value, after-tax value and volume. **Where to sell** then prices the same list at every hub: the best hub to sell it all as is (into buy orders, after tax) and the best hub if you reprocess what pays with your Refining setup and sell the materials there, each against the hub you priced at, with an autopilot button per hub.
- **Command center (home).** When you're logged in, the home page lists what needs you across every character: logins that expired, stopped PI extractors, industry jobs ready to deliver, outbid market orders, ore holds that are full or nearly full, and extractors stopping within two hours. Below are totals (ISK in wallets, jobs, outbid orders, stopped extractors), a card per character, and the best ore and best trade from your last scans. It reuses what the other tabs load and refreshes on demand.
- **Intel: nearby kills.** Every system within 1–10 jumps (5 to start) of a system you pick or your character's current location, with ship, pod and NPC kills over the last 24 hours and the last hour, security, region and an autopilot button, busiest first. CCP only publishes the last hour, so `.github/workflows/kills.yml` records it every hour (`tools/kills.py`) on the `kills-data` branch, rewritten as one commit each time, and keeps a 24-hour total the site reads from raw.githubusercontent.com. Until that exists, or if it can't be loaded, the tab shows CCP's last hour.
- **Mining.** Which ore is worth mining. Enter each miner's yield from the game (a fitted strip miner's Show Info → Mining amount and Activation time, which already include skills, ship, rigs, implants and crystals), plus uptime, ore hold and unload trip time, and a fleet boost's cycle time cut. It prices every asteroid ore, moon ore or ice type (grade variants optional) at a hub's buy orders as raw, compressed and refined, ranks them by ISK per m³ and per hour for your fleet, shows how many hours of your mining the buy orders near the top price can take, shows each ore's 30-day price trend (last week against the weeks before), and works out whether a booster earns more than putting that character in another mining ship. Critical successes count too (each module's chance × bonus yield from Show Info; 1% and 200% to start). Each miner's ore hold gives a time to fill it and a countdown timer that alerts you (sound, desktop notification, flashing tab) when the hold should be full. With the mining ledger permission, it reads every logged-in character's last 30 days and shows m³ mined, m³ per mining day, what it's worth today and how much more the best ore on the list would have paid. Miners start from your logged-in characters.
- **Ore seller.** Plans bulk ore sales by working down the buy orders at every hub and those whose range reaches your home system. It compares raw and compressed ore, counts hauler trips and jumps, finds the best split across places, and compares against listing a sell order. A Sell vs refine table compares the best sale with the best refined sale for each ore (including selling each mineral at its own best hub), with a verdict and the best mix across your whole load. The Refining setup has one level per ore processing skill (Simple, Coherent, Variegated, Complex, Abyssal, Mercoxit, each moon-ore rarity, Ice…), matched to the ores each refines from CCP's static data, and fills them, Reprocessing and Reprocessing Efficiency from your logged-in character until you change one (then it keeps yours, with a button to go back). Under Sell vs refine, **What training would add to this sale** shows, for the ore you're selling, the ISK one more level of each skill would add, all skills at V, and when a level would make refining an ore better than selling it. The **Mineral markets** tab shows where refined ore sells best: for the classic minerals, the newer ore minerals, moon materials or ice products, the top buy order at each hub station (best highlighted, with how many each hub wins) and the three best buy orders anywhere in the hub regions, with station, jumps from your home system, quantity, range and an autopilot button. Below the plan, a **Price guide** for each ore (raw and compressed) at a hub you pick: selling now, the cheapest seller, a **recommended sell price** for listing your own order (one valid price step under the cheapest seller, since EVE allows 4 significant figures, or the 7-day median when that seller is far above recent trades), what it nets after broker fee and tax against selling now, and the **median traded price** over the last day, 7, 14 and 30 days.
- **Compression profits.** Finds ore, ice and gas where the compressed form pays more. It shows the extra per unit for compressing your own ore, and buy raw → compress → sell compressed opportunities, at one hub or across all hubs.
- **Reprocessing.** Your refining setup (facility, rig, space, skills, implant, tax) gives your yield. The Ore seller then compares refining and selling minerals against selling raw or compressed, and Compression profits shows each ore's refined value per unit. Covers asteroid ore (including II–IV-Grade), moon ore (all variants) and ice, with separate ore, moon ore and ice processing skills. Ore yields come from CCP's static data, with built-in tables as a fallback.
- **Reprocessing value of anything.** Every item page that can be reprocessed shows what its materials are worth at the selected hub and whether reprocessing beats selling. Modules, ships and loot use the scrapmetal yield (50%, +2% per Scrapmetal Processing level). Appraisal adds a Reprocess column and a "best of sell or reprocess" total.
- **Industry: blueprint library.** Every blueprint your logged-in characters own, grouped by station or structure, with original or copy, ME/TE, runs left and the container it's in. Filter by name, type, category, location and character. Needs the read-only `esi-characters.read_blueprints.v1` permission (add it to the EVE app's scopes on developers.eveonline.com).
- **Missing T1 BPOs.** Every Tech 1 blueprint original NPCs sell on the market that none of your characters owns, by category, with an estimated total cost and a multibuy list to copy. Works without logging in as a full list.
- **BPO buying route.** Plans where to buy the missing blueprints you picked: finds sellers in the regions you tick, chooses the fewest, closest NPC stations (paying up to a set premium over the cheapest seller to skip stops), and orders them by jumps from your start system, high-sec only if you like. Shows the price-vs-jumps trade-off and a multibuy list per stop. Jumps come from the star map in CCP's static data. **Send route to autopilot** puts the stops into EVE as waypoints, in order, replacing your current route; each stop also has **Set destination**.
- **Autopilot.** A ➜ button sets an in-game destination wherever the site shows a place: hubs, order-book sellers, the hauling table (buy station, then sell station; **Route this haul** for the best one), the Ore seller's best places plus **Send sale route to autopilot** for the whole plan (nearest stop first), blueprint locations, industry job facilities, the build calculator's hubs, hangar ore locations, your market orders, and your PI colonies (their system, since EVE can't target a planet). Needs the `esi-ui.write_waypoint.v1` permission (asked for the first time you use it) and EVE running and logged in as that character.
- **Build calculator.** Materials at your blueprint's ME (filled in from your library), with NPC station, Raitaru, Azbel or Sotiyo bonuses and ME/TE rigs; job cost from the system's cost index, facility tax and CCP's 4% surcharge; build time with your Industry skills; profit per job and per hour; optional build-vs-buy for components; and the same job priced at every hub. Open it from any buildable item's page (Build cost) or from the blueprint library.
- **Industry jobs.** Running jobs for all characters with finish times, live countdowns and an alert when a job finishes. Needs the read-only `esi-industry.read_character_jobs.v1` permission.
- **Planetary Industry.** Margins for every P1–P4 product per factory cycle and per hour at a hub, after input costs and customs tax (export plus half-rate import on CCP's base values), with an option to count raw materials as free if you extract them; raw resource prices and which planet types have them. My colonies lists every planet for all characters with extractor timers, factories and storage value, and alerts when an extractor stops. Colonies need the read-only `esi-planets.manage_planets.v1` permission.
- **Corp buyback (draft, not official).** Members paste items and get the corp's payout: a rate per category (ore, moon ore, ice, minerals, PI, salvage, ships, modules…) on the hub's buy, split or sell price, with ore optionally valued by its refined minerals, plus excluded items. Shows exactly what to put in the Item Exchange contract and gives a quote link; whoever accepts contracts opens it to see the quoted items and payout and what they're worth now. The rates live in `buyback.json` in this repository, so everyone sees the same numbers; edit them in the Buyback tab's Settings and upload the downloaded file to publish.
- **EVE login (My pilot).** Log in with your EVE account (read-only, PKCE; your login stays in your browser and is never included in backups). It fills in skills and standings, shows your market orders with outbid checks, a recommended price for each (one valid step past your best competitor, or the 7-day median when a seller is far above recent trades; it warns when a buy would pay more than the median and says “keep” when yours is already best) and the median traded price over the last day, 7, 14 and 30 days, profit from recent wallet transactions, and your 30-day mining ledger, which can go straight into the Ore seller. Supports several characters.
- **Ore from your hangars.** When logged in (with the optional `esi-assets.read_assets.v1` permission), the Ore seller finds asteroid ore in your hangars, containers and ships, grouped by station or structure, and prices any location in one click.
- **Outbid alerts.** While the page is open, every logged-in character's market orders are checked every 5 minutes. When one is undercut you get a banner, sound, flashing tab and optional desktop notification with the price to beat.
- **Structure markets.** With the optional `esi-markets.structure_markets.v1` permission, add player-owned markets you can dock at (picked from your orders and assets, or by ID) as extra hubs used across every tool. Your orders in structures get outbid checks too.
- **Trading charts.** Market depth (cumulative buy and sell volume around the mid price) and a Compare mode on the price chart (up to 3 extra items, as % change) on item pages, plus a Profit over time chart in My pilot.
- **Extra NPC hubs.** Add any NPC station as a hub from the hub menu. Pick a system (with presets for popular secondary hubs) and choose from its stations, ranked by market activity.
- **Station trading scanner.** Ranks items by net margin × daily volume.
- **Fees and skills.** Accounting, Broker Relations, Advanced Broker Relations, standings, and a broker fee override for player structures.
- **Backup and restore.** Everything is stored in your browser's local storage, so download a backup now and then.

## Being kind to ESI

All requests identify the app with CCP's `user_agent` parameter. Market data is cached for 5 minutes, matching ESI's own cache. Requests that stall are timed out and retried. On a rate limit (429) the page waits for `Retry-After`, and on the error limit (420) it pauses all requests until the window resets. It slows itself down when the rate-limit budget runs low. The Data panel shows this session's request count, retries and remaining budget.

## Use

Open **https://revanzzt.github.io/helm-eve/**.

For an offline copy, download [`dist/helm.html`](dist/helm.html) and open it in Chrome, Edge or Firefox. It's the whole site in one file. EVE login only works on the hosted site, because CCP's login has to return to a web address.

## Static data

Blueprints, reprocessing outputs and PI schematics come from CCP's Static Data Export (SDE), which ESI doesn't provide. The **Update static data** GitHub Action downloads it every Wednesday and writes compact files to `data/`, which the site loads only when a feature needs them. To refresh it straight away, open the repository's **Actions** tab, choose **Update static data** and press **Run workflow**. If nothing has been committed for 45 days, the Action leaves a small marker file so GitHub doesn't pause the weekly schedule. Offline copies don't include this data, so industry, PI and reprocessing features need the hosted site.

## Tests

`tests/` holds browser tests that run the real page in headless Chromium against a mock ESI and EVE login, so they never touch CCP's servers. They run automatically on every push (the **Tests** workflow) and fail on any page error or Content Security Policy violation.

```
pip install pytest playwright
python -m playwright install chromium
python -m pytest -q tests
```

## Contributing

- **Plain files, no build step.** The site is `index.html`, `css/` and the `js/` files, served as they are by GitHub Pages. `tools/build_single.py` makes the offline copy in `dist/`.
- **One shared scope.** The `js/` files are classic scripts loaded in the order `index.html` lists them, and they share one global scope. A top-level name declared in one file is visible in all of them, so every top-level name must be unique across files. `tools/check_code.py` fails the build if two files declare the same name. Code at the top level of a file may only use names from files loaded before it; anything else must run inside a function called later.
- **Escape everything that goes into the page.** Use `esc()` for values in `innerHTML` templates, or the `html` tagged template for new code, which escapes by default. `tools/check_code.py` also fails on name-like values written into `innerHTML` without `esc()`.
- **Formatting and lint** run on every push (the **Lint** workflow: Prettier, ESLint and `tools/check_code.py`). To reformat everything, run **Format code** from the Actions tab.
- **Tests** run on every push too (see Tests). New features should add a test in `tests/test_site.py` with whatever ESI answers it needs added to the mock in `tests/conftest.py`.
- **Static data** comes from CCP's SDE through `tools/build_sde.py`; don't edit `data/` by hand.

## Security and privacy

- Logins use EVE SSO with PKCE; tokens stay in your browser, are checked when received, are left out of backups, and are revoked at CCP when you log out.
- A Content Security Policy lets the page run only its own scripts plus GoatCounter's counter, and talk only to ESI, EVE login, CCP's image server, HELM's own kill record on raw.githubusercontent.com and GoatCounter. Names from ESI and players are escaped before they reach the page.
- **Visit counting:** HELM counts visits anonymously with [GoatCounter](https://www.goatcounter.com) (no cookies, no personal data). It records which tab is opened (`/mine`, `/scan`, all item pages as `/item`), never which items, characters or anything you type. Ad blockers often block it, so the numbers are a lower bound. The offline copy counts nothing. Stats: https://revanzzt.goatcounter.com (owner login).
- Fonts are self-hosted (the **Self-host web fonts** workflow downloads them once), so visitors' browsers don't contact Google.

## Project layout

| Path | What's in it |
|---|---|
| `index.html` | Page markup only |
| `css/app.css` | All styles, in page order |
| `js/core.js` | Hubs, built-in item list, helpers, storage, ESI client (cache, rate limits, retries) |
| `js/market.js` | Item index, recorded prices, fees, search, item page, hub comparison, all charts |
| `js/appraisal.js` | Appraisal and the reprocessing value of any item |
| `js/scanner.js` | Trading scanner: hub to hub and station trading |
| `js/ore.js` | Ore seller: sale plan across hubs, sell vs refine, what training would add |
| `js/refining.js` | Refining setup, ore data, mineral prices, ore processing skills |
| `js/compression.js` | Compression profits |
| `js/priceguide.js` | Ore seller's price guide: recommended sell price, price medians |
| `js/minmarkets.js` | Ore seller's Mineral markets tab: where refined ore sells best |
| `js/pilot.js` | EVE login, My pilot, outbid alerts, extra markets, ore in hangars |
| `js/industry.js` | Industry tab: blueprint library, missing Tech 1 BPOs |
| `js/bporoute.js` | BPO buying route planner |
| `js/manufacture.js` | Build calculator and industry jobs |
| `js/pi.js` | Planetary Industry: margins and colonies |
| `js/buyback.js` | Corp buyback quotes, quote checking and settings |
| `js/intel.js` | Intel tab: kills in nearby systems |
| `js/home.js` | Home page command center for logged-in pilots |
| `js/mining.js` | Mining tab: ISK per m³ and per hour, booster vs. another miner |
| `buyback.json` | The corp's published buyback rates |
| `tests/` | Browser tests with a mock ESI (see Tests) |
| `tools/fetch_fonts.py` | Downloads the web fonts into `assets/fonts/` |
| `tools/check_code.py` | Static checks: global name clashes, unescaped values in `innerHTML` |
| `eslint.config.mjs`, `.prettierrc.json` | Lint and formatting settings (used by the Lint and Format code workflows) |
| `js/app.js` | Order helper, price alerts, backup, watchlist, routing, start-up |
| `assets/` | Logo, banner and emblem |
| `tools/build_single.py` | Rebuilds `dist/` (the single-file copy) |
| `tools/build_sde.py` | Builds `data/` from CCP's Static Data Export |
| `data/` | Generated static data: blueprints, reprocessing outputs, PI schematics, item details. Don't edit by hand. |
| `.github/workflows/sde.yml` | Weekly GitHub Action that runs `build_sde.py` and commits `data/` |
| `dist/` | Generated single-file copy. Don't edit by hand. |

The scripts are plain browser scripts with no build step. They load in the order above and share one global scope, so each file can use what earlier files define. After changing anything, run `python3 tools/build_single.py` to refresh the offline copy.

Data comes from CCP Games' ESI. EVE Online and all related marks are property of CCP hf. This is a fan-made tool and is not affiliated with CCP.
