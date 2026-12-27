import { createRequire } from 'node:module';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
require('../dist/parsers.js');
require('../dist/engine.js');
require('../dist/sample.js');
const P = globalThis.PHH.Parsers, E = globalThis.PHH.Engine, S = globalThis.PHH.Sample;

console.log('== Benchmark: 10,000-hand parse + dedupe + summarize + analyze ==');
const gen0 = performance.now();
const g = S.generate({ ps: 4000, gg: 3500, cp: 2500 });
const genMs = performance.now() - gen0;
const mb = g.files.reduce((s, f) => s + f.text.length, 0) / (1024 * 1024);

const t0 = performance.now();
const seen = Object.create(null);
let parsed = 0, added = 0, dup = 0, skipped = 0, skippedLines = 0;
const all = [];
for (const f of g.files) {
  const res = P.parseText(f.text);
  skipped += res.skippedHands.length; skippedLines += res.unsupportedLines;
  for (const h of res.hands) {
    parsed++;
    if (seen[h.id]) { dup++; continue; }
    seen[h.id] = 1; added++; all.push(h);
  }
}
// second pass simulates an overlapping re-upload: everything must dedupe
let dup2 = 0;
for (const f of g.files) for (const h of P.parseText(f.text).hands) { if (seen[h.id]) dup2++; }
const t1 = performance.now();
const sum = E.summarize(all);
const t2 = performance.now();
const usd = E.analyze(all, { hero: sum.hero, group: 'USD' });
const t3 = performance.now();

const parseMs = t1 - t0, sumMs = t2 - t1, anMs = t3 - t2;
const totalMs = parseMs + sumMs + anMs;
console.log(`  input: ${mb.toFixed(2)} MB of hand-history text in ${g.files.length} files (generated in ${genMs.toFixed(0)} ms)`);
console.log(`  parsed ${parsed} hands -> ${added} unique (${dup} dups in first pass, ${dup2} on re-upload), ${skipped} skipped hands, ${skippedLines} skipped lines`);
console.log(`  parse+dedupe ${parseMs.toFixed(0)} ms (${Math.round(parsed / (parseMs / 1000)).toLocaleString('en-US')} hands/s) | summarize ${sumMs.toFixed(1)} ms | analyze ${anMs.toFixed(0)} ms`);
console.log(`  TOTAL ${totalMs.toFixed(0)} ms for ${added} hands (${(totalMs / added * 1000).toFixed(1)} µs/hand)`);
console.log(`  usd: hands=${usd.hands} leaks=${usd.leaks.length} aiHands=${usd.aiHands} bb100=${usd.bb100.toFixed(1)} evBB100=${usd.evBB100 == null ? 'n/a' : usd.evBB100.toFixed(1)}`);
for (const f of ['parsers.js', 'engine.js', 'sample.js', 'archive.js', 'worker.js', 'app.js', 'index.html', 'styles.css']) {
  const s = statSync(join(here, '..', 'dist', f));
  console.log(`  dist/${f.padEnd(12)} ${(s.size / 1024).toFixed(1)} KB`);
}

let failures = 0;
function check(cond, msg) { if (cond) console.log('  ok   ' + msg); else { failures++; console.log('  FAIL ' + msg); } }
check(parsed === 10000, '10,000 hands parsed');
check(added === 10000 && dup === 0 && dup2 === 10000, 'first pass unique, re-upload fully deduplicated');
check(skipped === 0 && skippedLines === 0, 'no skipped hands or lines in generated text');
check(usd.hands === 7500, 'USD group has 7,500 hands (4000 PS + 3500 GG), USDT 2,500 kept apart');
check(parseMs < 8000, 'parse throughput sane: 10k hands in under 8 s on this machine');
check(totalMs < 12000, 'total pipeline under 12 s for 10k hands');
if (failures) { console.log('\nbenchmark: ' + failures + ' failed'); process.exitCode = 1; } else console.log('\nbenchmark: all checks passed');
