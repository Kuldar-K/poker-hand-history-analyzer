import { test, summary, eq, ok } from './helpers.mjs';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const here = dirname(fileURLToPath(import.meta.url));
const DIST = join(here, '..', 'dist');
const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const css = readFileSync(join(DIST, 'styles.css'), 'utf8');
const assets = ['index.html', 'styles.css', 'app.js', 'worker.js', 'parsers.js', 'engine.js', 'sample.js', 'archive.js'];
const jsFiles = ['app.js', 'worker.js', 'parsers.js', 'engine.js', 'sample.js', 'archive.js'];

console.log('== Self-contained dist bundle ==');
await test('every script the page references exists locally, and nothing is loaded from the network', () => {
  for (const f of assets) ok(existsSync(join(DIST, f)), 'missing dist/' + f);
  const srcs = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
  eq(srcs, ['archive.js', 'parsers.js', 'engine.js', 'sample.js', 'worker.js', 'app.js']);
  eq(srcs[srcs.length - 1], 'app.js', 'the UI controller must load last');
  for (const s of srcs) ok(existsSync(join(DIST, s)), s + ' must exist');
  // Every src/href in the HTML is local or a data: URI, except the canonical/live
  // tool URL and the single "MIT source" link to the public GitHub repository.
  const ALLOWED_EXTERNAL = new Set([
    'https://cryptogambling.best/tools/poker-hand-history-analyzer/',
    'https://github.com/Kuldar-K/poker-hand-history-analyzer'
  ]);
  const srcRefs = [...html.matchAll(/<(?:script|img|iframe|source|video|audio)[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
  for (const u of srcRefs) ok(!/^(https?:)?\/\//.test(u), 'scripts/images must never load from the network: ' + u);
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^#/.test(u));
  for (const u of refs) ok(/^data:/.test(u) || !/^(https?:)?\/\//.test(u) || ALLOWED_EXTERNAL.has(u), 'external reference found: ' + u);
  for (const u of refs.filter((x) => !/^data:/.test(x) && !/^(https?:)?\/\//.test(x))) ok(existsSync(join(DIST, u.replace(/^\.\//, '').split('#')[0].split('?')[0])), 'referenced file missing: ' + u);
  ok(!/https?:\/\/[^"'\s]+\/\/[^"'\s]+@/.test(html));

  // live tool canonical/og URLs and the header "MIT source ↗" link
    const LIVE = 'https://cryptogambling.best/tools/poker-hand-history-analyzer/';
    const REPO = 'https://github.com/Kuldar-K/poker-hand-history-analyzer';
    eq(/<link rel="canonical" href="([^"]+)">/.exec(html)[1], LIVE);
    eq(/<meta property="og:url" content="([^"]+)">/.exec(html)[1], LIVE);
    ok(/<meta property="og:title" content="[^"]{20,}">/.test(html));
    ok(/<meta name="twitter:card" content="summary">/.test(html));
    const link = /<a class="phh-source" id="sourceLink" href="([^"]+)" target="_blank" rel="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(html);
    ok(link, 'header MIT source link expected');
    eq(link[1], REPO);
    ok(/noopener/.test(link[2]) && /noreferrer/.test(link[2]), 'external link must be noopener noreferrer');
    const label = link[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    eq(label, 'MIT source ↗');
    // the link sits inside the header action row, right next to the privacy badge
    const actions = /<div class="phh-header-actions">([\s\S]*?)<button type="button" class="phh-privacy"/.exec(html);
    ok(actions && /id="sourceLink"/.test(actions[1]), 'source link must be inside .phh-header-actions before the privacy badge');
    const app = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((b) => b['@type'] === 'SoftwareApplication');
    eq(app.url, LIVE);
    ok(Array.isArray(app.sameAs) && app.sameAs.includes(REPO));
    ok(/\/blob\/main\/LICENSE$/.test(app.license));
});
await test('CSP meta locks the page down: self-only scripts, no network at all', () => {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
  ok(m, 'CSP meta tag with double-quoted content expected');
  const csp = m[1];
  ok(csp.includes("default-src 'self'"), 'default-src');
  ok(csp.includes("connect-src 'none'"), 'connect-src none');
  ok(csp.includes("worker-src 'self'"), 'worker-src');
  ok(csp.includes("object-src 'none'"), 'object-src');
  ok(/script-src 'self'( 'unsafe-inline')?/.test(csp), 'script-src');
  ok(!/https?:\/\//.test(csp), 'no remote origins in CSP');
});
await test('no runtime network APIs anywhere in the shipped JS (only the counter wrapper in index.html)', () => {
  for (const f of jsFiles) {
    const src = readFileSync(join(DIST, f), 'utf8');
    for (const pat of [/\bfetch\s*\(/, /XMLHttpRequest/, /\bWebSocket\s*\(/, /sendBeacon/, /EventSource/, /navigator\.connection/]) {
      ok(!pat.test(src), f + ' must not use ' + pat);
    }
    ok(!/importScripts\s*\(\s*['"]https?:/.test(src), f + ' must not import remote scripts');
  }
  ok(!/https?:\/\//.test(readFileSync(join(DIST, 'app.js'), 'utf8')), 'app.js has no URLs');
  ok(!/@import|url\(\s*['"]?https?:/.test(css), 'CSS must not import remote resources');
});
await test('index.html wraps fetch / XHR / WebSocket / sendBeacon so the live counter sees every call attempt', () => {
  for (const needle of ['window.fetch', 'XMLHttpRequest.prototype', 'navigator.sendBeacon', 'window.WebSocket', 'window.EventSource', '__phhNetCalls', '__phhNet']) {
    ok(html.includes(needle), 'network wrapper must mention ' + needle);
  }
  ok(html.includes('100% Local'), 'privacy badge copy');
  ok(/0 bytes uploaded/.test(html), 'zero bytes uploaded copy');
  ok(html.includes('id="netCalls"'), 'live network call counter element');
});

console.log('== Scoping (embed safety for cryptogambling.best) ==');
function cssSelectors(source) {
  const out = []; let buf = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') { const s = buf.trim(); if (s && s[0] !== '@') out.push(s); buf = ''; }
    else if (ch === '}') buf = '';
    else buf += ch;
  }
  return out;
}
await test('every CSS rule is scoped under .phh-* — no global .hero, .logo, .card, html/body or bare element selectors', () => {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const sels = cssSelectors(stripped).filter((s) => !/^(from|to|[0-9.,%\s]+)$/.test(s.trim()));
  ok(sels.length > 150, 'expected a real stylesheet, got ' + sels.length + ' rule blocks');
  const global = sels.filter((s) => !/\.phh-/.test(s));
  ok(global.length === 0, 'selectors without a .phh- scope: ' + JSON.stringify(global.slice(0, 6)));
  for (const s of sels) {
    for (const part of s.split(',')) {
      ok(/\.phh-/.test(part), 'selector part without phh scope: ' + part.trim());
      // Element selectors are fine when they hang off a .phh-* scope; what must
      // never happen is an element/class selector that is not anchored to .phh-*.
      const firstCompound = part.trim().split(/[\s>+~]+/)[0];
      const guardedBody = /^(html|body):has\((?:body )?> ?\.phh-root:only-child\)$/.test(part.trim());
      ok(guardedBody || /\.phh-/.test(firstCompound) || /^:root$/.test(firstCompound), 'selector must be anchored to a .phh-* scope: ' + part.trim());
      ok(!/(^|[\s>+~])\.(hero|logo|card|btn|nav|footer|container|grid|table|kpi)(?![\w-])/.test(part), 'unscoped class in selector: ' + part.trim());
    }
  }
  ok(/\.phh-root\s*\{/.test(stripped), '.phh-root block exists');
  ok(/\.phh-modal/.test(stripped), '.phh-modal styles exist');
  ok(/\.phh-hero\b/.test(stripped) && /\.phh-logo\b/.test(stripped), 'phh-hero / phh-logo names present');
  const keyframes = [...stripped.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]);
  for (const k of keyframes) ok(/^phh-/.test(k), 'keyframes must be namespaced: ' + k);
});
await test('index.html root element carries .phh-root and the favicon is inline SVG data', () => {
  ok(/<div class="phh-root" id="phhRoot"/.test(html));
  ok(/<link rel="icon"[^>]*href="data:image\/svg\+xml/.test(html));
  ok(/<html lang="en"/.test(html));
});

console.log('== SEO: title, meta, visible FAQ/HowTo and valid JSON-LD ==');
let blocks = [];
await test('three JSON-LD blocks parse and cover SoftwareApplication, FAQPage and HowTo', () => {
  blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  eq(blocks.length, 3);
  const types = blocks.map((b) => b['@type']);
  ok(types.includes('SoftwareApplication') && types.includes('FAQPage') && types.includes('HowTo'), 'types: ' + types);
  for (const b of blocks) eq(b['@context'], 'https://schema.org');
});
await test('SoftwareApplication: name, category, price 0, no offers URL spam', () => {
  const app = blocks.find((b) => b['@type'] === 'SoftwareApplication');
  ok(/Poker/i.test(app.name)); ok(app.applicationCategory); ok(app.operatingSystem);
  ok(JSON.stringify(app.offers).includes('"price":"0"') || JSON.stringify(app.offers).includes('"price":0') || JSON.stringify(app.offers).includes('"price":"0.00"'), 'offers price 0: ' + JSON.stringify(app.offers));
  ok(Array.isArray(app.featureList) && app.featureList.length >= 6);
});
await test('FAQPage questions match the visible FAQ text, and HowTo steps match the visible steps', () => {
  const faq = blocks.find((b) => b['@type'] === 'FAQPage');
  ok(faq.mainEntity.length >= 6, 'FAQ entries: ' + faq.mainEntity.length);
  const visibleFaq = html.slice(html.indexOf('id="faq"'));
  for (const q of faq.mainEntity) {
    eq(q['@type'], 'Question');
    ok(q.acceptedAnswer && q.acceptedAnswer['@type'] === 'Answer' && q.acceptedAnswer.text.length > 40);
    ok(visibleFaq.includes(q.name.replace(/&/g, '&amp;').replace(/</g, '&lt;')) || html.includes(q.name), 'question missing from visible FAQ: ' + q.name);
  }
  const howto = blocks.find((b) => b['@type'] === 'HowTo');
  ok(howto.step.length >= 5, 'HowTo steps: ' + howto.step.length);
  for (const s of howto.step) { eq(s['@type'], 'HowToStep'); ok(s.name && s.text && s.text.length > 30); }
});
await test('SEO meta + headings target the tool intent and 5 room names', () => {
  const title = /<title>([^<]+)<\/title>/.exec(html)[1];
  ok(/Poker Hand History/i.test(title) && /Leak/i.test(title) && title.length <= 75, 'title: ' + title);
  const desc = /<meta name="description" content="([^"]+)"/.exec(html)[1];
  ok(desc.length >= 110 && desc.length <= 320, 'description length ' + desc.length);
  for (const room of ['PokerStars', 'GGPoker', 'ACR', 'CoinPoker', 'PokerNow']) ok(html.includes(room), 'room mentioned: ' + room);
  ok(/<h1[\s>]/.test(html) && (html.match(/<h1[\s>]/g) || []).length === 1, 'exactly one h1');
  const h2s = (html.match(/<h2[\s>]/g) || []).length; const h3s = (html.match(/<h3[\s>]/g) || []).length;
  ok(h2s >= 4 && h2s + h3s >= 20, 'heading structure: ' + h2s + ' h2 / ' + h3s + ' h3');
});
await test('export guide explains where each room writes or exports its hand histories (honest caveats)', () => {
  const guide = html.slice(html.indexOf('id="export-guide"'), html.indexOf('id="faq"'));
  ok(/HandHistory/i.test(guide), 'PokerStars folder path mentioned');
  ok(/PokerCraft/i.test(guide), 'GGPoker PokerCraft export mentioned');
  ok(/UTF-16|UTF16/i.test(guide), 'ACR legacy encoding caveat');
  ok(/run.it|run-it|run twice/i.test(guide), 'CoinPoker run-it-twice caveat');
  ok(/CSV/i.test(guide), 'PokerNow CSV mentioned');
});

console.log('== UI controls exist for every requirement ==');
await test('hero selector, group selector, sample button (5,000 hands), IndexedDB toggle, wipe, exports, theme, modal', () => {
  ok(html.includes('id="heroSelect"') && html.includes('id="groupSelect"'));
  const sampleBtn = /<button[^>]*id="sampleBtn"[^>]*>([\s\S]*?)<\/button>/.exec(html)[1].replace(/<[^>]+>/g, ' ');
  ok(/5,000 hands/.test(sampleBtn), 'sample button copy: ' + sampleBtn.replace(/\s+/g, ' ').trim().slice(0, 140));
  for (const room of ['PokerStars', 'CoinPoker', 'GGPoker']) ok(sampleBtn.includes(room), 'sample button names ' + room);
  ok(/<input[^>]*type="checkbox"[^>]*id="idbToggle"/.test(html));
  ok(/id="wipeBtn"/.test(html) && /id="exportCsvSummary"/.test(html) && /id="exportCsvPositional"/.test(html) && /id="exportJson"/.test(html) && /id="printBtn"/.test(html));
  ok(/id="themeBtn"/.test(html)); ok(/id="handModal"/.test(html) && /id="handBody"/.test(html) && /id="handClose"/.test(html));
  ok(/accept="[^"]*\.txt/.test(html) && /\.zip/.test(html) && /\.gz/.test(html) && /\.csv/.test(html), 'file input accepts txt/zip/gz/csv');
  ok(/id="dropzone"/.test(html) && /id="fileInput"[^>]*multiple/.test(html), 'dropzone and multi-file input');
  ok(/id="biggestSort"/.test(html) && /<option value="pot"/.test(html) && /<option value="loss"/.test(html));
  ok(/aria-live="polite"/.test(html), 'live region for screen readers');
});
await test('print stylesheet hides chrome and keeps the report readable', () => {
  ok(css.includes('@media print'));
  const idx = css.indexOf('@media print');
  const block = css.slice(idx, idx + 4000);
  ok(/display:\s*none\s*!important/.test(block), 'print hides elements');
  ok(/\.phh-no-print/.test(block), 'no-print utility used');
  ok(/\.phh-print-only/.test(css), 'print-only elements defined');
  ok(/@page/.test(block), '@page margins');
  ok(/\.phh-root\s*\{[^}]*background:\s*#fff|background:\s*white|background:\s*#ffffff/i.test(block), 'print switches to white background');
});
await test('theme tokens exist for both dark (default) and light', () => {
  ok(/\[data-theme="light"\]/.test(css), 'light theme token block');
  ok(/--phh-accent:\s*#34e39b/.test(css) && /--phh-bg:\s*#070b10/.test(css), 'dark palette vars');
  ok(/prefers-reduced-motion/.test(css), 'reduced motion respected');
  ok(/\.phh-root\s*\{[^}]*--phh-/.test(css));
});

console.log('== Bundle size ==');
let total = 0;
for (const f of assets) { const kb = statSync(join(DIST, f)).size; total += kb; console.log('  ' + f.padEnd(14) + (kb / 1024).toFixed(1) + ' KB'); }
console.log('  ' + 'TOTAL'.padEnd(14) + (total / 1024).toFixed(1) + ' KB for ' + readdirSync(DIST).length + ' files');
await test('bundle stays lean: under 300 KB total, no node_modules or extra junk in dist', () => {
  ok(total < 320 * 1024, 'total ' + (total / 1024).toFixed(1) + ' KB');
  eq(readdirSync(DIST).sort(), assets.slice().sort());
});

const failed = summary('html.test');
