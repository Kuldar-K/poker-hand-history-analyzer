# Poker Hand History Analyzer

**100% browser-local · 0 bytes uploaded · MIT** — a free poker hand history analyzer that runs entirely inside your browser tab. No account, no server, no analytics.

**Live tool:** https://cryptogambling.best/tools/poker-hand-history-analyzer/ · **Source (MIT):** https://github.com/Kuldar-K/poker-hand-history-analyzer · **▶ 90-second walkthrough:** https://www.youtube.com/watch?v=nMrmkcVjPIQ

[![Poker Hand History Analyzer — 90-second walkthrough (YouTube)](https://i.ytimg.com/vi/nMrmkcVjPIQ/hqdefault.jpg)](https://www.youtube.com/watch?v=nMrmkcVjPIQ)

![Poker Hand History Analyzer screenshot](docs/screenshot.png)

**Poker LeakLab** is a free, **unlimited, no-account, zero-upload** poker hand history database and post-session leak analyzer that runs entirely inside your browser tab — Web Worker for parsing and math, IndexedDB for optional local storage, pure SVG for the charts, and **zero dependencies / zero CDNs / zero analytics**. It is explicitly **not a live-table HUD overlay**: it never reads a poker client or attaches to running software. You import hand histories you have already exported and review your own play after the session.

**Source (MIT):** https://github.com/Kuldar-K/poker-hand-history-analyzer · [LICENSE](LICENSE)

## Verify 0 bytes uploaded in 10 seconds

1. Open the [live tool](https://cryptogambling.best/tools/poker-hand-history-analyzer/) and press **F12** (DevTools) → **Network** tab.
2. Click the **Clear** button (🚫) to empty the request list.
3. Click **Load sample database · 5,000 hands (PokerStars, CoinPoker & GGPoker)**, or drop your own `.txt` / `.zip` / `.gz` / `.csv` hand histories.
4. Watch the Network list: it stays empty — **0 requests**. Parsing, deduplication, statistics, equity and leak diagnostics all run in the tab. The header badge counts `fetch`, `XHR`, `WebSocket`, `EventSource` and `sendBeacon` attempts live and stays at **“100% Local — 0 bytes uploaded · net calls: 0”**; the page's CSP also sets `connect-src 'none'`.

## Highlights

- **Supported rooms:** PokerStars (`.txt` / `.zip` / `.gz`, modern and 2009-era cash, tournaments), GGPoker PokerCraft exports (`.txt` / `.zip`, NLHE cash and MTT), ACR / WPN including BetOnline modern and legacy UTF-16 files, CoinPoker NLHE (`₮` / USDT, antes, straddles), and PokerNow CSV logs.
- **13 KPI cards:** Hands Played, Net Won (currency and BB), Winrate BB/100, All-in EV Adjusted BB/100, VPIP, PFR, 3-Bet, Fold to 3-Bet, Flop C-Bet, Fold to C-Bet, WTSD, W$SD, Aggression Factor — each with its exact denominator.
- **Pure-SVG results graph:** cumulative Net Won (BB), All-in EV Adjusted (dashed), Showdown winnings (blue line) and Non-showdown winnings (red line), drawn by hand with no chart library, with a hover/touch tooltip. Red + blue always equals your actual net line.
- **Positional table:** EP/UTG, MP, CO, BTN, SB, BB — hands, Net BB, BB/100, VPIP, PFR, 3-Bet, C-Bet, WTSD.
- **Automated leak finder:** rule-based diagnostics against 6-max / full-ring cash baselines (VPIP–PFR gap, 3-bet extremes, c-bet low/high, fold-to-c-bet extremes, high/low WTSD, low W$SD, passive AF, CO/BTN under-opening, BB over-folding) with severity, confidence from the rule's own sample size, plain-English explanation and a concrete fix; plus a “What is working” list. Thin samples stay silent.
- **Biggest pots & hand viewer:** sortable list of the hands you actually had money in; click any hand for a street-by-street breakdown (`Preflop`, `Flop`, `Turn`, `River`, `Showdown`) with cards, running pot, `raises to X` / `calls X` labels, all-in tags and a players & accounting table.
- **Exports & persistence:** Stats Summary CSV, Positional CSV, full JSON backup (`phh-backup` v1), print-ready report (`@media print`), optional IndexedDB save with a two-step “Wipe local data”.
- **One-click 5,000-hand sample:** 2,000 PokerStars (USD) + 1,700 GGPoker (USD) + 1,300 CoinPoker (USDT) hands generated as real hand-history text and run through the real parsers (deterministic seed).
- **Tested:** **90 automated tests** (`npm test`) across 6 suites — parsers against 13 real/constructed fixtures, hand-computed golden math (VPIP, PFR, 3-Bet, Fold to 3-Bet, C-Bet, WTSD, W$SD, AF, BB/100, positional buckets, red/blue split, all-in EV), ZIP/GZIP, dedupe, the 5,000-hand sample invariants and static privacy/scoping/SEO checks.
- **Benchmark:** **10,000 hands** (≈10.53 MB of text) parse + dedupe (including a full overlapping re-upload) in ~2.7–3.1 s (~3,500–3,800 hands/s), summarize in ~0.16 s and analyze (7,500 USD hands, 81 repriced all-in runouts) in ~0.3 s — ~3.1–3.5 s total, ~310–350 µs/hand, in a Node 19 / Chromium-class JS engine. The 5,000-hand sample loads and fully renders in ~1.2 s in the browser.
- **Honest format caveats:** GGPoker *cash* NLHE and CoinPoker *cash* exports were not available as full real files — those two formats are verified against public parser tests and documented syntax (real GGPoker tournament + PLO fixtures and real CoinPoker straddle/run-it-twice/PLO test files are included). Run-it-twice hands and non-Hold'em variants (PLO) are skipped and reported, never half-parsed. All-in EV does not split side pots, does not model rake, and does not reprice river all-ins. Full detail is in [§4](#4-supported-formats-and-honest-caveats).

## Contents of this repository

```
dist/         self-contained static site (index.html, styles.css, app.js, worker.js,
              parsers.js, engine.js, sample.js, archive.js) — ~303 KB total
test/         Node test suites, golden hands, ZIP test helper, fixtures/ (13 files)
docs/         screenshot.png used in this README
README.md     this file
LICENSE       MIT (2026 Kuldar-K)
package.json  scripts: npm test, npm run serve (no dependencies)
```

The browser-QA scripts, local screenshots and scratch files used while building are not part of the repository.

## 1. Run it locally

```
git clone https://github.com/Kuldar-K/poker-hand-history-analyzer.git
cd poker-hand-history-analyzer
python -m http.server 8791 --bind 127.0.0.1 --directory dist
# open http://127.0.0.1:8791/index.html
```

Use any static file server. Served over `http://127.0.0.1` the app uses a real **Web Worker**
(`worker.js` with `importScripts`) and IndexedDB. On `file://` (or if a Worker is blocked) it
transparently falls back to running the same worker code on the page thread.

Tests need only Node.js (no `npm install`):

```
npm test            # = node test/run-all.mjs
```

## 2. What it does

**Ingestion**
- Drag-and-drop or file picker for `.txt`, `.log`, `.csv`, `.gz`, `.zip` (nested zips up to depth 3, `.gz` inside zips, UTF-8 / UTF-16LE / BOM text auto-decoded).
- ZIP is read from the central directory; method 8 entries are inflated with the native `DecompressionStream('deflate-raw')` when available, otherwise a tested pure-JS raw-inflate fallback (`dist/archive.js`) is used.
- Strict deduplication by `(room, handId)` across files and repeated uploads. Shows hands parsed, duplicates removed, skipped hands (with reasons), skipped lines and archive members skipped — nothing is dropped silently.
- Auto-detects the hero (`Dealt to [name] [cards]` for text rooms; for PokerNow the log owner is inferred from `Your hand is …` matched against showdown cards), with a dropdown (up to 400 names) to switch perspective. If the chosen hero has no hands in the selected group, the engine falls back to that group's auto-hero / most-seated player and the dropdown follows.
- Cash groups are split strictly per currency (`USD`, `USDT`, `EUR`, …); tournament chips (`TOURNEY`), PokerNow play chips (`PLAY` / `PLAYCHIPS`) are separate groups and are never mixed with cash.

**Analytics (computed from every action of every hand — no sampling, no smoothing)**
- The 13 KPI cards listed above with their denominators.
- Positional table (`EP/UTG`, `MP`, `CO`, `BTN`, `SB`, `BB`).
- Pure-SVG results curve (Net, All-in EV, Showdown blue, Non-showdown red) with hover/touch tooltip. Down-sampled to ≤ ~420 points for very large samples; the exports always contain every hand.
- Automated leak finder with severity, confidence, sample text, explanation and fix, plus strengths. Each rule has its own minimum spot count.
- Biggest pots list (up to ~240 rows kept per group, only hands where the hero had money in the pot), sortable by pot size, net win, net loss or date. Clicking a row (or pressing Enter) opens the hand viewer; Escape closes; focus is trapped in the dialog and returned on close.

**Persistence, exports, demo**
- Optional “Save database locally in this browser” (IndexedDB `phh-poker-db` → store `kv` → key `database`). Save is automatic after each import/hero/group change while the toggle is on; the UI reports saved time/hand count or the exact save error.
- “Wipe local data” is two-step (click → “Click again to wipe everything”): clears memory, the IndexedDB record and the preference, and returns to the empty state.
- Exports: Stats Summary CSV, Positional CSV, full JSON backup (`phh-backup` v1, every field of every hand), and a print stylesheet (`@media print`) that switches to a white report with a print-only header, hides all chrome/hero/dropzone/ingest/methodology/FAQ/footer, limits the biggest-pots table to 12 rows and adds a note about it.
- One-click **“Load sample database · 5,000 hands (PokerStars, CoinPoker & GGPoker)”**: 2,000 PokerStars (USD, $0.25/$0.50) + 1,700 GGPoker (USD, $0.10/$0.25) + 1,300 CoinPoker (USDT, ₮0.50/₮1) hands as **hand-history text**, fed through the real parsers. Deterministic (seed 20261227).
- Dark/light theme toggle (persisted), inline SVG favicon, `<link rel="canonical">` and Open Graph tags for the live tool URL, JSON-LD for `SoftwareApplication` (with `codeRepository`, `license`, `sameAs`), `FAQPage` and `HowTo` that mirror the visible FAQ / guide, and a visible “How to export hand histories from PokerStars, GGPoker, ACR/WPN, CoinPoker & PokerNow” guide.

## 3. Verified privacy behaviour

- CSP meta: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self'; connect-src 'none'; font-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`.
- An inline guard runs before any app code and wraps `fetch`, `XMLHttpRequest.prototype.open/send`, `navigator.sendBeacon`, `WebSocket` and `EventSource`; every attempt increments `window.__phhNetCalls()`. The header badge reads **“100% Local — 0 bytes uploaded · net calls: 0”** and turns into a breach state if the counter is ever non-zero.
- In all browser QA rounds `__phhNetCalls()` stayed `0`; no runtime JS file calls `fetch`/XHR/WebSocket/sendBeacon, and no `https?://` URL exists in `app.js` or CSS.
- The built bundle also passes static checks: every referenced asset exists locally, the only external `href` values are the canonical live-tool URL and the header “MIT source ↗” link to this repository, no remote `src`, no remote `@import`.

## 4. Supported formats and honest caveats

| Room | Formats tested | Notes / limits |
| --- | --- | --- |
| PokerStars | `.txt`, `.zip`, `.gz`; modern cash + 2009-era cash + 9-max tournaments with antes and split pots; also covers Stars-family skins that share the header grammar | Run-it-twice hands are skipped with a reason. Tournament chips are converted to BB using that hand's big blind. |
| GGPoker | `.txt`/`.zip` from PokerCraft; NLHE cash and MTT hands with antes; anonymised hex opponent names; PLO hands detected and skipped | Only Hold'em is supported; PLO/short-deck/other variants are skipped with "unsupported game variant". Real GG cash fixtures are scarce in public repos — the NLHE cash fixture here is constructed to the documented GG syntax and the tournament/PLO fixtures are real. Rush & Cash / AoF / insurance / "Jackpot" extras are not modelled beyond ignoring their summary fields. |
| ACR / WPN (incl. BetOnline) | Legacy UTF-16LE `Game started at:` / `Player X …` format (cash + tournaments, `allin (x)` actions), modern `Game Hand #…` cash format, BetOnline 9-seat files | Pot is taken from collected + rake; legacy `Bets:`/`Collects:` summaries are used for accounting and zero-sum checked in tests. Straddles/dead blinds handled. |
| CoinPoker | Hold'em with ante + straddle + `RETURN` line, `₮` amounts, `Dealt to` cards | Run-it-twice blocks and PLO hands are skipped with reasons. The CoinPoker fixtures are real syntax samples taken from public Go parser tests (the 4-player hand in `coinpoker_real.txt` is synthetic sample data from that repo and is 0.10 off zero-sum). |
| PokerNow | CSV log export (chronological or reverse-chronological, columns `entry, at, order`); play chips; `to`-amount raises/calls; `Your hand is …`; show/muck; collected lines | Rows are re-sorted by `order`/`at`; a mid-hand player-ID change is collapsed onto the final ID; run-it-twice hands are skipped. The hero/owner is inferred from `Your hand is` cards matching a showdown reveal, else the most frequently seated player. PokerNow logs that write action amounts as increments (older logs) would be mis-read as to-amounts — the parser documents the to-amount convention it implements. |

General parser behaviour: unknown lines inside a hand are ignored (counted as "odd lines" in diagnostics, not fatal); a file with no recognisable hands reports "unrecognized hand history format"; run-it-twice hands are skipped rather than half-parsed; an uncalled bet is returned to the bettor (explicit `Uncalled bet … returned` line, CoinPoker `RETURN`, or automatically from the action sequence when the export omits it, e.g. 2009 PokerStars).

### Fixtures
Real files downloaded from public sources (fpdb-reloaded regression fixtures, public HH repos/tests):
`pokerstars_tour_real.txt`, `pokerstars_cash_real_old.txt`, `ggpoker_tour_real.txt`, `ggpoker_plo_cash_real.txt`, `acr_wpn_modern_cash_real.txt`, `acr_wpn_old_cash_utf16.txt`, `acr_wpn_old_tour_utf16.txt`, `betonline_wpn_cash_real.txt`, `pokernow_sample_real.csv`, `coinpoker_real.txt` (straddle hand + run-twice + PLO hand from a public Go test).
Constructed to documented syntax because no public real export was available: `pokerstars_cash_modern_syntax.txt`, `ggpoker_cash_nlhe_syntax.txt`, `pokernow_hero_showdown.csv`.

## 5. Metric definitions and EV methodology

- **VPIP / PFR**: share of dealt hands where the hero voluntarily called/bet/raised preflop / raised preflop. Blinds and antes never count; the BB option check is not VPIP.
- **3-Bet**: hero re-raises the first time they act against exactly one raise ÷ all such spots (folding counts as a missed spot). **Fold to 3-Bet**: hero folds after raising and facing a re-raise ÷ all such spots.
- **Flop C-Bet**: hero bets when checked to (or first to act) on the flop as the preflop aggressor ÷ flops with that chance. **Fold to C-Bet**: hero folds to the preflop aggressor's first flop bet ÷ flops where the hero faced it.
- **WTSD**: hands reaching showdown ÷ hands where the hero saw the flop (a flop dealt with no postflop actions because everyone is all-in still counts as seeing the flop). **W$SD**: showdowns where the hero collected any pot ÷ showdowns.
- **AF**: (postflop bets + raises) ÷ postflop calls. Checks and folds are ignored. `∞` when there are bets/raises and zero calls; `—` when there is no postflop aggression or call data.
- **BB/100**: sum of `net / big_blind_of_that_hand` ÷ hands × 100, so tournament level changes never distort the rate.
- **All-in EV**: a hand is repriced only if the hero was all-in on an *earlier street than the river* and every contender still in the pot has known hole cards (shown at showdown). Hero's all-in street determines the known board: preflop → none, flop → 3 cards, turn → 4 cards. Equity is computed by exact enumeration of all runouts when ≤ 2 cards remain (flop: 990 runouts, turn: 44) and seeded Monte Carlo (2,500 runouts, seed derived from hand id + hero + street) preflop. `EV net = equity × final pot − hero invested`; `EV BB/100` replaces each repriced hand's net with its EV net and sums per-hand BB. **Limits (documented in the UI):** side pots are not split out (all-in EV assumes the hero's equity applies to the whole pot, which is exact for heads-up and heads-up-for-less cases but optimistic in multi-way side-pot pots); ties are split by exact score equality; rake is not modelled in EV; river all-ins are not repriced.
- **Red / blue line**: blue = cumulative BB of hands that reached showdown; red = everything else. blue + red == net at every point (asserted in the golden test).
- **Leak rules** use per-rule minimum spot counts (e.g. 40 c-bet chances, 30 showdowns, 100+ hands) and label confidence from the rule's own denominator, not the hand total.

## 6. Architecture (`dist/`)

| File | Size | Role |
| --- | --- | --- |
| `index.html` | 42.5 KB | Markup, canonical/OG meta, CSP meta, privacy-guard script (network counter + boot error recorder), JSON-LD, inline SVG favicon, header “MIT source ↗” link |
| `styles.css` | 42.4 KB | All styles scoped under `.phh-root`/`.phh-modal`; dark/light tokens; print stylesheet; standalone-only body reset guarded by `:has(... .phh-root:only-child)` |
| `parsers.js` | 52.8 KB | Text decoding (UTF-8/UTF-16), room detection, PokerStars/GGPoker/ACR-WPN/CoinPoker/PokerNow parsing, auto-hero votes |
| `engine.js` | 48.8 KB | 7-card evaluator, exact/MC equity, per-hand facts, summarize, analyze (KPIs, positions, series, leaks, strengths, biggest pots), hand-view builder |
| `sample.js` | 34.7 KB | Deterministic 5,000-hand text generator (scripted preflop all-in line ~0.9% of hands, strength-based postflop decisions, rake 4.5% capped at 2, CoinPoker splash fee) |
| `archive.js` | 13.0 KB | gzip, pure-JS raw inflate fallback, ZIP central-directory reader, recursive `expandFiles` |
| `worker.js` | 13.0 KB | `PHH.WorkerCore`: ingest/dedupe/analyze/sample/getHand/export/idbSave/idbLoad/idbClear/wipe; `importScripts` when in a real Worker; self-healing IndexedDB open |
| `app.js` | 55.8 KB | UI controller: theme, badges, dropzone/file input, sample, selects, KPI/chart/leak/table rendering, hand viewer, CSV/JSON export, print, IndexedDB toggle, two-step wipe; exposes `window.__phh` before wiring and retries boot on `load` if `DOMContentLoaded` was missed |

Total bundle: **302.9 KB** for 8 files. Namespaces: `window.PHH.{Parsers,Engine,Sample,Archive,WorkerCore}`; `window.__phh` is a read-only-ish debug handle (`state`, `lastAnalysis`, `lastHero`, `lastGroup`, `backend`, `netCalls()`).

## 7. Tests

```
npm test            # = node test/run-all.mjs
```

Result (Node v19.7.0, Windows 11): **6/6 test files, 90 tests passed, 0 failed** in ~7.5 s, plus 6 benchmark assertions.

| File | Tests | Covers |
| --- | --- | --- |
| `test/archive.test.mjs` | 11 | pure-JS inflate round-trips (levels 0–9, binary, 70 KB repeats, empty, truncation/corruption errors), gunzip, zip (stored + deflated + UTF-8 names), nested zip + `.gz` members, unsupported members reported, `.txt.gz` and gzip-magic files, corrupt zip, end-to-end zip→parse |
| `test/fixtures.test.mjs` | 16 | card-for-card assertions on all fixtures (PokerStars real tour/old cash + modern, GG real tour + PLO-skip + NLHE cash/tour, ACR modern + legacy UTF-16 cash/tour, BetOnline, CoinPoker straddle/RIT/PLO, PokerNow real sanitized + hero-showdown CSV), plus worker-core dedupe and IndexedDB-missing errors |
| `test/math.test.mjs` | 34 | evaluator ordering + wheel, turn chop = exactly 2/44, river 1.0/0.0, board-straight split, flop 990-runout symmetry, 3-way equity sum, seeded AA-vs-KK band & determinism, six hand-computed golden hands (facts), aggregate rates/counts, BB/100 & AIEV deltas, cumulative series, positional buckets, currency/tournament separation, hero fallback, leak-rule unit cases (severity/confidence/thresholds/sorting), hand-view builder, flop all-in EV exactness |
| `test/sample.test.mjs` | 14 | 5,000-hand sample structure, 0 skipped/0 odd lines, determinism, currency split, plausible stat bands, counts↔percent identities, series identities, positional sums, planted leaks, biggest-pot consistency incl. viewer, zero-sum per hand, EV bounds, generator internals via `keepHands` |
| `test/html.test.mjs` | 15 | dist asset references, canonical/OG URLs and the header “MIT source ↗” link, CSP content, no runtime network APIs, network wrapper presence, CSS scoping proof (every selector anchored to `.phh-*`, keyframes namespaced), JSON-LD validity & FAQ/HowTo ↔ visible text match, meta/title/h1/h2, export guide caveats, UI controls for every requirement, print + theme token checks, bundle size/contents |
| `test/benchmark.test.mjs` | 6 checks | 10,000-hand parse + dedupe + summarize + analyze timing and sanity |

Golden hands (hand-computed expectations) live in `test/golden.mjs`; the ZIP writer used by tests is `test/ziphelper.mjs`.

### Benchmark (10,000 generated hands: 4,000 PokerStars + 3,500 GGPoker + 2,500 CoinPoker ≈ 10.53 MB of text)

```
parse + dedupe (incl. a full second upload pass)   ~2.7–3.1 s  (≈3,300–3,800 hands/s)
summarize                                             ~0.16 s
analyze (7,500 USD hands, 81 all-in runouts repriced) ~0.3 s
TOTAL                                                 ~3.1–3.5 s  (~310–350 µs/hand)
```
(Browser sample load — click to fully rendered 3,700-hand USD view — measured 0.98 s–2.26 s across rounds on the build machine, typically ~1.2 s; timings vary with machine load.)

## 8. Browser QA summary

The tool was QA'd in a real Chromium browser (desktop 1440 px, mobile 390×844 DPR 2) during the build; the QA scripts and screenshots were kept local and are not committed. Verified there:

- **Boot**: 0 console errors/warnings, 0 network calls, real Web Worker mode, one `<h1>`, valid JSON-LD, badge “100% Local — 0 bytes uploaded”.
- **Sample**: click → rendered in ~1.2 s. 5,000 hands in DB, USD group 3,700 hands with 13 KPI cards, 3 leaks (high `wtsd_high`, medium `vpip_pfr_gap`, medium `cbet_low`), 6 positional rows, 154 biggest-pot rows, 5 SVG paths, hero `Hero`, no horizontal overflow.
- **Hand viewer**: mouse and keyboard open, Escape/close button, focus trap and return, scrollable body with all streets and the accounting table.
- **IndexedDB**: save → reload restores in ~330–410 ms → two-step wipe clears the record, the preference and the UI → reload stays empty. (A blocked `deleteDatabase` can leave a store-less shell; `idbOpen()` self-heals and wipe clears the record instead of deleting the database.)
- **Import**: ZIP (deflated + stored members + a skipped `.png`), `.txt.gz` wrapping UTF-16LE, CoinPoker RIT + PLO skips and a PokerNow CSV → 7 hands across USD 3 / TOURNEY 2 / USDT 1 / PLAYCHIPS 1, 5 rooms, 2 skipped hands with reasons, hero `Hero`; re-upload → 7 duplicates, total unchanged. Group switching auto-picks a player present in that group.
- **Exports**: Summary CSV, Positional CSV and JSON backup downloaded and inspected; print emulation shows a clean white report with chrome hidden and the pot table capped at 12 rows.
- **Mobile**: 0 horizontal overflow in every state, 2-column KPIs, inner-scroll tables, full-width bottom-sheet hand viewer.

## 9. Known limitations

- Real GGPoker **cash** NLHE exports and real CoinPoker **cash** exports were not available for diffing; those formats are verified against public parser tests and documented syntax, not against a full real export (GGPoker opponents being rotating hex codes is handled; GGPoker's newer `Dealt to` variants, Rush & Cash and insurance lines are untested).
- No side-pot splitting in all-in EV (single-pot equity), no rake model inside EV, no river all-in repricing.
- Run-it-twice hands and non-Hold'em variants are skipped (counted and reported), not analysed.
- PokerNow logs that record increments instead of to-amounts would be mis-read; only play chips are modelled (no real-money PokerNow).
- Hero detection for text rooms uses votes from `Dealt to [name] [cards]` / `autoHero`; hands where the hero's cards were never shown and no `Dealt to` line exists (e.g. the CoinPoker fixture) have no auto hero — the player dropdown covers that case.
- Embedding: CSS is fully scoped and body/html resets only apply when `.phh-root` is the only child of `<body>`; element **IDs** are not all prefixed (`#results`, `#kpiGrid`, `#toast`, …), so an `<iframe>` is the safest way to embed the tool on another site.
- `index.html` also loads `worker.js` as a page script so that the on-page fallback exists when Workers are unavailable; the Worker itself re-imports `archive.js`, `parsers.js`, `engine.js` and `sample.js` via `importScripts`.
- The sample database is simulated to be plausible (calibrated by parameter sweeps, not derived from a real player dataset); its stats are internally consistent and zero-sum balanced, but they are demo numbers.
- This is a post-session review tool, **not a live-table HUD overlay**: it never reads a poker client, overlays tables or attaches to running software.

## License

MIT © 2026 Kuldar-K — see [LICENSE](LICENSE).

Live tool: https://cryptogambling.best/tools/poker-hand-history-analyzer/ · Source: https://github.com/Kuldar-K/poker-hand-history-analyzer
