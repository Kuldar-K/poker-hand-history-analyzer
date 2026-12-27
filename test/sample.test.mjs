import { test, summary, approx, eq, ok } from './helpers.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('../dist/parsers.js');
require('../dist/engine.js');
require('../dist/sample.js');
const P = globalThis.PHH.Parsers, E = globalThis.PHH.Engine, S = globalThis.PHH.Sample;

console.log('== Deterministic 5,000-hand sample generator ==');
const t0 = Date.now();
const g = S.generate({});
const genMs = Date.now() - t0;
const parsed = g.files.map((f) => ({ file: f, res: P.parseText(f.text) }));
const hands = [].concat(...parsed.map((x) => x.res.hands));
const sum = E.summarize(hands);
console.log(`  generated ${hands.length} hands in ${genMs} ms; files: ${g.files.map((f) => f.name + ' ' + (f.text.length / 1024).toFixed(0) + 'KB').join(', ')}`);

await test('default sample is 5,000 hands across PokerStars, GGPoker and CoinPoker text exports', () => {
  eq(g.files.length, 3);
  eq(g.files.map((f) => f.name), ['PokerStars-sample-USD.txt', 'GGPoker-sample-USD.txt', 'CoinPoker-sample-USDT.txt']);
  eq(hands.length, 5000);
  eq(parsed.map((x) => x.res.hands.length), [2000, 1700, 1300]);
  eq(sum.rooms, { PokerStars: 2000, GGPoker: 1700, CoinPoker: 1300 });
  eq(sum.hero, 'Hero'); eq(sum.heroVotes.Hero, 5000);
  // it really is room-formatted text
  ok(hands[0].id.startsWith('PokerStars:')); ok(hands[2000].id.startsWith('GGPoker:')); ok(hands[3700].id.startsWith('CoinPoker:'));
  ok(g.files[0].text.startsWith('PokerStars Hand #'));
  ok(/^Poker Hand #RC\d+: Hold'em No Limit/m.test(g.files[1].text));
  ok(g.files[2].text.startsWith("CoinPoker Hand #"));
});
await test('every generated hand survives the real parsers untouched: 0 skipped hands, 0 skipped lines', () => {
  for (const x of parsed) { eq(x.res.skippedHands.length, 0, x.file.name + ' skipped'); eq(x.res.unsupportedLines, 0, x.file.name + ' ignored lines'); }
});
await test('generator is deterministic per seed and varies across seeds', () => {
  const a = S.generate({ ps: 20, gg: 10, cp: 10 });
  const b = S.generate({ ps: 20, gg: 10, cp: 10 });
  const c = S.generate({ ps: 20, gg: 10, cp: 10, seed: 12345 });
  eq(a.files[0].text, b.files[0].text, 'same seed => identical text');
  ok(a.files[0].text !== c.files[0].text, 'different seed => different hands');
  eq(a.files[0].count + a.files[1].count + a.files[2].count, 40);
});
await test('currency groups: USD (PokerStars + GGPoker) 3,700 hands, USDT (CoinPoker) 1,300 hands, never mixed', () => {
  eq(sum.groups.map((x) => [x.key, x.hands]), [['USD', 3700], ['USDT', 1300]]);
  ok(sum.groups.every((x) => x.netByCurrency === true && /^Cash · /.test(x.label)), 'groups are cash-only, split per currency');
  for (const h of hands) { if (h.room === 'CoinPoker') eq(h.currency, 'USDT'); else eq(h.currency, 'USD'); ok(h.isTournament === false); }
});

console.log('== Analytics on the sample (USD cash) ==');
const usd = E.analyze(hands, { hero: 'Hero', group: 'USD' });
const usdt = E.analyze(hands, { hero: 'Hero', group: 'USDT' });
await test('USD group: 3,700 hands with plausible, internally consistent frequencies', () => {
  eq(usd.hands, 3700); eq(usd.hero, 'Hero'); eq(usd.group, 'USD');
  ok(usd.vpip > 0.22 && usd.vpip < 0.32, 'VPIP ' + usd.vpip);
  ok(usd.pfr > 0.12 && usd.pfr < 0.20, 'PFR ' + usd.pfr);
  ok(usd.threeBet > 0.05 && usd.threeBet < 0.11, '3bet ' + usd.threeBet);
  ok(usd.foldTo3Bet > 0.45 && usd.foldTo3Bet < 0.68, 'fold3bet ' + usd.foldTo3Bet);
  ok(usd.cbet > 0.35 && usd.cbet < 0.58, 'cbet ' + usd.cbet);
  ok(usd.foldToCbet > 0.42 && usd.foldToCbet < 0.62, 'foldcbet ' + usd.foldToCbet);
  ok(usd.wtsd > 0.30 && usd.wtsd < 0.46, 'WTSD ' + usd.wtsd);
  ok(usd.wsd > 0.44 && usd.wsd < 0.60, 'W$SD ' + usd.wsd);
  ok(usd.af > 1.4 && usd.af < 3.5, 'AF ' + usd.af);
  ok(usd.bb100 > -80 && usd.bb100 < 20, 'bb100 ' + usd.bb100);
  ok(usd.aiHands > 5, 'all-in runouts repriced: ' + usd.aiHands);
  ok(usd.evBB100 !== usd.bb100, 'AIEV must differ from actual when runouts are repriced');
  approx(usd.bb100, usd.netBB / usd.hands * 100, 1e-9);
  ok(usd.net !== usd.netBB, 'net $ and net BB differ because the USD group mixes $0.25/$0.50 and $0.10/$0.25 stakes');
  eq([...new Set(hands.filter((h) => h.room === 'PokerStars').map((h) => h.bb))], [0.5]);
  eq([...new Set(hands.filter((h) => h.room === 'GGPoker').map((h) => h.bb))], [0.25]);
});
await test('counts recompute the percentages exactly (no hidden smoothing)', () => {
  const c = usd.counts;
  approx(usd.vpip, c.vpip / usd.hands, 1e-12); approx(usd.pfr, c.pfr / usd.hands, 1e-12);
  approx(usd.threeBet, c.threeBet / c.threeBetOpp, 1e-12);
  approx(usd.foldTo3Bet, c.f3betFold / c.f3betOpp, 1e-12);
  approx(usd.cbet, c.cbetMade / c.cbetOpp, 1e-12);
  approx(usd.foldToCbet, c.fcbFold / c.fcbOpp, 1e-12);
  approx(usd.wtsd, c.wtsd / c.sawFlop, 1e-12);
  approx(usd.wsd, c.wonSD / c.sd, 1e-12);
  approx(usd.af, c.agg / c.calls, 1e-12);
  eq(c.wtsd, c.sd, 'a hand reaches showdown exactly when it counts as WTSD');
  ok(c.sd <= c.sawFlop, 'showdowns are a subset of flops seen');
});
await test('series: cumulative net and EV end at the headline numbers and red/blue lines add up', () => {
  const n = usd.series.net.length; eq(n, 3700);
  approx(usd.series.net[n - 1], usd.netBB, 1e-9);
  approx(usd.series.ev[n - 1], usd.evBB100 * usd.hands / 100, 1e-6, 'EV series is cumulative BB, matching evBB100');
  approx(usd.series.showdown[n - 1] + usd.series.nonsd[n - 1], usd.netBB, 1e-9);
  ok(usd.evNet !== usd.net, 'EV-adjusted net $ differs from actual net $');
  // monotonic consistency of the cumulative series with per-hand facts (spot-check last step)
  ok(Math.abs(usd.series.net[n - 1] - usd.series.net[n - 2]) > 0, 'last hand must change the line');
});
await test('positional table covers all six seats with hands summing to the total', () => {
  let total = 0;
  for (const pos of E.POSITIONS) {
    const b = usd.positions[pos];
    ok(b && b.hands > 0, 'position ' + pos + ' should have hands');
    total += b.hands;
    ok(b.bb100 > -250 && b.bb100 < 250, pos + ' bb100 ' + b.bb100);
    ok(b.vpip >= 0.05 && b.vpip <= 0.6, pos + ' vpip ' + b.vpip);
    ok(b.wtsd == null || (b.wtsd >= 0 && b.wtsd <= 1), pos + ' wtsd');
  }
  eq(total, usd.hands, 'positional hands must sum to the sample size');
  ok(usd.positions.BTN.vpip > usd.positions.BB.vpip, 'BTN should open wider than BB defends in the sample');
});
await test('leak finder flags the planted calling-station profile with readable, quantified cards', () => {
  const ids = usd.leaks.map((l) => l.id);
  ok(ids.includes('vpip_pfr_gap'), 'loose-passive gap expected: ' + ids);
  ok(ids.includes('wtsd_high'), 'high WTSD expected: ' + ids);
  ok(ids.includes('cbet_low'), 'low flop c-bet expected: ' + ids);
  ok(usd.leaks.every((l) => l.title && l.stat && l.explain && l.fix && l.sample && l.confidence && l.severity), 'cards complete');
  ok(usd.leaks.length <= 6);
  const rank = { high: 0, medium: 1, low: 2 };
  for (let i = 1; i < usd.leaks.length; i++) ok(rank[usd.leaks[i - 1].severity] <= rank[usd.leaks[i].severity]);
  ok(usd.strengths.length >= 1, 'strengths list should not be empty');
  ok(usd.leaks.every((l) => /[0-9]/.test(l.stat)), 'each leak stat is quantified');
});
await test('USDT group is analysed separately with its own currency, counts and leaks', () => {
  eq(usdt.hands, 1300); eq(usdt.group, 'USDT');
  ok(usdt.vpip > 0.22 && usdt.vpip < 0.34, 'USDT VPIP ' + usdt.vpip);
  ok(usdt.cbet > 0.30 && usdt.cbet < 0.58, 'USDT cbet ' + usdt.cbet);
  ok(usdt.wtsd > 0.30 && usdt.wtsd < 0.50, 'USDT WTSD ' + usdt.wtsd);
  ok(usdt.aiHands > 0, 'USDT all-ins repriced: ' + usdt.aiHands);
  approx(usdt.bb100, usdt.netBB / usdt.hands * 100, 1e-9);
  ok(usdt.leaks.length >= 2, 'USDT leaks: ' + usdt.leaks.map((l) => l.id));
  eq(usdt.series.net.length, 1300);
  ok(E.groupLabel('USDT', 1300).includes('USDT'));
  eq(usd.net !== usdt.net, true);
});
await test('biggest pots: hero has real money at risk, sorted payload is complete and consistent', () => {
  ok(usd.biggest.length >= 60 && usd.biggest.length <= 400, 'biggest list size ' + usd.biggest.length);
  for (const b of usd.biggest) {
    ok(b.id && b.room && b.heroPos && b.stakes && Array.isArray(b.cards), 'row fields present');
    ok(b.pot > 0); ok(b.netBB !== 0 || b.pot > 0, 'ties are allowed but hero always had chips in');
    ok(b.bb === 0.5 || b.bb === 0.25, 'USD stakes: ' + b.bb);
  }
  const pots = usd.biggest.map((b) => b.pot).sort((a, b) => b - a);
  ok(pots[0] >= 20, 'largest pot should be >= 40 BB, got ' + pots[0]);
  // every listed hand can be rebuilt for the viewer
  const byId = new Map(hands.map((h) => [h.id, h]));
  for (const b of usd.biggest.slice(0, 8)) {
    const v = E.buildHandView(byId.get(b.id), 'Hero');
    ok(v && v.heroPos === b.heroPos && v.streets.length === 5, 'viewer view for ' + b.id);
    approx(v.heroNet, b.netBB * b.bb, 1e-6);
    ok(v.players.some((p) => p.isHero));
    eq(v.players.reduce((s, p) => s + p.collected, 0) > 0, true);
  }
});
await test('zero-sum accounting: invested == collected + rake (within rounding) on every sampled hand', () => {
  let worst = 0, worstId = '';
  for (const h of hands) {
    let inv = 0, col = 0;
    for (const p in h.invested) inv += h.invested[p];
    for (const p in h.collected) col += h.collected[p];
    const diff = Math.abs(inv - (col + (h.rake || 0)));
    if (diff > worst) { worst = diff; worstId = h.id; }
  }
  console.log('  worst invested-vs-(collected+rake) gap: ' + worst.toFixed(3) + ' on ' + worstId);
  ok(worst <= 0.06, 'pot accounting gap too large: ' + worst + ' on ' + worstId);
});
await test('all-in EV: runouts are repriced toward equity, never beyond pot bounds', () => {
  let checked = 0;
  for (const h of hands) {
    if (h.room !== 'PokerStars') continue;
    const f = E.factsFor(h, 'Hero');
    if (f.evNet == null) continue;
    checked++;
    ok(f.ev >= 0 && f.ev <= 1, 'equity in [0,1]');
    const pot = Object.values(h.collected).reduce((a, b) => a + b, 0);
    const invested = h.invested.Hero;
    approx(f.evNet, Math.round((f.ev * pot - invested) * 100) / 100, 0.011, 'evNet = equity*pot - invested');
  }
  ok(checked >= 5, 'repriced hands checked: ' + checked);
});

await test('generator internals (keepHands): every simulated hand balances invested == collected + rake + splash', () => {
  const g2 = S.generate({ ps: 400, gg: 300, cp: 300, keepHands: true });
  eq(g2.hands.length, 1000);
  let worst = 0, bad = 0;
  for (const h of g2.hands) {
    let inv = 0, col = 0;
    for (const p in h.invested) inv += h.invested[p];
    for (const p in h.collected) col += h.collected[p];
    const diff = Math.abs(inv - (col + (h.rake || 0) + (h.splash || 0)));
    if (diff > 0.02) bad++;
    if (diff > worst) worst = diff;
    if (h.winners) eq(new Set(h.winners).size, h.winners.length, 'winner list must not repeat a player: ' + h.id);
    if (h.collected && h.showdown) ok(Object.keys(h.collected).length >= 1, 'showdown must pay someone: ' + h.id);
  }
  console.log('  keepHands check: worst gap ' + worst.toFixed(3) + ', bad hands ' + bad + ' / 1000');
  eq(bad, 0, 'unbalanced simulated hands');
});

const failed = summary('sample.test');
