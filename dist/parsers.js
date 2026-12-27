/* PHH Parsers — real-format hand history parsers for PokerStars, GGPoker,
 * ACR / WPN (incl. legacy UTF-16 and BetOnline skin), CoinPoker and PokerNow CSV.
 * Pure functions, zero dependencies. Works in a Web Worker, the page, or Node.
 *
 * Formats were checked against real exports / open-source parser test fixtures:
 *  - PokerStars: hhp fixtures, fpdb regression files
 *  - GGPoker:    fpdb-reloaded GGPokerToFpdb.py + regression files
 *  - ACR / WPN:  fpdb-reloaded WinningToFpdb.py + regression files (UTF-16LE legacy)
 *  - CoinPoker:  seanq222/hh coinpoker_test.go + public CoinPoker demo export
 *  - PokerNow:   horris-umich/pokernow-log-parser sample_session.csv + patterns.py
 */
(function (global) {
  'use strict';

  var PS = 'PokerStars', GG = 'GGPoker', ACR = 'ACR', CP = 'CoinPoker', PN = 'PokerNow';
  var ROOM_LABEL = { PokerStars: 'PokerStars', GGPoker: 'GGPoker', ACR: 'ACR / WPN', CoinPoker: 'CoinPoker', PokerNow: 'PokerNow' };
  var SYMBOL_CURRENCY = { '$': 'USD', '€': 'EUR', '£': 'GBP', '¥': 'CNY', '₮': 'USDT' };
  var ISO_CURRENCIES = { USD: 1, EUR: 1, GBP: 1, CAD: 1, AUD: 1, INR: 1, BRL: 1, CNY: 1, JPY: 1 };
  var RANKS = { '2': 0, '3': 1, '4': 2, '5': 3, '6': 4, '7': 5, '8': 6, '9': 7, 'T': 8, 'J': 9, 'Q': 10, 'K': 11, 'A': 12 };
  var SUITS = { c: 0, d: 1, h: 2, s: 3, '♣': 0, '♦': 1, '♥': 2, '♠': 3 };
  var UNICODE_SUIT = { '♣': 'c', '♦': 'd', '♥': 'h', '♠': 's' };

  /* ------------------------------------------------------------------ */
  /* Small utilities                                                     */
  /* ------------------------------------------------------------------ */
  function num(s) {
    if (typeof s === 'number') return isFinite(s) ? s : 0;
    if (s == null) return 0;
    var v = parseFloat(String(s).replace(/,/g, '').replace(/\u2212/g, '-'));
    return isFinite(v) ? v : 0;
  }
  function round2(x) { return Math.round((x + Number.EPSILON) * 100) / 100; }

  function normalizeText(t) {
    return String(t).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  }

  function decodeBytes(bytes) {
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return new TextDecoder('utf-8').decode(bytes.subarray(3));
    // UTF-16 without BOM (ACR legacy exports are often UTF-16LE): lots of NUL bytes
    var n = Math.min(bytes.length, 512), zeros = 0;
    for (var i = 0; i < n; i++) if (bytes[i] === 0) zeros++;
    if (bytes.length > 16 && zeros > n * 0.2) {
      // pick endianness by looking at where NULs sit in ASCII-heavy text
      var evenZero = 0, oddZero = 0;
      for (var k = 0; k < n; k++) if (bytes[k] === 0) { if (k % 2 === 0) evenZero++; else oddZero++; }
      return new TextDecoder(oddZero >= evenZero ? 'utf-16le' : 'utf-16be').decode(bytes);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  function decodeText(input) {
    if (typeof input === 'string') return normalizeText(input);
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    return normalizeText(decodeBytes(bytes));
  }

  function normCard(tok) {
    if (!tok) return null;
    var s = String(tok).trim().replace(/^\[|\]$/g, '').replace(/10/g, 'T');
    if (s.length < 2) return null;
    var r = s[0].toUpperCase(), su = s[s.length - 1].toLowerCase();
    if (r === '1' && s[1] === '0') { r = 'T'; su = s[s.length - 1].toLowerCase(); }
    if (!(r in RANKS)) return null;
    var mapped = UNICODE_SUIT[su] || su;
    if (!(mapped in SUITS)) return null;
    return r + mapped;
  }

  function cardsFrom(str) {
    if (!str) return [];
    var raw = String(str).replace(/[,\[\]\(\)]/g, ' ').split(/\s+/), out = [];
    for (var i = 0; i < raw.length; i++) {
      var c = normCard(raw[i]);
      if (c) out.push(c);
    }
    return out;
  }

  function cardsFromUnicodeList(str) {
    // "A♥, J♠" or "A♠, K♦" or "10♦, 9♣" (PokerNow style)
    if (!str) return [];
    var parts = String(str).replace(/\.$/, '').split(/[,\s]+/), out = [];
    for (var i = 0; i < parts.length; i++) {
      var c = normCard(parts[i]);
      if (c) out.push(c);
    }
    return out;
  }

  function parseDateMs(str) {
    var m = /(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[^\d]+)(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(str || ''));
    if (!m) return Date.UTC(2000, 0, 1);
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  }

  /* ------------------------------------------------------------------ */
  /* Positions                                                           */
  /* ------------------------------------------------------------------ */
  function labelOrder(n) {
    // Order of labels clockwise starting from the button, grouped as EP / MP / CO.
    var labels = [];
    if (n <= 2) return n === 2 ? ['BTN', 'BB'] : ['BTN'];
    labels[0] = 'BTN'; labels[1] = 'SB'; labels[2] = 'BB';
    for (var i = 3; i < n; i++) labels[i] = i === n - 1 ? 'CO' : (i === 3 ? 'EP' : 'MP');
    return labels;
  }

  /* active: [{n|name, seat, sitOut}] ; returns {name: pos} plus ordered list */
  function assignPositions(active, buttonSeat, opts) {
    opts = opts || {};
    var ps = active.slice().sort(function (a, b) { return a.seat - b.seat; });
    var n = ps.length, res = {}, order = [];
    if (!n) return { positions: res, order: order };
    var start = -1;
    if (opts.deadButton && opts.sbSeat != null) {
      // best effort: button sits immediately before the small blind
      var idxSb = -1;
      for (var s = 0; s < n; s++) if (ps[s].seat === opts.sbSeat) idxSb = s;
      if (idxSb >= 0) start = (idxSb - 1 + n) % n;
    }
    if (start < 0) {
      for (var i = 0; i < n; i++) if (ps[i].seat >= (buttonSeat || 0)) { start = i; break; }
      if (start < 0) start = 0;
    }
    for (var k = 0; k < n; k++) order.push(ps[(start + k) % n]);
    var labels = labelOrder(n);
    for (var j = 0; j < n; j++) {
      var nm = order[j].n || order[j].name;
      res[nm] = labels[j];
    }
    return { positions: res, order: order };
  }

  /* ------------------------------------------------------------------ */
  /* Header parsing                                                      */
  /* ------------------------------------------------------------------ */
  function parseStakes(str) {
    var m = /([\$€£¥₮]?)\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*\/\s*[\$€£¥₮]?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/.exec(str);
    if (!m) return null;
    return { sym: m[1] || '', sb: num(m[2]), bb: num(m[3]) };
  }

  function currencyFromText(text, sym) {
    var m = /\b(USD|EUR|GBP|CAD|AUD|INR|BRL|CNY|JPY)\b/.exec(text);
    if (m) return m[1];
    if (/\bT\$\b/.test(text)) return 'PLAY';
    if (sym && SYMBOL_CURRENCY[sym]) return SYMBOL_CURRENCY[sym];
    return 'USD';
  }

  function psHeader(handId, rest) {
    var isTournament = /^Tournament #/.test(rest);
    if (!/Hold'?em\s+No\s+Limit/i.test(rest)) {
      return { skip: /Hold'?em/i.test(rest) ? 'unsupported betting structure' : 'unsupported game variant' };
    }
    var parens = rest.match(/\(([^)]*\d[^)]*)\)/g) || [], stakes = null;
    for (var i = parens.length - 1; i >= 0; i--) {
      if (/^\(\s*\d{4}\/\d/.test(parens[i])) continue; // a date like (ET) or (2021/...) shouldn't be stakes
      var s = parseStakes(parens[i]);
      if (s && s.bb > 0) { stakes = s; break; }
    }
    if (!stakes) return { skip: 'missing stakes' };
    var currency = isTournament ? 'TOURNEY' : currencyFromText(rest, stakes.sym);
    var dm = /(\d{4}\/\d{1,2}\/\d{1,2}.*)$/.exec(rest);
    var dateStr = dm ? dm[1] : '';
    return { isTournament: isTournament, currency: currency, sb: stakes.sb, bb: stakes.bb, ante: 0, dateStr: dateStr, ts: parseDateMs(dateStr) };
  }

  function ggHeader(handId, rest) {
    var isTournament = /Tournament #\d+/.test(rest);
    if (!/(Hold'?em|ShortDeck|Omaha|PLO)/i.test(rest)) return { skip: 'unsupported game variant' };
    if (!/Hold'?em\s+No\s+Limit/i.test(rest)) return { skip: /Hold'?em/i.test(rest) ? 'unsupported betting structure' : 'unsupported game variant' };
    var parens = rest.match(/\(([^)]*)\)/g) || [], stakes = null, ante = 0;
    for (var i = 0; i < parens.length; i++) {
      var p = parens[i];
      if (!/\d[^)]*\/[^)]*\d/.test(p)) continue;
      var am = /ante\s*[\$€£¥₮]?\s*([\d.,]+)/i.exec(p);
      if (am) ante = num(am[1]);
      var s = parseStakes(p);
      if (s && s.bb > 0) { stakes = s; break; }
    }
    if (!stakes) return { skip: 'missing stakes' };
    var currency = isTournament ? 'TOURNEY' : currencyFromText(rest, stakes.sym);
    var dm = /(\d{4}\/\d{1,2}\/\d{1,2}[^\]]*?)\s*$/.exec(rest);
    var dateStr = dm ? dm[1].trim() : '';
    return { isTournament: isTournament, currency: currency, sb: stakes.sb, bb: stakes.bb, ante: ante, dateStr: dateStr, ts: parseDateMs(dateStr) };
  }

  function cpHeader(handId, rest) {
    var isTournament = /Tournament/i.test(rest);
    if (!/^Hold'?em\s+No\s+Limit/i.test(rest)) {
      return { skip: /Hold'?em/i.test(rest) ? 'unsupported betting structure' : 'unsupported game variant' };
    }
    var pm = /\(([^)]*\d[^)]*\/[^)]*\d[^)]*)\)/.exec(rest);
    if (!pm) return { skip: 'missing stakes' };
    var stakes = parseStakes(pm[1]);
    if (!stakes || !stakes.bb) return { skip: 'missing stakes' };
    var anteM = /Ante\s*[^\d]*([\d.,]+)/i.exec(pm[1]);
    var currency = isTournament ? 'TOURNEY' : (stakes.sym ? (SYMBOL_CURRENCY[stakes.sym] || 'USDT') : 'USDT');
    var dm = /(\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}[^\n]*?)\s*$/.exec(rest);
    var dateStr = dm ? dm[1].trim() : '';
    return { isTournament: isTournament, currency: currency, sb: stakes.sb, bb: stakes.bb, ante: anteM ? num(anteM[1]) : 0, dateStr: dateStr, ts: parseDateMs(dateStr) };
  }

  function wpnNewHeader(handId, rest) {
    var isTournament = /Tournament #\d+/.test(rest);
    if (!/(Holdem|Hold'em)\s*\(\s*No\s+Limit\s*\)/i.test(rest)) {
      return { skip: /Holdem|Hold'em/i.test(rest) ? 'unsupported betting structure' : 'unsupported game variant' };
    }
    var tail = rest.replace(/^.*?\(\s*No\s+Limit\s*\)\s*-?\s*/i, '');
    var sm = /(?:Level\s*[A-Za-z0-9]+\s*)?\(?\s*\$?\s*([0-9][0-9,.]*)\s*\/\s*\$?\s*([0-9][0-9,.]*)\s*\)?(?=\s*-|\s*$)/.exec(tail);
    if (!sm) sm = /(?:Level\s*[A-Za-z0-9]+\s*)?\(?\s*\$?\s*([0-9][0-9,.]*)\s*\/\s*\$?\s*([0-9][0-9,.]*)/.exec(tail);
    if (!sm) return { skip: 'missing stakes' };
    var dm = /(\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?[^\n]*?)\s*$/.exec(rest);
    var dateStr = dm ? dm[1].trim() : '';
    return { isTournament: isTournament, currency: isTournament ? 'TOURNEY' : 'USD', sb: num(sm[1]), bb: num(sm[2]), ante: 0, dateStr: dateStr, ts: parseDateMs(dateStr) };
  }

  function wpnOldHeader(lines, room) {
    // lines: first is "Game started at: ...", second is "Game ID: ..."
    var ds = '', idLine = '', handId = '';
    for (var i = 0; i < lines.length; i++) {
      if (/^Game started at:/.test(lines[i])) ds = lines[i].replace(/^Game started at:\s*/, '');
      if (/^Game ID:/.test(lines[i]) && !handId) {
        idLine = lines[i];
        var im = /^Game ID:\s*(\d+)\s+([\d.]+)\/([\d.]+)\s+(.*)$/.exec(lines[i]);
        if (!im) continue;
        handId = im[1];
      }
    }
    if (!handId) return { skip: 'bad header' };
    var im2 = /^Game ID:\s*(\d+)\s+([\d.]+)\/([\d.]+)\s+(.*)$/.exec(idLine);
    var sbS = im2[2], bbS = im2[3], rest = im2[4];
    if (!/\(Hold'?em\)\s*$/.test(rest)) {
      return { skip: /Hold'?em/i.test(rest) ? 'unsupported betting structure' : 'unsupported game variant' };
    }
    var isTournament = /Tournament/i.test(rest) || (/Table\s+\d+/i.test(rest) && sbS.indexOf('.') < 0 && bbS.indexOf('.') < 0);
    return { handId: handId, isTournament: isTournament, currency: isTournament ? 'TOURNEY' : 'USD', sb: num(sbS), bb: num(bbS), ante: 0, dateStr: ds, ts: parseDateMs(ds) };
  }

  /* ------------------------------------------------------------------ */
  /* Block splitting                                                     */
  /* ------------------------------------------------------------------ */
  function isHandStart(line) {
    return /^PokerStars(?:\.\w+)?(?:\s+[A-Za-z]+)?\s+(?:Hand|Game)\s+#\d+:/.test(line) ||
      /^Poker Hand #[A-Za-z]{0,3}\d+:/.test(line) ||
      /^CoinPoker Hand #\d+:/.test(line) ||
      /^(?:Game )?Hand #\d+\s*-\s/.test(line) ||
      /^BetOnline Poker Game #\d+:/.test(line) ||
      /^Game started at:\s/.test(line);
  }

  function splitText(text) {
    var lines = text.split('\n'), blocks = [], cur = null, junk = 0;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (isHandStart(line)) {
        if (cur) blocks.push(cur.join('\n'));
        cur = [lines[i]];
      } else if (cur) {
        cur.push(lines[i]);
      } else if (line) {
        junk++;
      }
    }
    if (cur) blocks.push(cur.join('\n'));
    return { blocks: blocks, junkLines: junk };
  }

  function detectRoom(lines) {
    var first = (lines[0] || '').trim(), second = (lines[1] || '').trim();
    if (/^PokerStars/.test(first)) return PS;
    if (/^Poker Hand #/.test(first)) return GG;
    if (/^CoinPoker Hand #/.test(first)) return CP;
    if (/^BetOnline Poker Game #/.test(first)) return ACR;
    if (/^(Game )?Hand #\d+\s*-\s/.test(first)) return ACR;
    if (/^Game started at:/.test(first)) return ACR;
    if (/^Game started at:/.test(second)) return ACR;
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Hand object helpers                                                 */
  /* ------------------------------------------------------------------ */
  function newHand(room, handId, meta) {
    return {
      id: room + ':' + handId,
      room: room, handId: String(handId), game: 'NLHE',
      isTournament: !!meta.isTournament, currency: meta.currency || 'USD',
      sb: meta.sb || 0, bb: meta.bb || 1, ante: meta.ante || 0,
      date: meta.dateStr || '', ts: meta.ts || 0,
      table: '', maxSeats: 0, buttonSeat: 0,
      players: [], dealtIn: [], positions: {}, tableSize: 0,
      heroCards: null, heroName: null, ownerCards: null, autoHero: null, ownerName: null,
      board: [], actions: [], invested: {}, collected: {}, shown: {}, folded: {},
      showdown: false, pot: 0, rake: 0, flags: {}, ignored: 0,
      _street: 0, _streetPut: {}, _inSummary: false, _dead: false, _rit: false,
      _recv: {}, _sbPoster: null, _bbPoster: null, _wpSummary: null, _summaryPot: 0, _summaryRake: 0,
      _dealerName: null, _deadButton: false, _seenTable: false, _retStreets: {}
    };
  }

  function addAction(h, p, t, amt, allIn, kind) {
    if (!p) return;
    amt = round2(Math.max(0, amt || 0));
    if (!(p in h.invested)) h.invested[p] = 0;
    if (!(p in h._streetPut)) h._streetPut[p] = 0;
    var a = { s: h._street, p: p, t: t, a: amt };
    if (allIn) a.allIn = true;
    if (kind) a.k = kind;
    h.actions.push(a);
    h.invested[p] = round2(h.invested[p] + amt);
    h._streetPut[p] = round2(h._streetPut[p] + amt);
  }

  function raiseTo(h, p, to, allIn) {
    var cur = h._streetPut[p] || 0;
    var add = round2(to - cur);
    if (!(add > 0)) add = 0;
    addAction(h, p, 'raise', add, allIn);
    return add;
  }

  function subtractInvested(h, p, amt) {
    if (!p || !(amt > 0)) return;
    if (!h._retStreets) h._retStreets = {};
    h._retStreets[h._street] = true;
    h.invested[p] = round2((h.invested[p] || 0) - amt);
    if (h.invested[p] < 0) h.invested[p] = 0;
    h._streetPut[p] = round2((h._streetPut[p] || 0) - amt);
    if (h._streetPut[p] < 0) h._streetPut[p] = 0;
  }

  function addCollected(h, p, amt) {
    if (!p || !(amt > 0)) return;
    h.collected[p] = round2((h.collected[p] || 0) + amt);
  }

  function addShown(h, p, cards) {
    if (!p || !cards || !cards.length) return;
    if (cards.length >= 2) h.shown[p] = [cards[0], cards[1]];
    else if (!h.shown[p]) h.shown[p] = cards.slice();
  }

  function cardListFromBrackets(tail) {
    var re = /\[([^\]]*)\]/g, m, last = null;
    while ((m = re.exec(tail))) last = m[1];
    return last ? cardsFrom(last) : [];
  }

  /* ------------------------------------------------------------------ */
  /* Per-room header dispatch                                            */
  /* ------------------------------------------------------------------ */
  function headerFor(room, lines) {
    var first = lines[0].trim(), m;
    if (room === PS) {
      m = /^PokerStars(?:\.\w+)?(?:\s+[A-Za-z]+)?\s+(?:Hand|Game)\s+#(\d+):\s*(.*)$/.exec(first);
      if (!m) return { skip: 'bad header' };
      var meta = psHeader(m[1], m[2]); meta.handId = m[1]; return meta;
    }
    if (room === GG) {
      m = /^Poker Hand #([A-Za-z]{0,3}\d+):\s*(.*)$/.exec(first);
      if (!m) return { skip: 'bad header' };
      var g = ggHeader(m[1], m[2]); g.handId = m[1]; return g;
    }
    if (room === CP) {
      m = /^CoinPoker Hand #(\d+):\s*(.*)$/.exec(first);
      if (!m) return { skip: 'bad header' };
      var c = cpHeader(m[1], m[2]); c.handId = m[1]; return c;
    }
    if (room === ACR) {
      if (/^BetOnline Poker Game #/.test(first)) {
        m = /^BetOnline Poker Game #(\d+):\s*(.*)$/.exec(first);
        var b = psHeader(m[1], m[2]); if (b.skip) b.skip = b.skip; b.handId = m[1]; b.betOnline = true; return b;
      }
      if (/^(Game )?Hand #\d+\s*-\s/.test(first)) {
        m = /^(?:Game )?Hand #(\d+)\s*-\s*(.*)$/.exec(first);
        var w = wpnNewHeader(m[1], m[2]); w.handId = m[1]; return w;
      }
      if (/^Game started at:/.test(first)) {
        var o = wpnOldHeader(lines, ACR);
        o.oldWpn = true; return o;
      }
      return { skip: 'bad header' };
    }
    return { skip: 'unrecognized room' };
  }

  /* ------------------------------------------------------------------ */
  /* Text hand line consumption                                          */
  /* ------------------------------------------------------------------ */
  var AMT = '([0-9][0-9,]*(?:\\.[0-9]+)?)';
  var CUR = '([\\$€£¥₮]?)';

  function consumeLine(h, rawLine, room) {
    var line = rawLine.trim();
    if (!line) return;
    if (h._dead) return;

    /* ---- street markers ---- */
    var mm = /^\*\*\*\s*(HOLE CARDS|FLOP|TURN|RIVER|SHOW ?DOWN|SUMMARY|FIRST (?:FLOP|TURN|RIVER|SHOW ?DOWN)|SECOND (?:FLOP|TURN|RIVER|SHOW ?DOWN))\s*\*\*\*(.*)$/i.exec(line);
    if (mm) {
      var kind = mm[1].toUpperCase(), tail = mm[2] || '';
      if (/^SECOND /.test(kind)) { h._dead = true; h._rit = true; return; }
      if (/^FIRST /.test(kind)) { h._rit = true; kind = kind.replace(/^FIRST\s+/, ''); }
      if (kind === 'HOLE CARDS') { h._street = 0; return; }
      if (kind === 'FLOP') {
        h._street = 1; h._streetPut = {};
        var fc = cardListFromBrackets(tail);
        if (fc.length >= 3) h.board = fc.slice(0, 3);
        return;
      }
      if (kind === 'TURN') {
        h._street = 2; h._streetPut = {};
        var tc = cardListFromBrackets(tail);
        if (tc.length) { if (h.board.length < 3) h.board = tc.slice(0, 3); if (tc.length >= 4) h.board = tc.slice(0, 4); else if (h.board.length < 4) h.board.push(tc[tc.length - 1]); }
        return;
      }
      if (kind === 'RIVER') {
        h._street = 3; h._streetPut = {};
        var rc = cardListFromBrackets(tail);
        if (rc.length) { if (rc.length >= 5) h.board = rc.slice(0, 5); else if (h.board.length < 5) h.board.push(rc[rc.length - 1]); }
        return;
      }
      if (/^SHOW ?DOWN$/.test(kind)) { h._street = 4; h.showdown = true; return; }
      if (kind === 'SUMMARY') { h._street = 5; h._inSummary = true; return; }
      return;
    }

    /* ---- legacy WPN summary separator ---- */
    if (room === ACR && /^-{3,}\s*Summary\s*-{3,}$/i.test(line)) { h._inSummary = true; h._street = 5; return; }
    if (room === ACR && /^(?:Main pot|Side pot)\b.*\|/.test(line)) return;

    /* ---- summary ---- */
    if (h._inSummary) { consumeSummary(h, line, room); return; }

    /* ---- table line ---- */
    var m;
    if (!h._seenTable) {
      if ((m = /^Table(?: ID)? '(.+?)' (\d+)-[Mm]ax(?: \(Play Money\))?(?:,)?(?:\s*Seat #(\d+) is the button)?/.exec(line)) ||
          (room === ACR && !h.flags.betOnline && (m = /^(.+?) (\d+)-max Seat #(\d+) is the button$/.exec(line)))) {
        h.table = m[1]; h.maxSeats = +m[2]; h._seenTable = true;
        if (m[3]) h.buttonSeat = +m[3];
        if (/\(Play Money\)/.test(line) && room !== PS) h.currency = 'PLAY';
        return;
      }
      if (room === PS && /\(Play Money\)/.test(line) && h._seenTable) { h.currency = 'PLAY'; }
      if (room === ACR && /^Seat (\d+) is the button$/.test(line)) {
        h.buttonSeat = +line.replace(/\D/g, ''); h._seenTable = true; return;
      }
    }

    /* ---- seats ---- */
    if ((m = /^Seat (\d+): (.+?) \(([^()]*\d[^()]*)\)(.*)$/.exec(line))) {
      var seatName = m[2].trim(), inside = m[3], tail = m[4] || '';
      var am = /([0-9][0-9,]*(?:\.[0-9]+)?)/.exec(inside.replace(/^[^\d]*/, ''));
      var stack = am ? num(am[1]) : 0;
      var sit = /sitting out/i.test(tail);
      if (tail.indexOf('- The button') >= 0 || /\(button\)/.test(tail) && !h._inSummary) { /* button noted on seat line (BetOnline) */ h.buttonSeat = +m[1]; }
      if (!h.players.some(function (p) { return p.n === seatName; })) {
        h.players.push({ n: seatName, seat: +m[1], stack: stack, sitOut: sit });
      }
      if (!sit) { /* dealt-ness is worked out at finalize */ }
      return;
    }

    /* ---- posts ---- */
    if ((m = /^(.+?)(?::| )\s?posts (?:the )?(ante|small blind|big blind|dead blind|dead|straddle|button blind|small & big blinds)\s*[\$€£¥₮]?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i.exec(line))) {
      var pp = m[1].trim(), kindP = m[2].toLowerCase(), amtP = num(m[3]);
      var kp = kindP === 'small blind' ? 'sb' : kindP === 'big blind' ? 'bb' : (kindP === 'ante' ? 'ante' : (kindP === 'dead' || kindP === 'dead blind' ? 'dead' : (kindP === 'straddle' ? 'straddle' : 'other')));
      if (kindP === 'small & big blinds') { addAction(h, pp, 'post', amtP, false, 'other'); if (!h._sbPoster) h._sbPoster = pp; h._bbPoster = pp; }
      else {
        addAction(h, pp, 'post', amtP, false, kp);
        if (kindP === 'small blind') h._sbPoster = pp;
        else if (kindP === 'big blind') h._bbPoster = pp;
        else if (kindP === 'ante' && !h.ante) h.ante = amtP;
      }
      return;
    }
    // legacy WPN posts
    if (room === ACR && (m = /^Player (.+?) (has small blind|has big blind|posts|ante|posts ante) \(([0-9][0-9,.]*)\)$/.exec(line))) {
      var k = m[2], amtW = num(m[3]);
      addAction(h, m[1], 'post', amtW, false, k === 'has small blind' ? 'sb' : k === 'has big blind' ? 'bb' : 'other');
      if (k === 'has small blind') h._sbPoster = m[1];
      else if (k === 'has big blind') h._bbPoster = m[1];
      return;
    }
    if ((m = /^(.+?): ante processed ([0-9.]+)$/.exec(line))) {
      if (num(m[2]) > 0) addAction(h, m[1], 'post', num(m[2]));
      return;
    }

    /* ---- dealt / received cards ---- */
    if ((m = /^Dealt to (.+?)(?:\s+\[([^\]]*)\])?\s*$/.exec(line))) {
      var dn = m[1].trim();
      if (h.dealtIn.indexOf(dn) < 0) h.dealtIn.push(dn);
      var dc = m[2] ? cardsFrom(m[2]) : [];
      if (dc.length >= 2 && !h.heroCards) { h.heroCards = dc.slice(0, 2); h.heroName = dn; }
      return;
    }
    if (room === ACR && (m = /^Player (.+?) received (?:a )?card:?\s*(?:\[([^\]]+)\])?/.exec(line))) {
      var rn = m[1];
      if (h.dealtIn.indexOf(rn) < 0) h.dealtIn.push(rn);
      if (m[2]) {
        var rcards = cardsFrom(m[2]);
        if (!h._recv[rn]) h._recv[rn] = [];
        for (var ri = 0; ri < rcards.length && h._recv[rn].length < 2; ri++) h._recv[rn].push(rcards[ri]);
        if (h._recv[rn].length >= 2 && !h.heroCards) { h.heroCards = h._recv[rn].slice(0, 2); h.heroName = rn; }
      }
      return;
    }

    /* ---- collects / returns / shows ---- */
    if ((m = /^(.+?) collected \$?\s*€?\s*£?\s*¥?\s*₮?\s*([0-9][0-9,]*(?:\.[0-9]+)?) (?:from|in) (?:the )?(?:main pot|side pot|pot)/.exec(line)) ||
        (m = /^(.+?) collected ([0-9][0-9,]*(?:\.[0-9]+)?) (?:from|in) (?:the )?(?:main pot|side pot|pot)/.exec(line))) {
      addCollected(h, m[1].trim(), num(m[2])); return;
    }
    if ((m = /^Uncalled bet \(([\$€£¥₮]?)([0-9][0-9,]*(?:\.[0-9]+)?)\) returned to (.+)$/.exec(line))) {
      subtractInvested(h, m[3].trim(), num(m[2])); return;
    }
    if ((m = /^(.+?): RETURN [\$€£¥₮]?([0-9][0-9,]*(?:\.[0-9]+)?)$/i.exec(line))) {
      subtractInvested(h, m[1].trim(), num(m[2])); return;
    }
    // "X: shows [cards]" / "X shows [cards]" / CP/GG/PS
    if ((m = /^([^:]+?):? shows \[([^\]]+)\]/.exec(line))) {
      addShown(h, m[1].trim(), cardsFrom(m[2])); h.showdown = true; return;
    }
    // BetOnline un-bracketed "Player5 shows Qh Ac"
    if (room === ACR && /shows [2-9TJQKA]/.test(line) && (m = /^(.+?) shows ([2-9TJQKA][cdhs] [2-9TJQKA][cdhs])/.exec(line))) {
      addShown(h, m[1].trim(), cardsFrom(m[2])); h.showdown = true; return;
    }
    if (/^(?:Uncalled bet|.*: doesn'?t show hand|.* mucks hand|.*: mucks hand|Player .+ mucks cards)$/.test(line)) return;

    /* ---- actions ---- */
    // style A: "Name: action ..." (PokerStars, GGPoker, CoinPoker, BetOnline)
    if ((m = /^(.+?): (folds|checks|calls|bets|raises|all[- ]?in)\b(.*)$/i.exec(line))) {
      var aName = m[1].trim(), aType = m[2].toLowerCase(), aTail = m[3] || '';
      if (aType === 'folds') { addAction(h, aName, 'fold', 0); h.folded[aName] = true; return; }
      if (aType === 'checks') { addAction(h, aName, 'check', 0); return; }
      var allIn = /all[- ]?in/i.test(aTail);
      if (aType === 'calls') {
        var cm = /([\$€£¥₮]?)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/.exec(aTail);
        if (cm) addAction(h, aName, 'call', num(cm[2]), allIn);
        return;
      }
      if (aType === 'bets') {
        var bm = /([\$€£¥₮]?)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/.exec(aTail);
        if (bm) addAction(h, aName, 'bet', num(bm[2]), allIn);
        return;
      }
      if (aType === 'raises' || aType === 'all-in') {
        var toM = /to\s*[\$€£¥₮]?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i.exec(aTail);
        if (toM) { raiseTo(h, aName, num(toM[1]), allIn); return; }
        var byM = /([\$€£¥₮]?)\s*([0-9][0-9,]*(?:\.[0-9]+)?)/.exec(aTail);
        if (byM) addAction(h, aName, 'raise', num(byM[2]), allIn);
        return;
      }
      return;
    }
    // style B: legacy WPN "Player Name raises (60)"
    if (room === ACR && (m = /^Player (.+?) (folds|checks|bets|calls|raises|allin|straddle|caps|cap)\s*(?:\(([0-9][0-9,.]*)\))?$/.exec(line))) {
      var wName = m[1], wType = m[2], wAmt = m[3] ? num(m[3]) : 0;
      if (wType === 'folds') { addAction(h, wName, 'fold', 0); h.folded[wName] = true; return; }
      if (wType === 'checks') { addAction(h, wName, 'check', 0); return; }
      if (wType === 'raises' || wType === 'allin' || wType === 'caps' || wType === 'cap') { raiseTo(h, wName, wAmt, wType === 'allin'); return; }
      addAction(h, wName, 'call', wAmt, false); return; // bets/calls/straddle: amount added
    }
    // style C: modern WPN "Player6 posts..." handled above; actions without a colon
    if (room === ACR && (m = /^(.+?) (folds|checks|calls|bets|raises|allin|all-in)(?: \$?\s*([0-9][0-9,]*(?:\.[0-9]+)?))?(?:\s+to\s+\$?\s*([0-9][0-9,]*(?:\.[0-9]+)?))?(\s+and\s+is\s+all-?in)?\s*$/i.exec(line))) {
      var nName = m[1].trim(), nType = m[2].toLowerCase(), nAmt = m[3] ? num(m[3]) : 0, nTo = m[4] ? num(m[4]) : 0;
      if (nType === 'folds') { addAction(h, nName, 'fold', 0); h.folded[nName] = true; return; }
      if (nType === 'checks') { addAction(h, nName, 'check', 0); return; }
      if (nType === 'calls') { addAction(h, nName, 'call', nAmt, !!m[5]); return; }
      if (nType === 'bets') { addAction(h, nName, 'bet', nAmt, !!m[5]); return; }
      if (nType === 'raises' || nType === 'allin' || nType === 'all-in') {
        if (nTo) raiseTo(h, nName, nTo, !!m[5]);
        else if (nType === 'allin') raiseTo(h, nName, nAmt, true);
        else addAction(h, nName, 'raise', nAmt, !!m[5]);
        return;
      }
      return;
    }

    /* ---- harmless lines we understand ---- */
    if (/^[^*]* (?:will be allowed to play after the button|joins the table|has timed out|is sitting out|is disconnected|has left the table|sits out|is back)\b/.test(line) ||
        /^[^:]+: (?:has timed out|is sitting out|is disconnected|doesn'?t show hand|mucks hand)\b/.test(line) ||
        /^Game ended at:/.test(line) || /^Hand was run (?:once|twice)/.test(line)) return;
    if (/run it twice/i.test(line)) { h._rit = true; return; }
    if (/^(?:Total pot|Pot:)\b/.test(line)) { consumeSummary(h, line, room); return; }
    if (/^Board:?\s*\[/.test(line)) { consumeSummary(h, line, room); return; }
    h.ignored++;
    if (typeof process !== 'undefined' && process.env && process.env.PHH_DEBUG) console.log('PHH ignored line [' + room + ']:', JSON.stringify(line));
  }

  function consumeSummary(h, line, room) {
    var m;
    if (/^Board:?\s*\[/.test(line)) {
      var bc = cardsFrom((/\[([^\]]*)\]/.exec(line) || [0, ''])[1]);
      if (bc.length >= 3) h.board = bc.slice(0, 5);
      return;
    }
    if (/^Total pot\b/i.test(line) || /^Pot:\s/.test(line)) {
      var pm = /(?:Total pot|Pot:)\s*[\$€£¥₮]?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i.exec(line);
      if (pm) h._summaryPot = num(pm[1]);
      var rm = /Rake\s*[\$€£¥₮]?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i.exec(line);
      if (rm) h._summaryRake = num(rm[1]);
      return;
    }
    if (/^Hand was run (?:once|twice)/i.test(line)) { if (/twice/i.test(line)) h._rit = true; return; }
    if (/^Game ended at:/.test(line)) return;
    if (room === ACR && /^Player .+ mucks cards$/.test(line)) return;
    // legacy WPN summary: "*Player X shows: ... [7s 5s]. Bets: 420. Collects: 840. Wins: 420."
    if (room === ACR && (m = /^(?:\*)?Player (.+?) (?:does not show|shows|mucks)[^B]*?Bets:\s*([0-9][0-9,.]*)\.\s*Collects:\s*([0-9][0-9,.]*)\./.exec(line))) {
      if (!h._wpSummary) h._wpSummary = {};
      h._wpSummary[m[1]] = { bets: num(m[2]), collects: num(m[3]) };
      var wc = /\[([^\]]+)\]/.exec(line);
      if (wc && /shows/.test(line)) { var cds = cardsFrom(wc[1]); if (cds.length >= 2) addShown(h, m[1], cds.slice(0, 2)); }
      return;
    }
    // summary seat lines (PS / GG / CP / WPN new / BetOnline)
    if ((m = /^Seat \d+: (.+?)((?:\s*\((?:button|small blind|big blind|button blind|small blind\/button|button\) \(small blind|button\) \(big blind)\))*)\s+(showed|mucked|collected|folded|did not show|shows|does not show|won)\b(.*)$/.exec(line))) {
      var nm = m[1].trim(), verb = m[3], rest = m[4] || '';
      var full = line;
      if (verb === 'showed' || verb === 'mucked' || verb === 'shows') {
        var br = /\[([^\]]+)\]/.exec(full);
        if (br) addShown(h, nm, cardsFrom(br[1]).slice(0, 2));
      }
      var wm = /(?:won|collected)\s*\(?\s*[\$€£¥₮]?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/.exec(rest);
      if (wm && !(h.collected[nm] > 0)) addCollected(h, nm, num(wm[1]));
      if ((verb === 'showed' || verb === 'mucked') && !h.shown[nm] && br) addShown(h, nm, cardsFrom(br[1]).slice(0, 2));
      return;
    }
    h.ignored++;
    if (typeof process !== 'undefined' && process.env && process.env.PHH_DEBUG) console.log('PHH ignored summary line [' + room + ']:', JSON.stringify(line));
  }

  /* ------------------------------------------------------------------ */
  /* Finalize a parsed hand                                              */
  /* ------------------------------------------------------------------ */
  function finishHand(h) {
    if (h._rit) return { skip: 'run-it-twice hands are not supported', room: h.room, handId: h.handId };
    if (h._wpSummary) {
      for (var wp in h._wpSummary) {
        if (!Object.prototype.hasOwnProperty.call(h._wpSummary, wp)) continue;
        h.invested[wp] = round2(h._wpSummary[wp].bets);
        h.collected[wp] = round2(h._wpSummary[wp].collects);
      }
    }
    if (!h.heroCards && h.heroName && h._recv[h.heroName] && h._recv[h.heroName].length >= 2) h.heroCards = h._recv[h.heroName].slice(0, 2);
    // active players & positions
    var sitOut = {};
    h.players.forEach(function (p) { if (p.sitOut) sitOut[p.n] = true; });
    var active = [];
    var dealtSet = {};
    h.dealtIn.forEach(function (n) { dealtSet[n] = true; });
    var useDealtIn = (h.room === GG || h.room === CP || h.room === PN) && h.dealtIn.length >= 2;
    if (h.players.length) {
      active = h.players.filter(function (p) {
        if (p.sitOut) return false;
        if (useDealtIn) return !!dealtSet[p.n] || (h.invested[p.n] > 0);
        return true;
      });
    }
    if (active.length < 2) {
      // fallback: use anyone who acted or posted
      var names = {};
      h.actions.forEach(function (a) { names[a.p] = true; });
      h.players.forEach(function (p) { if (p.sitOut) delete names[p.n]; });
      var fb = Object.keys(names);
      if (fb.length < 2) return { skip: 'fewer than 2 players', room: h.room, handId: h.handId };
      var bySeat = {};
      h.players.forEach(function (p) { bySeat[p.n] = p.seat; });
      active = fb.map(function (n) { return { n: n, seat: bySeat[n] || 0 }; });
    }
    var posInfo;
    if (h.room === PN) {
      posInfo = assignPositions(active, h.buttonSeat, { deadButton: h._deadButton, sbSeat: h._sbSeat });
      // if the dealer is known but not among the active seats, fall back to dead-button logic
      var inActive = active.some(function (p) { return p.seat === h.buttonSeat; });
      if (!inActive && !h._deadButton) posInfo = assignPositions(active, h.buttonSeat, { deadButton: true, sbSeat: h._sbSeat });
    } else {
      posInfo = assignPositions(active, h.buttonSeat);
    }
    h.positions = posInfo.positions;
    h.tableSize = active.length;
    if (!h.positions[h.heroName]) h.heroName = h.heroName || null;
    if (h.heroName) h.autoHero = h.heroName;

    // Auto-detect uncalled bets that older formats do not print explicitly.
    // For every street, whatever the largest contributor put in above the
    // second-largest street contribution was never contested and comes back.
    var streetGroups = {};
    if (!h._wpSummary) h.actions.forEach(function (a) {
      if (a.t === 'post' && (a.k === 'ante' || a.k === 'dead' || a.k === 'other')) return;
      if (!streetGroups[a.s]) streetGroups[a.s] = {};
      streetGroups[a.s][a.p] = (streetGroups[a.s][a.p] || 0) + a.a;
    });
    Object.keys(streetGroups).forEach(function (st) {
      if (h._retStreets && h._retStreets[st]) return;
      if (h._rit) return;
      var g = streetGroups[st], best = null, bestV = 0, second = 0;
      for (var gp in g) {
        if (!Object.prototype.hasOwnProperty.call(g, gp)) continue;
        if (g[gp] > bestV) { second = bestV; bestV = g[gp]; best = gp; }
        else if (g[gp] > second) second = g[gp];
      }
      if (best != null && bestV - second > 0.005) subtractInvested(h, best, bestV - second);
    });

    // totals
    var collectedSum = 0, investedSum = 0, p;
    for (p in h.collected) if (Object.prototype.hasOwnProperty.call(h.collected, p)) collectedSum += h.collected[p];
    for (p in h.invested) if (Object.prototype.hasOwnProperty.call(h.invested, p)) investedSum += h.invested[p];
    h.rake = round2(h._summaryRake || 0);
    h.pot = round2(collectedSum + h.rake);
    if (collectedSum <= 0) return { skip: 'no pot collection found', room: h.room, handId: h.handId };

    // clean up temp fields
    delete h._street; delete h._streetPut; delete h._inSummary; delete h._dead; delete h._rit;
    delete h._recv; delete h._wpSummary; delete h._summaryPot; delete h._summaryRake;
    delete h._dealerName; delete h._deadButton; delete h._seenTable; delete h._sbPoster; delete h._bbPoster; delete h._sbSeat; delete h._retStreets;
    for (var pi = 0; pi < h.players.length; pi++) delete h.players[pi].sitOut;
    if (h.currency === 'TOURNEY' && h.isTournament !== true) h.isTournament = true;
    return { hand: h };
  }

  /* ------------------------------------------------------------------ */
  /* Parse one text hand block                                           */
  /* ------------------------------------------------------------------ */
  function parseBlock(rawBlock) {
    var block = normalizeText(rawBlock).trim();
    var lines = block.split('\n');
    var room = detectRoom(lines);
    if (!room) return { skip: 'unrecognized hand history format' };
    var meta = headerFor(room, lines);
    if (meta.skip) return { skip: meta.skip, room: meta.room || room, handId: meta.handId || null };
    var h = newHand(room, meta.handId, meta);
    h.maxSeats = 0;
    if (meta.betOnline) h.flags.betOnline = true;
    if (meta.oldWpn) h.flags.oldWpn = true;
    var startIdx = 0;
    for (var i = 0; i < lines.length; i++) {
      // skip the header lines themselves (Game started at / Game ID / BetOnline header)
      if (i === 0) continue;
      if (room === ACR && /^Game ID:/.test(lines[i]) && /^Game started at:/.test(lines[0])) continue;
      if (room === ACR && /^Game started at:/.test(lines[i])) continue;
      consumeLine(h, lines[i], room);
    }
    return finishHand(h);
  }

  /* ------------------------------------------------------------------ */
  /* PokerNow CSV                                                        */
  /* ------------------------------------------------------------------ */
  function parseCSV(text) {
    var rows = [], row = [], field = '', inQ = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (inQ) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
        else field += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (ch !== '\r') field += ch;
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function looksLikePokerNow(text) {
    var head = text.slice(0, 400);
    return /(^|\n)\s*"?entry"?\s*,\s*"?at"?\s*,\s*"?order"?/.test(head) || /-- starting hand #\d+/.test(text);
  }

  function pnRename(h, oldName, newName) {
    if (!oldName || !newName || oldName === newName) return;
    h.players.forEach(function (p) { if (p.n === oldName) p.n = newName; });
    for (var i = 0; i < h.dealtIn.length; i++) if (h.dealtIn[i] === oldName) h.dealtIn[i] = newName;
    h.actions.forEach(function (a) { if (a.p === oldName) a.p = newName; });
    if (oldName in h.invested) { h.invested[newName] = (h.invested[newName] || 0) + h.invested[oldName]; delete h.invested[oldName]; }
    if (oldName in h._streetPut) { h._streetPut[newName] = h._streetPut[oldName]; delete h._streetPut[oldName]; }
    if (oldName in h.collected) { h.collected[newName] = (h.collected[newName] || 0) + h.collected[oldName]; delete h.collected[oldName]; }
    if (oldName in h.shown) { h.shown[newName] = h.shown[oldName]; delete h.shown[oldName]; }
    if (oldName in h.folded) { h.folded[newName] = true; delete h.folded[oldName]; }
    if (h._sbPoster === oldName) h._sbPoster = newName;
    if (h._bbPoster === oldName) h._bbPoster = newName;
    if (h._dealerName === oldName) h._dealerName = newName;
  }

  function pnStartHand(h, entry, at) {
    var m = /^-- starting hand #(\d+)\s+\(id:\s*([^)]+)\)\s*(?:\(([^)]*)\))?\s*\((dealer:\s*"([^"]+)"|dead button)\)\s*--/.exec(entry);
    if (!m) return false;
    if (!/No Limit Texas Hold'em/i.test(m[3] || '')) { h._unsupportedGame = (m[3] || 'unknown game'); return true; }
    h.handId = m[2].trim();
    h.id = PN + ':' + h.handId;
    h.date = at || '';
    h.ts = at ? Date.parse(at) || 0 : 0;
    if (m[5]) { h._dealerName = m[5]; } else { h._deadButton = true; }
    return true;
  }

  function pnConsume(h, entry) {
    if (h._dead) return;
    var m;
    // stack line
    if (/^Player stacks:/.test(entry)) {
      var re = /#(\d+)\s+"([^"]+)"\s*\(([0-9.]+)\)/g, sm;
      var names = {};
      while ((sm = re.exec(entry))) {
        if (!names[sm[2]]) { h.players.push({ n: sm[2], seat: +sm[1], stack: num(sm[3]), sitOut: false }); names[sm[2]] = 1; }
        if (h.dealtIn.indexOf(sm[2]) < 0) h.dealtIn.push(sm[2]);
      }
      return;
    }
    // ID change
    if ((m = /^The player "(.+?) @ ([^"]+)" changed the ID from (\S+) to (\S+)/.exec(entry))) {
      pnRename(h, m[1] + ' @ ' + m[3], m[1] + ' @ ' + m[4]);
      return;
    }
    if (/^Your hand is\b/.test(entry)) {
      var hc = cardsFromUnicodeList(entry.replace(/^Your hand is/, ''));
      if (hc.length >= 2) { h.ownerCards = hc.slice(0, 2); h.heroCards = h.ownerCards.slice(0, 2); }
      return;
    }
    if (/run it twice/i.test(entry)) { h._rit = true; return; }
    if ((m = /^Uncalled bet of ([0-9.]+) returned to "([^"]+)"/.exec(entry))) {
      subtractInvested(h, m[2], num(m[1])); return;
    }
    if ((m = /^(Flop|Turn|River)(?: \(second run\))?:\s*(.*)$/.exec(entry))) {
      if (/second run/.test(entry)) { h._rit = true; h._dead = true; return; }
      var streetNo = m[1] === 'Flop' ? 1 : m[1] === 'Turn' ? 2 : 3;
      h._street = streetNo; h._streetPut = {};
      var cards = [];
      if (m[1] === 'Flop') {
        var fm = /\[([^\]]*)\]/.exec(entry);
        cards = fm ? cardsFromUnicodeList(fm[1]) : cardsFromUnicodeList(m[2]);
        if (cards.length >= 3) h.board = cards.slice(0, 3);
      } else {
        var brackets = entry.match(/\[([^\]]*)\]/g) || [];
        if (brackets.length) cards = cardsFromUnicodeList(brackets[brackets.length - 1].slice(1, -1));
        if (cards.length) h.board.push(cards[cards.length - 1]);
      }
      return;
    }
    // quoted player entries
    if (entry.charAt(0) === '"') {
      var em = /^"(.+?)" (.*)$/.exec(entry);
      if (!em) { h.ignored++; return; }
      var p = em[1], rest = em[2];
      var pm = /^posts (?:a |an )?(small blind|big blind|straddle|ante|missed big blind|missing small blind) of ([0-9.]+)/.exec(rest);
      if (pm) {
        var pk = pm[1] === 'small blind' || pm[1] === 'missing small blind' ? 'sb' : pm[1] === 'big blind' || pm[1] === 'missed big blind' ? 'bb' : pm[1] === 'ante' ? 'ante' : pm[1] === 'straddle' ? 'straddle' : 'other';
        addAction(h, p, 'post', num(pm[2]), false, pk);
        if (pk === 'sb') h._sbPoster = p;
        else if (pk === 'bb') h._bbPoster = p;
      } else if ((m = /^(folds|checks)\b/.exec(rest))) {
        if (m[1] === 'folds') { addAction(h, p, 'fold', 0); h.folded[p] = true; }
        else addAction(h, p, 'check', 0);
      } else if ((m = /^calls ([0-9.]+)( and go all in)?/.exec(rest))) {
        addAction(h, p, 'call', Math.max(0, num(m[1]) - (h._streetPut[p] || 0)), !!m[2]);
      } else if ((m = /^bets ([0-9.]+)( and go all in)?/.exec(rest))) {
        addAction(h, p, 'bet', Math.max(0, num(m[1]) - (h._streetPut[p] || 0)), !!m[2]);
      } else if ((m = /^raises to ([0-9.]+)( and go all in)?/.exec(rest))) {
        raiseTo(h, p, num(m[1]), !!m[2]);
      } else if ((m = /^shows a (.+?)\.?$/.exec(rest))) {
        addShown(h, p, cardsFromUnicodeList(m[1])); h.showdown = true;
      } else if ((m = /^collected ([0-9.]+) from pot/.exec(rest))) {
        addCollected(h, p, num(m[1]));
        if (/second run/.test(rest)) { h._rit = true; }
      } else if (/^is sitting out/.test(rest) || /^sits out/.test(rest) || /^is back/.test(rest) || /^joins the table/.test(rest) || /^has left the table/.test(rest)) {
        if (/sitting out/.test(rest)) { var pp = h.players.filter(function (x) { return x.n === p; })[0]; if (pp) pp.sitOut = true; }
      } else { h.ignored++; }
      return;
    }
    if (/^-- ending hand #/.test(entry)) { h._ended = true; return; }
    if (/^Player stacks:|^The player |^-- |^All players in hand choose to run it twice/.test(entry)) return;
    if (/^(?:[A-Z][a-z]+ )?(?:joins|sits out|is sitting out|left the table|is back|posts)/.test(entry)) return;
    h.ignored++;
  }

  function finishPNHand(h) {
    if (!h.hasOwnProperty('handId') || !h.handId) return { skip: 'bad header' };
    if (h._unsupportedGame) return { skip: 'unsupported game variant (' + h._unsupportedGame + ')', room: PN };
    if (h._rit) return { skip: 'run-it-twice hands are not supported', room: PN };
    // blinds: derive from posted blinds
    var sb = 0, bb = 0, p;
    h.actions.forEach(function (a) {
      if (a.t === 'post') {
        if (a.s === 0) {
          if (a.p === h._sbPoster && a.p !== h._bbPoster) sb = a.a;
        }
      }
    });
    // use first small/blind posts more carefully
    bb = 0; sb = 0;
    var bbFound = false;
    // infer from total street-0 posts in the order they were made
    var postList = h.actions.filter(function (a) { return a.t === 'post' && a.s === 0; });
    if (h._bbPoster) {
      for (var i = 0; i < postList.length; i++) if (postList[i].p === h._bbPoster) { bb = Math.max(bb, postList[i].a); bbFound = true; }
    }
    if (!bbFound && postList.length >= 2) bb = Math.max(postList[0].a, postList[1].a), h._bbPoster = postList[1].p, h._sbPoster = postList[0].p;
    if (!bb) bb = 1;
    if (!sb && h._sbPoster && h._sbPoster !== h._bbPoster) {
      for (var j = 0; j < postList.length; j++) if (postList[j].p === h._sbPoster) sb = postList[j].a;
    }
    if (!sb) sb = 0;
    h.sb = sb; h.bb = bb;
    h.currency = 'PLAYCHIPS'; h.isTournament = false;
    h.rake = 0;
    // seats
    var seatByName = {};
    h.players.forEach(function (p) { seatByName[p.n] = p.seat; });
    if (!h.players.length) {
      var seen = {};
      h.dealtIn.forEach(function (n) { seen[n] = 1; });
      Object.keys(h.invested).forEach(function (n) { seen[n] = 1; });
      var seat = 1;
      for (var n2 in seen) if (!(n2 in seatByName)) { seatByName[n2] = seat++; h.players.push({ n: n2, seat: seatByName[n2], stack: 0, sitOut: false }); }
      h.players.forEach(function (p) { seatByName[p.n] = p.seat; });
    }
    // button seat
    if (h._deadButton || !h._dealerName || !(h._dealerName in seatByName)) {
      var sbPoster = h._sbPoster;
      var sbSeat = sbPoster && seatByName[sbPoster] != null ? seatByName[sbPoster] : null;
      h._sbSeat = sbSeat;
      if (sbSeat == null) {
        // fall back to first seat
        var sorted = h.players.slice().sort(function (a, b) { return a.seat - b.seat; });
        h._sbSeat = sorted.length > 1 ? sorted[1].seat : (sorted[0] ? sorted[0].seat : 0);
      }
      var sorted2 = h.players.slice().sort(function (a, b) { return a.seat - b.seat; });
      var idx = sorted2.findIndex(function (p) { return p.seat >= h._sbSeat; });
      if (idx < 0) idx = 0;
      h.buttonSeat = sorted2[(idx - 1 + sorted2.length) % sorted2.length].seat;
      h._deadButton = true;
    } else {
      h.buttonSeat = seatByName[h._dealerName];
      h._sbSeat = h._sbPoster && seatByName[h._sbPoster] != null ? seatByName[h._sbPoster] : null;
    }
    var collectedSum = 0;
    for (p in h.collected) if (Object.prototype.hasOwnProperty.call(h.collected, p)) collectedSum += h.collected[p];
    h.pot = round2(collectedSum);
    if (collectedSum <= 0) return { skip: 'no pot collection found', room: PN };
    return finishHand(h);
  }

  function parsePokerNow(text) {
    text = normalizeText(text);
    var rows = parseCSV(text);
    if (!rows.length) return { hands: [], skippedHands: [], unsupportedLines: 0 };
    var header = rows[0].map(function (s) { return s.trim().toLowerCase(); });
    var iEntry = header.indexOf('entry'), iAt = header.indexOf('at'), iOrder = header.indexOf('order');
    if (iEntry < 0) { iEntry = 0; iAt = 1; iOrder = 2; }
    var entries = [];
    for (var r = 1; r < rows.length; r++) {
      var row = rows[r];
      if (!row || !row.length) continue;
      var entry = row[iEntry] == null ? '' : row[iEntry];
      if (!entry) continue;
      entries.push({ entry: entry, at: iAt >= 0 ? row[iAt] || '' : '', order: iOrder >= 0 ? num(row[iOrder]) : r });
    }
    entries.sort(function (a, b) { return a.order - b.order; });
    var hands = [], skipped = [], ignored = 0, cur = null, ownerVotes = {};
    function flush() {
      if (!cur) return;
      // Owner inference also learns from hands that are later skipped (e.g. run-it-twice)
      if (cur.ownerCards) {
        var okey = cur.ownerCards.slice().sort().join('');
        for (var op in cur.shown) {
          if (!Object.prototype.hasOwnProperty.call(cur.shown, op)) continue;
          if (cur.shown[op].slice().sort().join('') === okey) ownerVotes[op] = (ownerVotes[op] || 0) + 1;
        }
      }
      var res = finishPNHand(cur);
      ignored += cur.ignored || 0;
      if (res.hand) hands.push(res.hand); else skipped.push({ room: PN, handId: cur.handId || null, reason: res.skip });
      cur = null;
    }
    for (var k = 0; k < entries.length; k++) {
      var e = entries[k];
      if (/^-- starting hand #/.test(e.entry)) {
        flush();
        cur = newHand(PN, 'tmp', { currency: 'PLAYCHIPS', sb: 0, bb: 1, isTournament: false, dateStr: e.at, ts: e.at ? Date.parse(e.at) || 0 : 0 });
        if (!pnStartHand(cur, e.entry, e.at)) { skipped.push({ room: PN, handId: null, reason: 'bad hand header' }); cur = null; }
        else {
          cur.heroName = null; cur.heroCards = null;
        }
        continue;
      }
      if (!cur) continue;
      pnConsume(cur, e.entry);
      if (cur._ended) { flush(); }
    }
    flush();
    return { hands: hands, skippedHands: skipped, unsupportedLines: ignored, ownerVotes: ownerVotes };
  }

  /* ------------------------------------------------------------------ */
  /* Public parse entry points                                           */
  /* ------------------------------------------------------------------ */
  function parseText(input, opts) {
    opts = opts || {};
    var text = decodeText(input);
    if (looksLikePokerNow(text) && opts.pokerNow !== false) {
      var pn = parsePokerNow(text);
      var res0 = { hands: pn.hands, skippedHands: pn.skippedHands, unsupportedLines: pn.unsupportedLines, roomGuess: PN, ownerVotes: pn.ownerVotes };
      finalizeAutoHeroes(res0.hands, pn.ownerVotes);
      return res0;
    }
    var sp = splitText(text);
    var hands = [], skipped = [], ignored = sp.junkLines || 0;
    for (var i = 0; i < sp.blocks.length; i++) {
      var r = parseBlock(sp.blocks[i]);
      if (r.hand) { hands.push(r.hand); ignored += r.hand.ignored || 0; delete r.hand.ignored; }
      else skipped.push({ room: r.room || null, handId: r.handId || null, reason: r.skip });
    }
    if (!hands.length && !skipped.length && text.trim()) {
      // The file had content but none of it looked like a hand history from any
      // supported room: report it instead of silently returning an empty result.
      skipped.push({ room: null, handId: null, reason: 'unrecognized hand history format' });
    }
    var res = { hands: hands, skippedHands: skipped, unsupportedLines: ignored, roomGuess: hands.length ? hands[0].room : (skipped[0] && skipped[0].room) || null };
    finalizeAutoHeroes(res.hands);
    return res;
  }

  function finalizeAutoHeroes(hands, presetVotes) {
    // For text rooms h.autoHero is set during finishHand. For PokerNow the log
    // owner's name is inferred from hands where "Your hand is" matches the cards
    // they show at showdown. Hands are then pinned to that owner.
    var pnHands = hands.filter(function (h) { return h.room === PN; });
    if (pnHands.length) {
      var votes = {}, anyOwner = false;
      pnHands.forEach(function (h) { if (h.ownerCards) anyOwner = true; });
      if (presetVotes) { for (var pv in presetVotes) votes[pv] = presetVotes[pv]; anyOwner = anyOwner || Object.keys(presetVotes).length > 0; }
      pnHands.forEach(function (h) {
        if (!h.ownerCards) return;
        var key = h.ownerCards.slice().sort().join('');
        for (var p in h.shown) {
          if (!Object.prototype.hasOwnProperty.call(h.shown, p)) continue;
          if (h.shown[p].slice().sort().join('') === key) votes[p] = (votes[p] || 0) + 1;
        }
      });
      var best = null;
      for (var v in votes) if (!best || votes[v] > votes[best]) best = v;
      if (!best && anyOwner) {
        // no showdown match: use the most frequently seated player
        var cnt = {};
        pnHands.forEach(function (h) { h.dealtIn.forEach(function (n) { cnt[n] = (cnt[n] || 0) + 1; }); });
        for (var c in cnt) if (!best || cnt[c] > cnt[best]) best = c;
      }
      pnHands.forEach(function (h) {
        if (h.heroName) { h.autoHero = h.heroName; return; }
        h.ownerName = best;
        h.autoHero = best;
        if (best) h.heroName = best;
      });
      // remove votes from non-owner names that came from mismatching cards: already per-hand
    }
  }

  global.PHH = global.PHH || {};
  var api = {
    ROOM_LABEL: ROOM_LABEL,
    PS: PS, GG: GG, ACR: ACR, CP: CP, PN: PN,
    normalizeText: normalizeText, decodeBytes: decodeBytes, decodeText: decodeText,
    num: num, round2: round2, normCard: normCard, cardsFrom: cardsFrom, cardsFromUnicodeList: cardsFromUnicodeList,
    parseDateMs: parseDateMs,
    assignPositions: assignPositions, labelOrder: labelOrder,
    splitText: splitText, detectRoom: detectRoom, parseBlock: parseBlock, parseText: parseText,
    parsePokerNow: parsePokerNow, parseCSV: parseCSV, looksLikePokerNow: looksLikePokerNow
  };
  global.PHH.Parsers = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
