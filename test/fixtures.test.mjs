import { test, summary, approx, eq, ok } from './helpers.mjs';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const FX = join(here, 'fixtures');
require('../dist/archive.js');
require('../dist/parsers.js');
require('../dist/engine.js');
require('../dist/sample.js');
require('../dist/worker.js');
const P = globalThis.PHH.Parsers, E = globalThis.PHH.Engine;

function readFx(name) { return new Uint8Array(readFileSync(join(FX, name))); }
function parseFx(name) { return P.parseText(readFx(name)); }

console.log('== PokerStars ==');
await test('real tournament export (9-max, antes, split pot, runout) parses card-for-card', () => {
  const r = parseFx('pokerstars_tour_real.txt');
  eq(r.skippedHands.length, 0); eq(r.unsupportedLines, 0); eq(r.hands.length, 1);
  const h = r.hands[0];
  eq(h.room, 'PokerStars'); eq(h.handId, '159582406766');
  eq(h.isTournament, true); eq(h.currency, 'TOURNEY'); eq([h.sb, h.bb, h.ante], [40, 80, 10]);
  eq(h.heroName, 'held'); eq(h.heroCards, ['Qs', 'Ah']); eq(h.positions.held, 'MP'); eq(h.tableSize, 9);
  eq(h.board, ['4c', 'Kd', '7s', '4d', '9c']); eq(h.showdown, true);
  approx(h.pot, 4060, 1e-9); eq(h.rake, 0);
  approx(h.collected.GuiTrettel, 2030, 1e-9); approx(h.collected.held, 2030, 1e-9);
  approx(h.invested.held, 1905, 1e-9); approx(h.invested.GuiTrettel, 1905, 1e-9);
  eq(h.shown.GuiTrettel, ['Ad', 'Qc']); eq(h.shown.held, ['Qs', 'Ah']);
  eq(h.actions.length, 27);
  // uncalled bet (325) returned to GuiTrettel must not stay invested
  const f = E.factsFor(h, 'held');
  approx(f.net, 125, 1e-9); approx(f.netBB, 125 / 80, 1e-9);
  ok(f.sawFlop && f.wentToShowdown && f.wonAtShowdown);
  eq(h.actions[h.actions.length - 1].allIn, true);
});
await test('real legacy cash export (2009 format, no explicit uncalled-bet line) returns the excess automatically', () => {
  const r = parseFx('pokerstars_cash_real_old.txt');
  eq(r.hands.length, 1); const h = r.hands[0];
  eq(h.isTournament, false); eq(h.currency, 'USD'); eq([h.sb, h.bb], [1, 2]);
  eq(h.heroCards, ['Jc', '4s']); eq(h.positions.Hero, 'MP'); eq(h.tableSize, 6);
  eq(h.actions.length, 12);
  approx(h.rake, 0.65, 1e-9); approx(h.pot, 13, 1e-9);
  approx(h.collected.Player2, 12.35, 1e-9);
  approx(h.invested.Player2, 6, 1e-9, 'BB 2 + call 4; the uncalled 7.50 turn bet must be returned');
  approx(h.invested.Player0, 6, 1e-9); approx(h.invested.Player1, 1, 1e-9);
  const f2 = E.factsFor(h, 'Player2');
  approx(f2.net, 6.35, 1e-9);
  // zero-sum check: sum of nets == -rake
  let sum = 0; for (const p in h.invested) sum += (h.collected[p] || 0) - h.invested[p];
  approx(sum, -0.65, 1e-9);
});
await test('modern cash syntax (ISO currency, three postflop streets, uncalled river bet)', () => {
  const r = parseFx('pokerstars_cash_modern_syntax.txt');
  eq(r.hands.length, 1); eq(r.skippedHands.length, 0); eq(r.unsupportedLines, 0);
  const h = r.hands[0];
  eq(h.handId, '257180854570'); eq(h.currency, 'USD'); eq([h.sb, h.bb], [0.05, 0.1]);
  eq(h.heroCards, ['Ah', 'Kd']); eq(h.positions.Hero, 'MP'); eq(h.positions.CallStation, 'BB');
  eq(h.board, ['7c', '2d', 'Ks', 'Qd', '3h']);
  approx(h.collected.Hero, 3.99, 1e-9); approx(h.rake, 0.21, 1e-9); approx(h.pot, 4.2, 1e-9);
  approx(h.invested.Hero, 2.1, 1e-9); approx(h.invested.CallStation, 2.1, 1e-9);
  const f = E.factsFor(h, 'Hero');
  approx(f.net, 1.89, 1e-9); eq(f.pos, 'MP');
  ok(f.vpip && f.pfr && f.cbetOpp && f.cbetMade && !f.fcbOpp && f.sawFlop && !f.wentToShowdown);
});

console.log('== GGPoker ==');
await test('real GGPoker tournament hand (anonymised players, 8-max, antes, KO format)', () => {
  const r = parseFx('ggpoker_tour_real.txt');
  eq(r.hands.length, 1); eq(r.skippedHands.length, 0); eq(r.unsupportedLines, 0);
  const h = r.hands[0];
  eq(h.room, 'GGPoker'); eq(h.handId, 'TM599808286'); eq(h.isTournament, true); eq(h.currency, 'TOURNEY');
  eq([h.sb, h.bb, h.ante], [100, 200, 30]);
  eq(h.heroCards, ['9s', '9h']); eq(h.positions.Hero, 'EP'); eq(h.tableSize, 8);
  eq(h.board, ['4s', '2c', 'Ks']); approx(h.pot, 3350, 1e-9);
  approx(h.collected.fd98a38c, 3350, 1e-9); approx(h.invested.Hero, 1405, 1e-9);
  const f = E.factsFor(h, 'Hero');
  approx(f.net, -1405, 1e-9);
  ok(f.vpip && f.pfr && f.sawFlop && !f.wentToShowdown, 'hero folded flop, so no showdown');
});
await test('real GGPoker PLO cash hands are skipped with a reason, never mis-parsed as Hold\'em', () => {
  const r = parseFx('ggpoker_plo_cash_real.txt');
  eq(r.hands.length, 0); eq(r.skippedHands.length, 2);
  for (const s of r.skippedHands) { eq(s.room, 'GGPoker'); eq(s.reason, 'unsupported game variant'); }
});
await test('GGPoker Hold\'em cash syntax + tournament hand (side-pot-free all-in, split pot)', () => {
  const r = parseFx('ggpoker_cash_nlhe_syntax.txt');
  eq(r.hands.length, 2); eq(r.skippedHands.length, 0); eq(r.unsupportedLines, 0);
  const cash = r.hands[0];
  eq(cash.id, 'GGPoker:RC238455501234'); eq(cash.isTournament, false); eq(cash.currency, 'USD');
  eq([cash.sb, cash.bb], [0.05, 0.1]); eq(cash.heroCards, ['Qs', 'Qd']); eq(cash.positions.Hero, 'BTN'); eq(cash.tableSize, 6);
  eq(cash.board, ['Jh', '7s', '2c', '4d', '9h']); eq(cash.showdown, true); eq(cash.shown['88ac1d02'], ['Jc', 'Td']);
  approx(cash.collected.Hero, 1.9, 1e-9); approx(cash.invested.Hero, 0.8, 1e-9); approx(cash.invested['88ac1d02'], 0.8, 1e-9);
  const fc = E.factsFor(cash, 'Hero');
  approx(fc.net, 1.1, 1e-9); ok(fc.cbetOpp && fc.cbetMade && fc.wentToShowdown && fc.wonAtShowdown);
  const tour = r.hands[1];
  eq(tour.handId, 'TM99001122'); eq(tour.isTournament, true); eq(tour.currency, 'TOURNEY');
  eq([tour.sb, tour.bb, tour.ante], [100, 200, 25]); eq(tour.tableSize, 8); eq(tour.positions.Hero, 'MP');
  approx(tour.pot, 10450, 1e-9); approx(tour.invested.Hero, 4975, 1e-9); approx(tour.invested['2f7a1c44'], 4975, 1e-9);
  approx(tour.collected.Hero, 5225, 1e-9); approx(tour.collected['2f7a1c44'], 5225, 1e-9);
  const ft = E.factsFor(tour, 'Hero');
  approx(ft.net, 250, 1e-9); ok(ft.wentToShowdown && ft.wonAtShowdown);
});

console.log('== ACR / WPN ==');
await test('real modern ACR cash hand (dead blind, sitting-out seats, summary-only pot)', () => {
  const r = parseFx('acr_wpn_modern_cash_real.txt');
  eq(r.hands.length, 1); eq(r.skippedHands.length, 0); eq(r.unsupportedLines, 0);
  const h = r.hands[0];
  eq(h.room, 'ACR'); eq(h.handId, '784383001'); eq(h.isTournament, false); eq(h.currency, 'USD');
  eq([h.sb, h.bb], [0.02, 0.05]); eq(h.heroCards, ['As', '6h']); eq(h.tableSize, 7, 'two sitting-out seats are excluded');
  eq(h.positions.Hero, 'MP'); eq(h.buttonSeat, 5); eq(h.board, ['5s', '3s', '3c', '8d', '8c']);
  approx(h.pot, 0.17, 1e-9); approx(h.collected.Player8, 0.17, 1e-9);
  approx(h.invested.Player6, 0.05, 1e-9); approx(h.invested.Player7, 0.05, 1e-9); approx(h.invested.Player8, 0.07, 1e-9, 'dead blind stays in the pot');
  eq(h.shown.Player8, ['7d', '8h']);
  const f = E.factsFor(h, 'Hero');
  ok(f.dealt && f.vpip === false && f.pfr === false);
  approx(f.net, 0, 1e-9);
});
await test('real legacy ACR/WPN cash file in UTF-16LE (decoded from raw bytes)', () => {
  const raw = readFx('acr_wpn_old_cash_utf16.txt');
  eq(raw[0], 0xFF); eq(raw[1], 0xFE);
  const r = P.parseText(raw); // raw bytes -> parser must detect UTF-16
  eq(r.hands.length, 1); eq(r.skippedHands.length, 0); eq(r.unsupportedLines, 0);
  const h = r.hands[0];
  eq(h.room, 'ACR'); eq(h.handId, '693967308'); eq(h.isTournament, false); eq(h.currency, 'USD');
  eq([h.sb, h.bb], [0.02, 0.05]); eq(h.heroName, 'ChazDazzle'); eq(h.heroCards, ['5d', 'Ac']);
  eq(h.tableSize, 5); eq(h.buttonSeat, 2); eq(h.board, []); eq(h.showdown, false);
  approx(h.pot, 0.04, 1e-9); approx(h.collected.ChazDazzle, 0.04, 1e-9);
  approx(h.invested.ChazDazzle, 0.02, 1e-9, 'summary Bets: 0.02 (BB 0.05 with 0.03 uncalled returned)');
  approx(h.invested.tylerdurden211, 0.02, 1e-9);
  let sum = 0; for (const p in h.invested) sum += (h.collected[p] || 0) - h.invested[p];
  approx(sum, 0, 1e-9, 'legacy summary Collects/Bets are zero-sum');
});
await test('real legacy ACR/WPN tournament file in UTF-16LE (2-handed, all-in, "allin (x)" actions)', () => {
  const r = P.parseText(readFx('acr_wpn_old_tour_utf16.txt'));
  eq(r.hands.length, 1); eq(r.skippedHands.length, 0); eq(r.unsupportedLines, 0);
  const h = r.hands[0];
  eq(h.room, 'ACR'); eq(h.handId, '695367612'); eq(h.isTournament, true); eq(h.currency, 'TOURNEY');
  eq([h.sb, h.bb], [10, 20]); eq(h.tableSize, 2); eq(h.positions.ChazDazzle, 'BB'); eq(h.positions.NEVERSLICE, 'BTN');
  eq(h.heroCards, ['Kc', 'Qs']); eq(h.board, ['3h', '4s', '3d', '8s', 'Jc']);
  approx(h.invested.NEVERSLICE, 1500, 1e-9); approx(h.invested.ChazDazzle, 1500, 1e-9);
  approx(h.collected.NEVERSLICE, 3000, 1e-9); eq(h.shown.NEVERSLICE, ['8c', '3c']);
  approx(h.pot, 3000, 1e-9);
  const f = E.factsFor(h, 'ChazDazzle');
  approx(f.net, -1500, 1e-9); approx(f.netBB, -75, 1e-9);
});
await test('real BetOnline (WPN skin) hand with "Table X, Seat #n" header and un-bracketed shows', () => {
  const r = parseFx('betonline_wpn_cash_real.txt');
  eq(r.hands.length, 1); eq(r.skippedHands.length, 0); eq(r.unsupportedLines, 0);
  const h = r.hands[0];
  eq(h.room, 'ACR'); eq(h.handId, '1606125823'); eq(h.isTournament, false); eq(h.currency, 'USD');
  eq([h.sb, h.bb], [0.01, 0.02]); eq(h.table, '24'); eq(h.maxSeats, 10); eq(h.tableSize, 9, 'sitting-out seat excluded');
  eq(h.buttonSeat, 4); eq(h.heroCards, ['7h', 'Tc']); eq(h.positions.Hero, 'MP');
  eq(h.board, ['5d', 'Ad', '4h', '5c', '9s']); eq(h.shown.Player5, ['Qh', 'Ac']); eq(h.shown.Player1, ['5s', '4s']);
  approx(h.collected.Player1, 2.49, 1e-9); approx(h.pot, 2.71, 1e-9); approx(h.rake, 0.22, 1e-9);
  approx(h.invested.Player1, 1.52, 1e-9); approx(h.invested.Player5, 1.52, 1e-9);
});

console.log('== CoinPoker ==');
await test('real CoinPoker Hold\'em hand (USDT, ante, straddle, explicit RETURN) parses; RIT + PLO are skipped', () => {
  const r = parseFx('coinpoker_real.txt');
  eq(r.hands.length, 1); eq(r.skippedHands.length, 2);
  eq(r.skippedHands[0].reason, 'run-it-twice hands are not supported'); eq(r.skippedHands[0].handId, '900002');
  eq(r.skippedHands[1].reason, 'unsupported game variant'); eq(r.skippedHands[1].handId, '9000000001');
  const h = r.hands[0];
  eq(h.room, 'CoinPoker'); eq(h.handId, '900001'); eq(h.currency, 'USDT'); eq([h.sb, h.bb, h.ante], [0.5, 1, 0.1]);
  eq(h.tableSize, 4); eq(h.buttonSeat, 1);
  eq(h.positions, { Alice: 'BTN', Bob: 'SB', Carol: 'BB', Dave: 'CO' });
  eq(h.board, ['2c', '7h', '9s']);
  approx(h.invested.Alice, 6, 1e-9, 'ante 0.1 + raise to 6 (to amounts include the ante); RETURN 5 is returned');
  approx(h.invested.Dave, 6, 1e-9, 'ante 0.1 + straddle 2 + call 4');
  approx(h.invested.Bob, 0.6, 1e-9); approx(h.invested.Carol, 1.1, 1e-9);
  approx(h.collected.Alice, 13.9, 1e-9); approx(h.pot, 13.9, 1e-9);
  eq(h.heroName, null, 'no Dealt-to-with-cards line exists in this export, so no auto hero');
  eq(r.unsupportedLines, 0);
});

console.log('== PokerNow ==');
await test('real sanitized PokerNow CSV log: rows re-sorted, ID change merged, RIT hand skipped, positions assigned', () => {
  const r = parseFx('pokernow_sample_real.csv');
  eq(r.hands.length, 2); eq(r.skippedHands.length, 1); eq(r.skippedHands[0].reason, 'run-it-twice hands are not supported');
  eq(r.skippedHands[0].handId, 'hand0002id00');
  const a = r.hands[0];
  eq(a.id, 'PokerNow:hand0001id00'); eq(a.room, 'PokerNow'); eq(a.currency, 'PLAYCHIPS'); eq([a.sb, a.bb], [5, 10]);
  eq(a.heroCards, ['As', 'Kd']); eq(a.positions, { 'Alice @ aaa111': 'BTN', 'Bob @ bbb222': 'SB', 'Carol @ ccc333': 'BB', 'Dave @ ddd444': 'CO' });
  approx(a.invested['Carol @ ccc333'], 30, 1e-9); approx(a.invested['Alice @ aaa111'], 30, 1e-9); approx(a.invested['Bob @ bbb222'], 5, 1e-9);
  approx(a.collected['Alice @ aaa111'], 65, 1e-9);
  const b = r.hands[1];
  eq(b.id, 'PokerNow:hand0003id00'); eq(b.tableSize, 3);
  eq(b.positions, { 'Dave @ ddd444': 'BTN', 'Bob @ bbb222': 'SB', 'Carol @ ccc999': 'BB' });
  ok(!('Carol @ ccc333' in b.invested) && b.invested['Carol @ ccc999'] === 120, 'mid-hand ID change must collapse onto Carol @ ccc999');
  approx(b.invested['Bob @ bbb222'], 120, 1e-9); approx(b.collected['Carol @ ccc999'], 240, 1e-9);
  eq(b.showdown, true); eq(b.shown['Bob @ bbb222'], ['Ah', 'Js']); eq(b.shown['Carol @ ccc999'], ['Kh', 'Qs']);
  eq(b.board, ['3s', '3h', 'Kc', '8d', '2c']);
});
await test('PokerNow "to-amount" calls and "Your hand is" hero inference from matching showdown cards', () => {
  const r = parseFx('pokernow_hero_showdown.csv');
  eq(r.hands.length, 1); eq(r.skippedHands.length, 0); eq(r.unsupportedLines, 0);
  const h = r.hands[0];
  eq(h.heroName, 'Alice @ aaa111'); eq(h.autoHero, 'Alice @ aaa111'); eq(h.heroCards, ['As', 'Kd']);
  eq(h.positions, { 'Alice @ aaa111': 'BTN', 'Bob @ bbb222': 'SB', 'Carol @ ccc333': 'BB' });
  eq(h.buttonSeat, 1);
  approx(h.invested['Alice @ aaa111'], 130, 1e-9, 'raise to 30 + 40 + 60 (to-amount convention)');
  approx(h.invested['Carol @ ccc333'], 130, 1e-9); approx(h.invested['Bob @ bbb222'], 5, 1e-9);
  approx(h.collected['Alice @ aaa111'], 265, 1e-9); approx(h.pot, 265, 1e-9);
  eq(h.shown['Carol @ ccc333'], ['Kc', 'Qd']); eq(h.shown['Alice @ aaa111'], ['As', 'Kd']);
  const f = E.factsFor(h, 'Alice @ aaa111');
  approx(f.net, 135, 1e-9); ok(f.vpip && f.pfr && f.sawFlop && f.wentToShowdown && f.wonAtShowdown);
  ok(f.cbetOpp && f.cbetMade, 'Alice bet the flop as preflop raiser and got called');
  let sum = 0; for (const p in h.invested) sum += (h.collected[p] || 0) - h.invested[p]; approx(sum, 0, 1e-9);
});

console.log('== Worker core: archive ingest, dedupe, persistence errors ==');
const core = globalThis.PHH.WorkerCore;
await test('ingesting the same files twice deduplicates by (room, hand id) and keeps totals consistent', async () => {
  await core.handle({ id: 1, type: 'wipe' });
  const a = new TextEncoder().encode(readFileSync(join(FX, 'pokerstars_cash_modern_syntax.txt'), 'utf8'));
  const b = new TextEncoder().encode(readFileSync(join(FX, 'pokerstars_cash_real_old.txt'), 'utf8'));
  const r1 = await core.handle({ id: 2, type: 'ingest', files: [{ name: 'a.txt', bytes: a }, { name: 'b.txt', bytes: b }] });
  eq(r1.type, 'ingested'); eq(r1.totalHands, 2); eq(r1.added, 2); eq(r1.duplicates, 0); eq(r1.files, 2);
  const r2 = await core.handle({ id: 3, type: 'ingest', files: [{ name: 'a.txt', bytes: a }, { name: 'b.txt', bytes: b }] });
  eq(r2.totalHands, 2); eq(r2.duplicates, 2); eq(r2.added, 2, 'added is cumulative across the database session');
  eq(r2.skippedHands, 0);
  const an = await core.handle({ id: 4, type: 'analyze', hero: 'Hero', group: 'USD' });
  eq(an.type, 'analysis'); eq(an.analysis.hands, 2);
  const w = await core.handle({ id: 5, type: 'ingest', files: [{ name: 'junk.txt', bytes: new TextEncoder().encode('hello world\nnothing to see') }] });
  eq(w.totalHands, 2); eq(w.skippedHands, 1); ok(w.skippedReasons['unrecognized hand history format'] === 1);
});
await test('unknown compression formats inside a zip are reported, not dropped silently', async () => {
  // Build a tiny ZIP with a stored "readme.png" and a nested text file using the test helper
  const { zipBuild } = await importer();
  const zip = zipBuild([{ name: 'hands/one.txt', data: Buffer.from('PokerStars Hand #1: junk') }, { name: 'pics/readme.png', data: Buffer.from([1, 2, 3]) }]);
  const r = await core.handle({ id: 6, type: 'ingest', files: [{ name: 'bundle.zip', bytes: new Uint8Array(zip) }] });
  ok(r.archiveSkipped >= 1, 'png member should be listed as skipped');
  ok(r.archiveSamples.some((s) => s.name.includes('readme.png')));
});
await test('idbSave / idbLoad report a clean error when IndexedDB is missing (Node) and wipe clears state', async () => {
  const s = await core.handle({ id: 7, type: 'idbSave' });
  eq(s.type, 'idbSaved'); eq(s.ok, false); ok(typeof s.error === 'string' && s.error.length > 0);
  const l = await core.handle({ id: 8, type: 'idbLoad' });
  eq(l.type, 'idbLoaded'); eq(l.restored, false);
  const wp = await core.handle({ id: 9, type: 'wipe' });
  eq(wp.type, 'wiped');
  const an = await core.handle({ id: 10, type: 'analyze', hero: 'Hero', group: 'USD' });
  eq(an.analysis.hands, 0);
});
async function importer() { return await import('./ziphelper.mjs'); }

const failed = summary('fixtures.test');
