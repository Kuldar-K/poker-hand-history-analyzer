import { test, summary, eq, ok } from './helpers.mjs';
import { zipBuild, crc32 } from './ziphelper.mjs';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
require('../dist/archive.js');
require('../dist/parsers.js');
const A = globalThis.PHH.Archive;
const P = globalThis.PHH.Parsers;
const enc = new TextEncoder();
const dec = new TextDecoder();

console.log('== Pure-JS raw inflate fallback ==');
await test('inflateRawJS round-trips zlib deflate-raw output (text, binary, repetitive, empty)', () => {
  const cases = [
    Buffer.from(''),
    Buffer.from('hello hello hello hello hello world'),
    Buffer.from('PokerStars Hand #1: Hold\'em No Limit ($0.05/$0.10 USD)\n'.repeat(300)),
    Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 37 + 11) & 0xFF)),
    Buffer.from('a'.repeat(70000))
  ];
  for (const raw of cases) {
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    const out = A.inflateRawJS(new Uint8Array(deflated));
    eq(out.length, raw.length, 'inflated length');
    ok(Buffer.from(out).equals(raw), 'inflated bytes must match original');
  }
});
await test('inflateRawJS handles stored blocks and levels 0..9', () => {
  const raw = Buffer.from('stored block data '.repeat(40));
  for (const level of [0, 1, 6, 9]) {
    const out = A.inflateRawJS(new Uint8Array(zlib.deflateRawSync(raw, { level })));
    ok(Buffer.from(out).equals(raw), 'level ' + level);
  }
});
await test('inflateRaw rejects truncated or corrupt streams', () => {
  const deflated = zlib.deflateRawSync(Buffer.from('some data that should survive intact'));
  let threw = false;
  try { A.inflateRawJS(new Uint8Array(deflated.subarray(0, deflated.length - 6))); } catch (e) { threw = true; }
  ok(threw, 'truncated input must throw');
  threw = false;
  try { A.inflateRawJS(new Uint8Array([0x07, 0x00])); } catch (e) { threw = true; }
  ok(threw, 'invalid block type must throw');
});
await test('inflateRaw (public, native-or-fallback) matches for random-ish payload', async () => {
  const raw = Buffer.from(Array.from({ length: 20000 }, (_, i) => (i * i * 7 + 3) & 0xFF));
  const deflated = zlib.deflateRawSync(raw);
  const out = await A.inflateRaw(new Uint8Array(deflated), 'deflate-raw');
  ok(out instanceof Uint8Array);
  ok(Buffer.from(out).equals(raw));
  eq(A.capabilities().nativeGzip, true, 'Node exposes native gzip DecompressionStream');
});

console.log('== GZIP ==');
await test('gunzip handles a gzip file produced by zlib (with filename header)', async () => {
  const text = 'PokerStars Hand #42: Hold\'em No Limit ($0.25/$0.50 USD)\n' .repeat(50);
  const gz = zlib.gzipSync(Buffer.from(text));
  const out = await A.gunzip(new Uint8Array(gz));
  eq(dec.decode(out), text);
});

console.log('== ZIP central-directory reader ==');
await test('readZip reads stored and deflated members, including UTF-8 names', async () => {
  const zip = zipBuild([
    { name: 'hands/pokerstars.txt', data: 'PS TEXT ' + 'x'.repeat(200), method: 0 },
    { name: 'hands/ggpoker.txt', data: 'GG TEXT ' + 'y'.repeat(2000), method: 8 },
    { name: 'данные/coinpoker.txt', data: 'CP TEXT ünïcødé', method: 8 }
  ]);
  const res = await A.readZip(new Uint8Array(zip));
  eq(res.entries.length, 3); eq(res.skipped.length, 0);
  const byName = Object.fromEntries(res.entries.map((e) => [e.name, dec.decode(e.data)]));
  ok(byName['hands/pokerstars.txt'].startsWith('PS TEXT'));
  ok(byName['hands/ggpoker.txt'].startsWith('GG TEXT'));
  eq(byName['данные/coinpoker.txt'], 'CP TEXT ünïcødé');
});
await test('expandFiles walks nested zips and .gz members and reports unsupported members', async () => {
  const innerTxt = 'PokerStars Hand #900: Hold\'em No Limit ($0.05/$0.10 USD) - 2026/01/01 00:00:00 ET';
  const gzMember = zlib.gzipSync(Buffer.from('GG gz hand text'));
  const innerZip = zipBuild([
    { name: 'day2.txt', data: innerTxt, method: 8 },
    { name: 'skip.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]), method: 0 },
    { name: 'more.txt.gz', data: gzMember, method: 0 }
  ]);
  const outer = zipBuild([
    { name: 'day1.txt', data: 'first day text', method: 0 },
    { name: 'nested/inner.zip', data: innerZip, method: 8 },
    { name: 'notes.md', data: '# not hands', method: 0 },
    { name: 'empty-dir/', data: '', method: 0 }
  ]);
  const res = await A.expandFiles([{ name: 'bundle.zip', bytes: new Uint8Array(outer) }]);
  const names = res.files.map((f) => f.name).sort();
  eq(names, ['day1.txt', 'day2.txt', 'more.txt']);
  ok(res.files.some((f) => dec.decode(f.bytes) === innerTxt));
  ok(res.skipped.some((s) => s.name.includes('skip.png') && /unsupported file type/.test(s.reason)));
  ok(res.skipped.some((s) => s.name.includes('notes.md')), 'markdown must be reported as skipped');
});
await test('expandFiles treats a .txt.gz or gzip-magic file as gzip regardless of name', async () => {
  const gz = zlib.gzipSync(Buffer.from('gzipped hand history'));
  const a = await A.expandFiles([{ name: 'session.txt.gz', bytes: new Uint8Array(gz) }]);
  eq(a.files.length, 1); eq(a.files[0].name, 'session.txt'); eq(dec.decode(a.files[0].bytes), 'gzipped hand history');
  const b = await A.expandFiles([{ name: 'mystery.bin', bytes: new Uint8Array(gz) }]);
  eq(b.files.length, 1); eq(b.files[0].name, 'mystery.txt'); eq(dec.decode(b.files[0].bytes), 'gzipped hand history');
});
await test('expandFiles rejects a corrupt zip and an unsupported extension with reasons', async () => {
  const res = await A.expandFiles([{ name: 'broken.zip', bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]) }, { name: 'photo.jpg', bytes: new Uint8Array([1, 2, 3]) }]);
  eq(res.files.length, 0); eq(res.skipped.length, 2);
  ok(/zip:/.test(res.skipped[0].reason)); ok(/unsupported file type \.jpg/.test(res.skipped[1].reason));
});
await test('end-to-end: a ZIP holding real fixtures parses to the same hands as loose files', async () => {
  const ps = readFileSync(join(here, 'fixtures', 'pokerstars_cash_modern_syntax.txt'));
  const acrGz = zlib.gzipSync(readFileSync(join(here, 'fixtures', 'acr_wpn_modern_cash_real.txt')));
  const zip = zipBuild([
    { name: 'pstars/hh.txt', data: ps, method: 8 },
    { name: 'acr/hand.txt.gz', data: acrGz, method: 0 }
  ]);
  const exp = await A.expandFiles([{ name: 'all.zip', bytes: new Uint8Array(zip) }]);
  eq(exp.files.length, 2);
  const all = [];
  for (const f of exp.files) all.push(...P.parseText(f.bytes).hands);
  eq(all.length, 2);
  eq(all.map((h) => h.id).sort(), ['ACR:784383001', 'PokerStars:257180854570']);
});
await test('crc32 sanity (known vector "123456789" = 0xCBF43926)', () => {
  eq(crc32(Buffer.from('123456789')), 0xCBF43926);
});

const failed = summary('archive.test');
