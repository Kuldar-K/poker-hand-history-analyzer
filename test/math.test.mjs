import { test, summary, approx, eq, ok, close } from './helpers.mjs';
import { goldenHands, baseHand, act, metrics } from './golden.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('../dist/engine.js');
const E = globalThis.PHH.Engine;
const C = (s) => E.cardsToInts(s.trim().split(/\s+/));

console.log('== Evaluator ==');
await test('royal flush beats four of a kind; categories are ordered correctly', () => {
  const royal = E.evalInts(C('As Ks Qs Js Ts 2c 3d'));
  const quads = E.evalInts(C('Ac Ad Ah As Kd 2c 3d'));
  ok(royal > quads, 'straight flush must outrank quads');
  eq(E.describeScore(royal), 'Straight flush');
  eq(E.describeScore(quads), 'Four of a kind');
  // full house (Ah Ad Ac Kd Kh) beats a flush (Ah Kh Qh Jh 9h) but loses to quads
  const boat = E.evalInts(C('Ah Ad Ac Kd Kh 2s 3s'));
  const flush = E.evalInts(C('Ah Kh Qh Jh 9h 2s 3d'));
  ok(boat > flush && quads > boat, 'full house > flush');
});
await test('wheel straight (A-2-3-4-5) is recognised and ranked below 6-high straight', () => {
  const wheel = E.evalInts(C('As 2d 3c 4h 5s 9d Tc'));
  const sixHigh = E.evalInts(C('2c 3d 4h 5s 6d 9c Td'));
  eq(E.describeScore(wheel), 'Straight');
  eq(E.describeScore(sixHigh), 'Straight');
  ok(wheel < sixHigh, '5-high straight must be the lowest straight');
  ok(E.evalInts(C('As 2s 3s 4s 5s 9d Tc')) > E.evalInts(C('Ac Ad Ah As Kd 2c 3d')), 'steel wheel beats quads');
});
await test('hand evaluator agrees with 5-card hand strengths on 7 cards (two pair kickers, trips kickers)', () => {
  // two pair, aces and kings with queen kicker beats aces and kings with jack kicker
  const a = E.evalInts(C('As Ad Kc Kd Qh 2s 3c'));
  const b = E.evalInts(C('As Ad Kc Kd Jh 2s 3c'));
  ok(a > b);
  eq(E.describeScore(a), 'Two pair');
  // trip aces with K,Q kickers beats trip aces with K,J kickers
  ok(E.evalInts(C('As Ad Ah Kc Qd 2s 3c')) > E.evalInts(C('As Ad Ah Kc Jd 2s 3c')));
});

console.log('== Equity ==');
await test('turn all-in: hero is drawing to a 4-out chop -> equity is exactly 2/44', () => {
  const eq1 = E.equity(C('2h 2s'), [C('Ah Ad')], C('As Kd Qc Jh'));
  ok(eq1.exact, 'one card to come should be enumerated exactly');
  eq(eq1.iterations, 44);
  approx(eq1.equity, 2 / 44, 1e-12, 'chop equity');
});
await test('river: nuts = 1.0 and drawing dead = 0.0', () => {
  const nuts = E.equity(C('As Ks'), [C('2c 2d')], C('Qs Js Ts 9d 3c'));
  eq(nuts.exact, true);
  eq(nuts.equity, 1);
  const dead = E.equity(C('2c 2d'), [C('As Ks')], C('Qs Js Ts 9d 3c'));
  eq(dead.equity, 0);
});
await test('board straight plays for both players -> split pot 0.5', () => {
  const r = E.equity(C('Ah Kd'), [C('Ac Kc')], C('Qs Js Ts 9d 2h'));
  eq(r.equity, 0.5);
  eq(r.iterations, 1);
});
await test('flop all-in enumerates all 990 turn-river runouts and equities are symmetric', () => {
  const hero = C('As Kd'), vill = C('7c 7d'), flop = C('Ks 9h 4c');
  const e1 = E.equity(hero, [vill], flop);
  const e2 = E.equity(vill, [hero], flop);
  ok(e1.exact && e2.exact);
  eq(e1.iterations, 990);
  close(e1.equity + e2.equity, 1, 'complementary equities');
  ok(e1.equity > 0.8 && e1.equity < 0.96, 'top pair top kicker vs underpair should be a big favourite, got ' + e1.equity);
});
await test('three-way flop equities sum to exactly 1', () => {
  const flop = C('Ks 9h 4c');
  const hands = [C('As Kd'), C('7c 7d'), C('Qh Jh')];
  const e0 = E.equity(hands[0], [hands[1], hands[2]], flop).equity;
  const e1 = E.equity(hands[1], [hands[0], hands[2]], flop).equity;
  const e2 = E.equity(hands[2], [hands[0], hands[1]], flop).equity;
  close(e0 + e1 + e2, 1, 'sum of equities');
});
await test('preflop AA vs KK: seeded Monte Carlo is deterministic and within the known 80-84% band', () => {
  const a = E.equity(C('Ah Ad'), [C('Kh Kd')], [], { iterations: 4000, seed: 42 });
  const b = E.equity(C('Ah Ad'), [C('Kh Kd')], [], { iterations: 4000, seed: 42 });
  eq(a.exact, false);
  eq(a.iterations, 4000);
  eq(a.equity, b.equity, 'same seed must reproduce the same equity');
  ok(a.equity > 0.80 && a.equity < 0.84, 'AA vs KK equity out of band: ' + a.equity);
});
await test('duplicate or missing cards are rejected', () => {
  eq(E.equity(C('Ah Ad'), [C('Ah Kd')], []), null);
  eq(E.equity(C('Ah Ad'), [], []), null);
  eq(E.equity(C('Ah Ad'), [C('Kh Kd')], C('Qc Qs 2d 3c 4h 5s')), null);
});

console.log('== Per-hand golden facts ==');
const G = goldenHands();
const F = G.map((h) => E.factsFor(h, 'Hero'));
const f1 = F[0], f2 = F[1], f3 = F[2], f4 = F[3], f5 = F[4], f6 = F[5];
await test('g1: BTN open, blinds fold — +1.5 BB, VPIP + PFR, no 3-bet spot, no flop', () => {
  ok(f1.dealt); approx(f1.net, 1.5, 1e-9); approx(f1.netBB, 1.5, 1e-9); eq(f1.pos, 'BTN');
  eq([f1.vpip, f1.pfr], [true, true]);
  eq([f1.threeBetOpp, f1.threeBet, f1.f3betOpp, f1.f3betFold], [false, false, false, false]);
  eq([f1.cbetOpp, f1.fcbOpp, f1.sawFlop, f1.wentToShowdown, f1.wonAtShowdown], [false, false, false, false, false]);
  eq([f1.agg, f1.calls, f1.evNet], [0, 0, null]);
});
await test('g2: EP open, MP 3-bets, Hero folds — -3 BB, fold to 3-bet 1/1', () => {
  approx(f2.net, -3, 1e-9); eq(f2.pos, 'EP');
  eq([f2.vpip, f2.pfr], [true, true]);
  eq([f2.threeBetOpp, f2.f3betOpp, f2.f3betFold], [false, true, true]);
  eq(f2.sawFlop, false); eq(f2.evNet, null);
});
await test('g3: CO open, BB calls, flop c-bet folds BB — +3 BB, c-bet 1/1', () => {
  approx(f3.net, 3, 1e-9); eq(f3.pos, 'CO');
  eq([f3.vpip, f3.pfr], [true, true]);
  eq([f3.cbetOpp, f3.cbetMade, f3.fcbOpp, f3.sawFlop], [true, true, false, true]);
  eq([f3.wentToShowdown, f3.wonAtShowdown, f3.agg, f3.calls], [false, false, 1, 0]);
});
await test('g4: BB calls BTN open, check-folds flop — -3 BB, 3-bet spot 1 (not taken), fold to c-bet 1/1', () => {
  approx(f4.net, -3, 1e-9); eq(f4.pos, 'BB');
  eq([f4.vpip, f4.pfr], [true, false]);
  eq([f4.threeBetOpp, f4.threeBet], [true, false]);
  eq([f4.sawFlop, f4.fcbOpp, f4.fcbFold, f4.wentToShowdown], [true, true, true, false]);
  eq([f4.cbetOpp, f4.agg, f4.calls], [false, 0, 0]);
});
await test('g5: BTN open, c-bet called, river call wins at showdown — +14.5 BB, WTSD + W$SD + AF 1/1', () => {
  approx(f5.net, 14.5, 1e-9); eq(f5.pos, 'BTN');
  eq([f5.vpip, f5.pfr, f5.cbetOpp, f5.cbetMade, f5.fcbOpp], [true, true, true, true, false]);
  eq([f5.sawFlop, f5.wentToShowdown, f5.wonAtShowdown, f5.agg, f5.calls], [true, true, true, 1, 1]);
  eq(f5.evNet, null, 'hero was never all-in, so no EV adjustment');
});
await test('g6: BTN open-shove, BB calls all-in, Hero wins — EV uses preflop equity, not the runout', () => {
  approx(f6.net, 100.5, 1e-9); eq(f6.pos, 'BTN');
  eq([f6.sawFlop, f6.wentToShowdown, f6.wonAtShowdown], [true, true, true]);
  ok(f6.evNet != null && f6.ev != null, 'all-in runout should be repriced');
  const direct = E.equity(C('Ah Ad'), [C('Kh Kd')], [], { iterations: 2500, seed: E.hashStr('PokerStars:g6|Hero|0') });
  approx(f6.ev, direct.equity, 1e-12, 'equity must equal preflop AA-vs-KK Monte Carlo');
  ok(f6.ev > 0.80 && f6.ev < 0.84, 'preflop equity band: ' + f6.ev);
  approx(f6.evNet, Math.round((f6.ev * 200.5 - 100) * 100) / 100, 1e-9);
  ok(f6.evNet < 100.5, 'EV-adjusted win must be smaller than the actual double-up');
});

console.log('== Aggregate golden math ==');
const m = E.analyze(G, { hero: 'Hero', group: 'USD' });
await test('aggregate counts and rates match the hand-computed values', () => {
  eq(m.hands, 6);
  approx(m.net, 113.5, 1e-9); approx(m.netBB, 113.5, 1e-9);
  approx(m.bb100, 113.5 / 6 * 100, 1e-9);
  approx(m.vpip, 1, 1e-12); approx(m.pfr, 5 / 6, 1e-12);
  eq(m.counts.threeBetOpp, 1); eq(m.counts.threeBet, 0); eq(m.threeBet, 0);
  approx(m.foldTo3Bet, 1, 1e-12);
  approx(m.cbet, 1, 1e-12); approx(m.foldToCbet, 1, 1e-12);
  approx(m.wtsd, 0.5, 1e-12); approx(m.wsd, 1, 1e-12); approx(m.af, 2, 1e-12);
  eq([m.counts.vpip, m.counts.pfr, m.counts.cbetOpp, m.counts.cbetMade, m.counts.fcbOpp, m.counts.fcbFold], [6, 5, 2, 2, 1, 1]);
  eq([m.counts.sawFlop, m.counts.wtsd, m.counts.sd, m.counts.wonSD, m.counts.agg, m.counts.calls, m.counts.aiHands], [4, 2, 2, 2, 2, 1, 1]);
});
await test('BB/100, all-in EV BB/100 and the AIEV delta', () => {
  const expectedEvBB = (13.0 + f6.evNet) / 6 * 100;
  approx(m.evBB100, expectedEvBB, 1e-9);
  approx(m.evNet, 13.0 + f6.evNet, 1e-9);
  ok(m.evBB100 < m.bb100 || f6.evNet > 100.5, 'AIEV line differs from actual when a runout was repriced');
  approx(m.evBB100 - m.bb100, (f6.evNet - 100.5) / 6 * 100, 1e-9, 'AIEV delta equals the single repriced runout');
});
await test('cumulative series: net, EV, showdown and non-showdown lines', () => {
  const expNet = [1.5, -1.5, 1.5, -1.5, 13.0, 113.5];
  const expEv = [1.5, -1.5, 1.5, -1.5, 13.0, 13.0 + f6.evNet];
  const expSd = [0, 0, 0, 0, 14.5, 115.0];
  const expNsd = [1.5, -1.5, 1.5, -1.5, -1.5, -1.5];
  for (let i = 0; i < 6; i++) {
    approx(m.series.net[i], expNet[i], 1e-9, 'net[' + i + ']');
    approx(m.series.ev[i], expEv[i], 1e-9, 'ev[' + i + ']');
    approx(m.series.showdown[i], expSd[i], 1e-9, 'showdown[' + i + ']');
    approx(m.series.nonsd[i], expNsd[i], 1e-9, 'nonsd[' + i + ']');
  }
});
await test('positional breakdown is bucketed by the hero position of each hand', () => {
  const b = m.positions;
  eq(b.BTN.hands, 3); approx(b.BTN.netBB, 116.5, 1e-9); approx(b.BTN.bb100, 116.5 / 3 * 100, 1e-9);
  approx(b.BTN.vpip, 1, 1e-12); approx(b.BTN.pfr, 1, 1e-12); eq(b.BTN.threeBet, null);
  approx(b.BTN.cbet, 1, 1e-12); approx(b.BTN.wtsd, 1, 1e-12);
  eq(b.EP.hands, 1); approx(b.EP.netBB, -3, 1e-9); approx(b.EP.bb100, -300, 1e-9); approx(b.EP.vpip, 1, 1e-12); eq(b.EP.cbet, null); eq(b.EP.wtsd, null);
  eq(b.CO.hands, 1); approx(b.CO.bb100, 300, 1e-9); approx(b.CO.cbet, 1, 1e-12); approx(b.CO.wtsd, 0, 1e-12);
  eq(b.BB.hands, 1); approx(b.BB.bb100, -300, 1e-9); approx(b.BB.pfr, 0, 1e-12); approx(b.BB.threeBet, 0, 1e-12); approx(b.BB.wtsd, 0, 1e-12);
  eq(b.MP.hands, 0); eq(b.SB.hands, 0);
});
await test('six-hand sample does not trigger leak rules and is labelled very low confidence', () => {
  eq(m.leaks.length, 0);
  eq(m.sampleConfidence, 'very low');
  eq(m.biggest.length, 6, 'every golden hand has hero money in the pot');
  eq(m.range.from, 1000); eq(m.range.to, 6000);
  eq(m.sizeHint, '6-max'); eq(m.avgPlayers, 6);
});

console.log('== All-in EV at the flop (exact enumeration) ==');
await test('flop all-in hand repriced with all 990 runouts', () => {
  const h = baseHand({
    id: 'PokerStars:flopai', handId: 'flopai', ts: 7000, heroCards: ['As', 'Kd'],
    board: ['Ks', '9h', '4c', '2s', '3d'], showdown: true,
    shown: { V1: ['7c', '7d'], Hero: ['As', 'Kd'] },
    actions: [
      act(0, 'V5', 'post', 0.5), act(0, 'V1', 'post', 1), act(0, 'Hero', 'call', 1), act(0, 'V1', 'check'),
      act(1, 'Hero', 'bet', 49, true), act(1, 'V1', 'call', 49, true)
    ],
    invested: { V5: 0.5, V1: 50, Hero: 50 }, collected: { Hero: 100.5 },
    folded: { V5: true }, pot: 100.5
  });
  const ev = E.computeHandEV(h, 'Hero');
  ok(ev, 'EV result expected');
  eq(ev.street, 1); eq(ev.exact, true); eq(ev.iterations, 990);
  const direct = E.equity(C('As Kd'), [C('7c 7d')], C('Ks 9h 4c'));
  approx(ev.equity, direct.equity, 1e-12, 'equity must use only the flop, not the full board');
  approx(ev.evNet, Math.round((direct.equity * 100.5 - 50) * 100) / 100, 1e-9);
  approx(ev.actualNet, 50.5, 1e-9);
  ok(ev.evNet < 50.5, 'hero got lucky on the runout, EV-adjusted win is smaller');
  const f = E.factsFor(h, 'Hero');
  ok(f.sawFlop && f.wentToShowdown && f.wonAtShowdown);
  ok(!f.cbetOpp && !f.cbetMade, 'limped pot: nobody was the preflop aggressor, so there is no c-bet spot');
  eq(f.agg, 1); eq(f.calls, 0);
});

console.log('== Currency & tournament chip separation ==');
await test('cash currencies and tournament chips never mix in groups or analysis', () => {
  const g = goldenHands();
  const extraEur = Object.assign({}, g[2], { id: 'PokerStars:eur1', handId: 'eur1', currency: 'EUR', ts: 7100, actions: g[2].actions.slice(), board: g[2].board.slice() });
  const extraTour = Object.assign({}, g[2], { id: 'PokerStars:tour1', handId: 'tour1', currency: 'TOURNEY', isTournament: true, bb: 100, sb: 50, ts: 7200, actions: g[2].actions.slice(), board: g[2].board.slice() });
  const extraUsdt = Object.assign({}, g[4], { id: 'CoinPoker:usdt1', handId: 'usdt1', room: 'CoinPoker', currency: 'USDT', ts: 7300, actions: g[4].actions.slice(), board: g[4].board.slice(), shown: JSON.parse(JSON.stringify(g[4].shown)) });
  const all = g.concat([extraEur, extraTour, extraUsdt]);
  const sum = E.summarize(all);
  const byKey = Object.fromEntries(sum.groups.map((x) => [x.key, x.hands]));
  eq(byKey, { USD: 6, EUR: 1, TOURNEY: 1, USDT: 1 });
  eq(E.groupKey(extraTour), 'TOURNEY'); eq(E.groupKey(extraEur), 'EUR'); eq(E.groupKey(extraUsdt), 'USDT');
  const usd = E.analyze(all, { hero: 'Hero', group: 'USD' });
  eq(usd.hands, 6, 'USD group must not absorb EUR/USDT/tournament hands');
  approx(usd.net, 113.5, 1e-9);
  const eur = E.analyze(all, { hero: 'Hero', group: 'EUR' });
  eq(eur.hands, 1); approx(eur.net, 3, 1e-9);
  const tour = E.analyze(all, { hero: 'Hero', group: 'TOURNEY' });
  eq(tour.hands, 1);
  approx(tour.bb100, 3, 1e-9, 'tournament copy of g3: +3 chips with bb=100 => +0.03 BB over 1 hand => +3 BB/100');
  const usdt = E.analyze(all, { hero: 'Hero', group: 'USDT' });
  eq(usdt.hands, 1); approx(usdt.net, 14.5, 1e-9);
  ok(E.groupLabel('TOURNEY', 1).includes('Tournaments'));
  ok(E.groupLabel('USDT', 1).includes('USDT'));
});
await test('tolerates a hero perspective switch (other players have no hole cards until shown)', () => {
  const g = goldenHands();
  const alt = E.analyze(g, { hero: 'V1', group: 'USD' });
  eq(alt.hands, 6, 'V1 is seated in every golden hand');
  ok(alt.vpip != null && alt.vpip > 0, 'VPIP is computable for any player from actions alone');
  eq(alt.aiHands, 1, 'V1\'s cards are revealed at showdown in g6, so that all-in runout is repriced for V1 too');
});

await test('hero fallback: a hero with no hands in the group is swapped for the group\'s auto hero (and back)', () => {
  const g = goldenHands();
  const pn = Object.assign({}, g[2], {
    id: 'PokerNow:pn1', room: 'PokerNow', handId: 'pn1', currency: 'PLAYCHIPS', autoHero: 'Alice @ x', heroName: 'Alice @ x',
    dealtIn: ['Alice @ x', 'Bob @ y'], positions: { 'Alice @ x': 'BTN', 'Bob @ y': 'BB' },
    invested: { 'Alice @ x': 3, 'Bob @ y': 1 }, collected: { 'Alice @ x': 4 }, actions: [], folded: { 'Bob @ y': true }
  });
  const all = g.concat([pn]);
  const play = E.analyze(all, { hero: 'Hero', group: 'PLAYCHIPS' });
  eq(play.heroRequested, 'Hero'); eq(play.hero, 'Alice @ x'); eq(play.hands, 1);
  approx(play.net, 1, 1e-9); eq(play.positions.BTN.hands, 1);
  const usd = E.analyze(all, { hero: 'Alice @ x', group: 'USD' });
  eq(usd.heroRequested, 'Alice @ x'); eq(usd.hero, 'Hero'); eq(usd.hands, 6);
  const empty = E.analyze(all, { hero: 'Hero', group: 'EUR' });
  eq(empty.hands, 0); eq(empty.hero, 'Hero');
});

console.log('== Leak rules (unit cases against baselines) ==');
await test('wide VPIP-PFR gap -> high priority loose-passive leak', () => {
  const mm = metrics({ hands: 1000, counts: { vpip: 330, pfr: 150, vpipOpp: 0 } });
  const r = E.findLeaks(mm, {});
  const l = r.leaks.find((x) => x.id === 'vpip_pfr_gap');
  ok(l, 'gap leak expected, got ' + r.leaks.map((x) => x.id));
  eq(l.severity, 'high'); eq(l.confidence, 'high');
  ok(l.stat.includes('gap 18.0 pts'), l.stat);
  ok(l.fix.length > 20);
});
await test('under-opening the button and over-folding the big blind are separate flags', () => {
  const mm = metrics({
    counts: { vpip: 240, pfr: 195, threeBetOpp: 100, threeBet: 8, sawFlop: 400, wtsd: 112, sd: 112, wonSD: 60 },
    positions: { BTN: { hands: 200, vpip: 0.28, pfr: 0.22, threeBet: 0.07, cbet: 0.55, wtsd: 0.29, bb100: 0, counts: { vpip: 56 } }, BB: { hands: 200, vpip: 0.10, pfr: 0.06, threeBet: 0.05, cbet: 0, wtsd: 0.28, bb100: 0, counts: { vpip: 20 } } }
  });
  const r = E.findLeaks(mm, {});
  const ids = r.leaks.map((x) => x.id);
  ok(ids.includes('btn_tight'), 'btn_tight expected: ' + ids);
  ok(ids.includes('bb_tight'), 'bb_tight expected: ' + ids);
  const btn = r.leaks.find((x) => x.id === 'btn_tight');
  ok(btn.sample.includes('200 BTN hands'));
});
await test('flop c-bet too low / too high and fold-to-cbet extremes', () => {
  const low = E.findLeaks(metrics({ counts: { cbetOpp: 120, cbetMade: 40 } }), {}).leaks.find((x) => x.id === 'cbet_low');
  ok(low, 'cbet_low expected'); eq(low.severity, 'high'); // 33.3% < 38%
  const high = E.findLeaks(metrics({ counts: { cbetOpp: 120, cbetMade: 104 } }), {}).leaks.find((x) => x.id === 'cbet_high');
  ok(high, 'cbet_high expected');
  const fcbHigh = E.findLeaks(metrics({ counts: { fcbOpp: 100, fcbFold: 72 } }), {}).leaks.find((x) => x.id === 'foldcbet_high');
  ok(fcbHigh, 'foldcbet_high expected'); eq(fcbHigh.severity, 'high');
  const fcbLow = E.findLeaks(metrics({ counts: { fcbOpp: 100, fcbFold: 30 } }), {}).leaks.find((x) => x.id === 'foldcbet_low');
  ok(fcbLow, 'foldcbet_low expected');
});
await test('showdown leaks: high WTSD, low WTSD, and low W$SD only when WTSD is not already high', () => {
  const high = E.findLeaks(metrics({ counts: { sawFlop: 400, wtsd: 152, sd: 152, wonSD: 64 } }), {}).leaks;
  ok(high.some((x) => x.id === 'wtsd_high' && x.severity === 'high'), 'WTSD 38% -> high');
  ok(!high.some((x) => x.id === 'wsd_low'), 'W$SD 42% is folded into the WTSD high card');
  const wsdOnly = E.findLeaks(metrics({ counts: { sawFlop: 400, wtsd: 104, sd: 104, wonSD: 45 } }), {}).leaks;
  ok(wsdOnly.some((x) => x.id === 'wsd_low'), 'WTSD 26% + W$SD 43% -> wsd_low');
  const low = E.findLeaks(metrics({ counts: { sawFlop: 400, wtsd: 76, sd: 76, wonSD: 42 } }), {}).leaks;
  ok(low.some((x) => x.id === 'wtsd_low'), 'WTSD 19% -> wtsd_low');
});
await test('passive postflop (AF < 1.6) and 3-bet extremes', () => {
  const pas = E.findLeaks(metrics({ counts: { agg: 100, calls: 100 } }), {}).leaks.find((x) => x.id === 'af_low');
  ok(pas, 'af_low expected'); eq(pas.severity, 'medium');
  const low = E.findLeaks(metrics({ counts: { threeBetOpp: 120, threeBet: 3 } }), {}).leaks.find((x) => x.id === 'threebet_low');
  ok(low, 'threebet_low expected');
  const high = E.findLeaks(metrics({ counts: { threeBetOpp: 120, threeBet: 20 } }), {}).leaks.find((x) => x.id === 'threebet_high');
  ok(high, 'threebet_high expected');
  const f3 = E.findLeaks(metrics({ counts: { f3betOpp: 60, f3betFold: 45 } }), {}).leaks.find((x) => x.id === 'fold3bet_high');
  ok(f3, 'fold3bet_high expected');
});
await test('small samples stay silent and clean profiles are flagged zero', () => {
  const tiny = metrics({ hands: 60, counts: { vpip: 24, pfr: 12, cbetOpp: 10, cbetMade: 2, fcbOpp: 10, fcbFold: 8, sawFlop: 30, wtsd: 12, sd: 12, wonSD: 4, agg: 10, calls: 10, threeBetOpp: 10, threeBet: 0, f3betOpp: 5, f3betFold: 5 } });
  tiny.hands = 60; for (const k of Object.keys(tiny.counts)) { /* counts untouched */ }
  tiny.vpip = 24 / 60; tiny.pfr = 12 / 60; tiny.cbet = 0.2; tiny.foldToCbet = 0.8; tiny.wtsd = 0.4; tiny.wsd = 1 / 3; tiny.af = 1.0; tiny.threeBet = 0; tiny.foldTo3Bet = 1;
  eq(E.findLeaks(tiny, {}).leaks.length, 0);
  const clean = metrics({});
  const r = E.findLeaks(clean, {});
  eq(r.leaks.length, 0);
  ok(r.strengths.length >= 1, 'a clean profile should surface at least one strength');
});
await test('leak list is sorted by severity and carries confidence + sample text', () => {
  const mm = metrics({ hands: 1000, counts: { vpip: 330, pfr: 150, cbetOpp: 120, cbetMade: 40, fcbOpp: 100, fcbFold: 72, sawFlop: 400, wtsd: 152, sd: 152, wonSD: 66, threeBetOpp: 120, threeBet: 4 } });
  const r = E.findLeaks(mm, {});
  ok(r.leaks.length >= 4);
  const rank = { high: 0, medium: 1, low: 2 };
  for (let i = 1; i < r.leaks.length; i++) ok(rank[r.leaks[i - 1].severity] <= rank[r.leaks[i].severity], 'severity must be sorted');
  for (const l of r.leaks) { ok(l.sample && l.confidence && l.explain && l.fix); }
});

console.log('== Hand viewer builder ==');
await test('buildHandView produces streets, running pot, raise "to" labels and accounting', () => {
  const h = goldenHands()[4]; // g5
  const v = E.buildHandView(h, 'Hero');
  eq(v.heroCards, ['Ah', 'Kd']); eq(v.heroPos, 'BTN'); approx(v.heroNet, 14.5, 1e-9);
  eq(v.streets.length, 5);
  eq(v.streets[0].name, 'Preflop');
  const heroRaise = v.streets[0].actions.find((a) => a.p === 'Hero' && a.t === 'raise');
  ok(heroRaise && heroRaise.label === 'raises to 3', 'raise label: ' + (heroRaise && heroRaise.label));
  eq(v.streets[1].board, ['Kc', '7s', '2d']);
  eq(v.streets[2].board, ['9h']); eq(v.streets[3].board, ['3c']);
  approx(v.streets[1].pot, 14.5, 1e-9, 'pot after flop: (0.5+3+3) + 4 + 4 = 14.5');
  approx(v.streets[2].pot, 14.5, 1e-9);
  approx(v.streets[3].pot, 28.5, 1e-9);
  ok(v.showdown);
  const hero = v.players.find((p) => p.isHero);
  approx(hero.invested, 14, 1e-9); approx(hero.collected, 28.5, 1e-9); approx(hero.net, 14.5, 1e-9);
  ok(v.players.find((p) => p.n === 'V1').shown.join(' ') === 'Kh Qd');
});
await test('all-in preflop runout hand shows board cards on every street and final pot', () => {
  const h = goldenHands()[5]; // g6
  const v = E.buildHandView(h, 'Hero');
  eq(v.streets[1].board, ['7c', '2d', '9s']);
  eq(v.streets[2].board, ['4h']); eq(v.streets[3].board, ['Jc']);
  approx(v.streets[1].pot, 200.5, 1e-9); approx(v.streets[2].pot, 200.5, 1e-9); approx(v.streets[3].pot, 200.5, 1e-9);
  eq(v.streets[1].actions.length, 0);
  ok(v.facts.evNet != null);
});

const failed = summary('math.test');
