/* PHH Sample — deterministic generator of realistic hand-history TEXT for
 * PokerStars, GGPoker and CoinPoker (default 5,000 hands: 2,000 / 1,700 / 1,300).
 * The text it emits is parsed by the real parsers in parsers.js, so the demo
 * database exercises the same pipeline as uploaded files. No network needed. */
(function (global) {
  'use strict';

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function round2(x) { return Math.round((x + Number.EPSILON) * 100) / 100; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function dtStr(ts, tz) {
    var d = new Date(ts);
    return d.getUTCFullYear() + '/' + pad2(d.getUTCMonth() + 1) + '/' + pad2(d.getUTCDate()) + ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ':' + pad2(d.getUTCSeconds()) + (tz ? ' ' + tz : '');
  }
  function moneyTrim(x) {
    var s = (Math.round(x * 100) / 100).toFixed(2);
    s = s.replace(/0+$/, '').replace(/\.$/, '');
    if (s.indexOf('.') < 0) s += '';
    return s;
  }
  function money2(x) {
    var r = Math.round(x * 100) / 100;
    return Math.abs(r - Math.round(r)) < 1e-9 ? String(Math.round(r)) : r.toFixed(2);
  }

  /* ------------ hand descriptions from evaluator scores ------------ */
  var RANK_NAMES = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
  var RANK_PLURAL = ['Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];
  function decodeScore(score) {
    var e = score % 15; score = (score - e) / 15;
    var d = score % 15; score = (score - d) / 15;
    var c = score % 15; score = (score - c) / 15;
    var b = score % 15; score = (score - b) / 15;
    var a = score % 15;
    var cat = Math.floor(score / 15);
    return { cat: cat, a: a, b: b, c: c, d: d, e: e };
  }
  function describeScore(score) {
    var x = decodeScore(score), E = global.PHH.Engine || (global.PHH && global.PHH.Engine);
    if (x.cat === 8) return 'a straight flush, ' + RANK_NAMES[x.a] + ' high';
    if (x.cat === 7) return 'four of a kind, ' + RANK_PLURAL[x.a];
    if (x.cat === 6) return 'a full house, ' + RANK_PLURAL[x.a] + ' full of ' + RANK_PLURAL[x.b];
    if (x.cat === 5) return 'a flush, ' + RANK_NAMES[x.a] + ' high';
    if (x.cat === 4) return 'a straight, ' + RANK_NAMES[x.a] + ' high';
    if (x.cat === 3) return 'three of a kind, ' + RANK_PLURAL[x.a];
    if (x.cat === 2) return 'two pair, ' + RANK_PLURAL[x.a] + ' and ' + RANK_PLURAL[x.b];
    if (x.cat === 1) return 'a pair of ' + RANK_PLURAL[x.a];
    return 'high card ' + RANK_NAMES[x.a];
  }

  /* ------------ profiles (probability thresholds per position) ------------ */
  var POS = { BTN: 0, SB: 1, BB: 2, EP: 3, MP: 4, CO: 5 };
  var ORDERS = {
    6: ['BTN', 'SB', 'BB', 'EP', 'MP', 'CO'],
    5: ['BTN', 'SB', 'BB', 'EP', 'CO'],
    4: ['BTN', 'SB', 'BB', 'CO']
  };
  var HERO = {
    open:  { EP: 0.115, MP: 0.145, CO: 0.225, BTN: 0.42, SB: 0.33, BB: 0.10 },
    limp:  { EP: 0.035, MP: 0.045, CO: 0.06, BTN: 0.085, SB: 0.10, BB: 0.0 },
    three: { EP: 0.025, MP: 0.03, CO: 0.04, BTN: 0.06, SB: 0.065, BB: 0.055 },
    callR: { EP: 0.035, MP: 0.05, CO: 0.09, BTN: 0.17, SB: 0.21, BB: 0.34 },
    four: 0.035, call4: 0.34, call5: 0.03
  };
  var VILL = {
    open:  { EP: 0.14, MP: 0.165, CO: 0.26, BTN: 0.44, SB: 0.36, BB: 0.12 },
    limp:  { EP: 0.04, MP: 0.05, CO: 0.06, BTN: 0.08, SB: 0.15, BB: 0.0 },
    three: { EP: 0.07, MP: 0.07, CO: 0.07, BTN: 0.075, SB: 0.075, BB: 0.07 },
    callR: { EP: 0.05, MP: 0.07, CO: 0.12, BTN: 0.20, SB: 0.24, BB: 0.38 },
    four: 0.04, call4: 0.22, call5: 0.04
  };
  var STRENGTH = [0.12, 0.42, 0.60, 0.74, 0.84, 0.90, 0.96, 0.985, 1.0];
  var POST = {
    hero: { betCut: [0, 0.38, 0.46, 0.52], callCut: [0, 0.38, 0.52, 0.66] },
    vill: { betCut: [0, 0.36, 0.44, 0.52], callCut: [0, 0.38, 0.46, 0.52] }
  };
  var STAB_CUT = { 1: 0.46, 2: 0.52, 3: 0.58 };

  var PS_NAMES = ['RiverRat88', 'LAG_Larry', 'nit_nguyen', 'TiltMonkey', 'PIO_Pete', 'Bluffalo', 'SetMinerSam', 'GTO_Gina', 'CallStation', 'FourBetFred', 'CheckRaiseRay', 'FoldedToYou', 'SqueezeQueen', 'BackdoorBob', 'OverbetOlly', 'LimpLarry', 'ColdDeckCal', 'HeroCallHank', 'ValueTownVic', 'RockRita', '3BetTheo', 'SnapShoveSue', 'FloatFrank', 'PotOddsPat', 'GrindGary', 'DoubleBarrelD', 'NitNate', 'PushFoldPam', 'CbetCarla', 'RunItRita'];
  var TZ = { PokerStars: 'ET', GGPoker: '', CoinPoker: 'ET' };
  var TABLES = {
    PokerStars: ['Alphard', 'Betelgeuse', 'Capella', 'Denebola', 'Eltanin', 'Fomalhaut', 'Gemma', 'Hamal', 'Izar', 'Kochab', 'Lyra', 'Mirach', 'Nunki', 'Orion', 'Polaris', 'Rigel', 'Sirius', 'Tauri', 'Vega', 'Zosma'],
    GGPoker: ['FR-6', 'FR-7', 'FR-12', 'FR-15', 'FR-21', 'FR-28', 'FR-33', 'FR-40', 'FR-44', 'FR-51'],
    CoinPoker: ['800001', '800002', '800003', '800004', '800005', '800006', '800007', '800008']
  };

  /* ------------ one hand simulation ------------ */
  function simulate(room, cfg, rng) {
    var E = global.PHH.Engine;
    var bb = cfg.bb, sb = cfg.sb;
    // table size
    var r0 = rng();
    var n = r0 < 0.85 ? 6 : (r0 < 0.95 ? 5 : 4);
    var labels = ORDERS[n];
    var heroOff = Math.floor(rng() * n);
    var buttonSeat = 1 + Math.floor(rng() * n);
    function seatOf(off) { return ((buttonSeat - 1 + off) % n) + 1; }
    // names per seat (offset -> name)
    var namesUsed = {};
    var players = [];
    for (var off = 0; off < n; off++) {
      var nm;
      if (off === heroOff) nm = 'Hero';
      else if (room === 'PokerStars') {
        var guard = 0;
        do { nm = PS_NAMES[Math.floor(rng() * PS_NAMES.length)]; } while (namesUsed[nm] && guard++ < 50);
        if (namesUsed[nm]) nm = nm + '2';
      } else {
        do { nm = Math.floor(rng() * 0xffffffff).toString(16); while (nm.length < 8) nm = '0' + nm; } while (namesUsed[nm]);
      }
      namesUsed[nm] = 1;
      var stackBB = (rng() < 0.14) ? 40 + rng() * 30 : 80 + rng() * 60;
      players.push({ off: off, seat: seatOf(off), name: nm, isHero: off === heroOff, pos: labels[off], stack: round2(stackBB * bb) });
    }
    function nameOf(off) { return players[off].name; }

    var hand = {
      n: n, players: players, buttonSeat: buttonSeat, sb: sb, bb: bb, heroOff: heroOff,
      actions: [], returns: [], invested: {}, streetPutBy: {}, board: [], shown: {}, collected: {},
      foldedAt: {}, showdown: false, allInShowdown: false, pot: 0, rake: 0, splash: 0, heroCards: null, allCards: {}, desc: {}
    };
    // deck
    var deck = [];
    for (var c = 0; c < 52; c++) deck.push(c);
    for (var i = 51; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = deck[i]; deck[i] = deck[j]; deck[j] = t; }
    var cursor = 0;
    for (off = 0; off < n; off++) hand.allCards[off] = [deck[cursor++], deck[cursor++]];
    hand.heroCards = hand.allCards[heroOff];

    function investedOf(off) { return hand.invested[off] || 0; }
    function remaining(off) { return Math.max(0, round2(players[off].stack - investedOf(off))); }
    function add(s, off, type, amt, extra) {
      amt = round2(Math.max(0, amt));
      if (!hand.invested[off]) hand.invested[off] = 0;
      hand.invested[off] = round2(hand.invested[off] + amt);
      var a = { s: s, off: off, p: players[off].name, t: type, a: amt };
      if (extra) for (var k in extra) a[k] = extra[k];
      hand.actions.push(a);
      return a;
    }
    function isHero(off) { return off === heroOff; }
    function profFor(off) { return isHero(off) ? HERO : VILL; }
    function potSoFar() { var s = 0, q; for (q = 0; q < n; q++) s += investedOf(q); return round2(s); }
    function handStrength(off, board) {
      var sc = E.evalInts(hand.allCards[off].concat(board));
      var x = decodeScore(sc);
      var base = STRENGTH[x.cat] != null ? STRENGTH[x.cat] : 0.1;
      if (x.cat <= 1) base += (x.a / 12) * 0.06;
      return base;
    }

    // ---- scripted preflop all-in (about 1.8% of hands) ----
    if (rng() < 0.009) {
      for (off = 0; off < n; off++) if (!players[off].isHero) players[off].stack = round2(100 * bb);
      players[heroOff].stack = round2(100 * bb);
      hand.foldedAt = {};
      var shoveAmt = round2(100 * bb);
      var openTo = round2(2.5 * bb);
      // blinds are posted first, like any real hand
      add(0, 1, 'post', sb, { k: 'sb' });
      add(0, 2, 'post', bb, { k: 'bb' });
      function sfold(q) { if (q !== heroOff) { hand.foldedAt[q] = 0; add(0, q, 'fold', 0); } }
      if (heroOff === 0) {
        // Hero BTN: folds to Hero, open, SB folds, BB shoves, Hero calls
        for (var q1 = 3; q1 < n; q1++) sfold(q1);
        add(0, 0, 'raise', openTo, { to: openTo, x: round2(openTo - bb), firstIn: true });
        sfold(1);
        add(0, 2, 'raise', round2(shoveAmt - bb), { to: shoveAmt, x: round2(shoveAmt - openTo), allIn: true, shove: true });
        add(0, 0, 'call', round2(shoveAmt - openTo), { allIn: true });
      } else if (heroOff === 1 || heroOff === 2) {
        // Hero in the blinds: folds to BTN, BTN opens, other blind folds, Hero shoves, BTN calls
        for (var q2 = 3; q2 < n; q2++) sfold(q2);
        add(0, 0, 'raise', openTo, { to: openTo, x: round2(openTo - bb), firstIn: true });
        if (heroOff === 2) sfold(1);
        var heroPost = heroOff === 1 ? sb : bb;
        add(0, heroOff, 'raise', round2(shoveAmt - heroPost), { to: shoveAmt, x: round2(shoveAmt - openTo), allIn: true, shove: true });
        if (heroOff === 1) sfold(2);
        add(0, 0, 'call', round2(shoveAmt - openTo), { allIn: true });
      } else {
        // Hero EP/MP/CO: folds to Hero, Hero opens, folds to BTN, BTN shoves, blinds fold, Hero calls
        for (var q3 = 3; q3 < heroOff; q3++) sfold(q3);
        add(0, heroOff, 'raise', openTo, { to: openTo, x: round2(openTo - bb), firstIn: true });
        for (var q4 = heroOff + 1; q4 < n; q4++) sfold(q4);
        add(0, 0, 'raise', shoveAmt, { to: shoveAmt, x: round2(shoveAmt - openTo), allIn: true, shove: true });
        sfold(1); sfold(2);
        add(0, heroOff, 'call', round2(shoveAmt - openTo), { allIn: true });
      }
      // Board + showdown
      hand.board = [deck[cursor++], deck[cursor++], deck[cursor++], deck[cursor++], deck[cursor++]];
      hand.showdown = true; hand.allInShowdown = true;
      var contenders = [heroOff, heroOff === 0 ? 2 : 0];
      for (var ci = 0; ci < contenders.length; ci++) hand.shown[players[contenders[ci]].name] = hand.allCards[contenders[ci]].slice();
      finishShowdown(contenders, true);
      return hand;
    }

    // ---- normal preflop ----
    var preOrder = [];
    for (off = 3; off < n; off++) preOrder.push(off);
    preOrder.push(0, 1, 2);
    var curBet = bb, raises = 0, lastAggressor = null, limpers = 0, lastRaiseSize = bb;
    // posts
    add(0, 1, 'post', sb, { k: 'sb' });
    add(0, 2, 'post', bb, { k: 'bb' });
    var streetPut = {}; // per-offset for current street
    streetPut[1] = sb; streetPut[2] = bb;
    var acted = {};
    for (off = 0; off < n; off++) acted[off] = false;

    function addAmt(off, type, amt, extra) {
      var a = add(0, off, type, amt, extra);
      streetPut[off] = round2((streetPut[off] || 0) + amt);
      return a;
    }
    function doFold(off) {
      hand.foldedAt[off] = 0; acted[off] = true; addAmt(off, 'fold', 0);
    }
    function doCall(off, facing) {
      var rem = remaining(off);
      var addc = Math.min(facing, rem);
      var allIn = rem <= facing + 1e-9;
      addAmt(off, 'call', addc, allIn ? { allIn: true } : null);
      acted[off] = true;
      return allIn;
    }
    function doRaise(off, to, isShove) {
      var rem = remaining(off);
      var totalTo = round2(to);
      var maxTo = round2(investedOf(off) + rem);
      var allIn = false;
      if (totalTo >= maxTo - 1e-9) { totalTo = maxTo; allIn = true; }
      var addc = round2(totalTo - investedOf(off)); // includes matching + raise
      var x = round2(totalTo - curBet);                // PS-style "raises X to Y"
      if (x < 0) x = 0;
      var a = addAmt(off, raiseTypeFor(off), addc, { to: totalTo, x: x, allIn: allIn || !!isShove });
      if (a.t === 'raise' && curBet <= bb && raises === 0 && streetPut[off] === addc) {
        // first-in open: streetPut includes previous blind postings? (not for non-blind seats)
      }
      lastRaiseSize = round2(totalTo - curBet);
      curBet = totalTo;
      raises++;
      lastAggressor = off;
      for (var q = 0; q < n; q++) acted[q] = false;
      acted[off] = true;
      return a;
    }
    function raiseTypeFor(off) { return 'raise'; }

    function preDecision(off, isBBOption) {
      var isH = isHero(off);
      var prof = isH ? HERO : VILL;
      var pos = labels[off];
      var u = rng();
      var facing = round2(curBet - (streetPut[off] || 0));
      if (raises === 0) {
        if (facing <= 0) {
          // BB option after limps
          var rb = prof.open.BB * 1.2;
          if (u < rb) {
            // raise over limpers
            var bbTo = round2(bb + Math.max(1, limpers) * bb);
            doRaise(off, bbTo, false);
          } else { addAmt(off, 'check', 0); acted[off] = true; }
          return;
        }
        var openP = prof.open[pos], limpP = prof.limp[pos];
        if (u < openP) {
          var to = round2((2.5 + limpers) * bb);
          if (limpers > 0) to = round2(to + 0.5 * bb);
          doRaise(off, to, false);
        } else if (u < openP + limpP) {
          doCall(off, facing);
          if (raises === 0) limpers++;
        } else doFold(off);
      } else if (raises === 1) {
        // facing a single raise
        var t3 = prof.three[pos], c3 = prof.callR[pos];
        // small blind/BB get slightly different defence vs late opens; keep simple
        if (u < t3 + (isH ? 0.015 : 0.02) * (pos === 'BB' || pos === 'SB' ? 1 : 0)) {
          var to3 = round2(curBet * 3.1 + Math.max(0, limpers) * bb * 0.5);
          if (to3 < curBet + lastRaiseSize) to3 = round2(curBet + lastRaiseSize);
          doRaise(off, to3, false);
        } else if (u < t3 + c3) {
          doCall(off, facing);
        } else doFold(off);
      } else if (raises === 2) {
        var f4 = prof.four, c4 = prof.call4;
        // original raiser gets a little more continue
        if (u < f4) {
          doRaise(off, round2(curBet * 2.35), false);
        } else if (u < f4 + c4) {
          doCall(off, facing);
        } else doFold(off);
      } else {
        if (u < prof.call5) doCall(off, facing); else doFold(off);
      }
    }

    function activeOffsets() {
      var res = [];
      for (var q = 0; q < n; q++) if (hand.foldedAt[q] == null) res.push(q);
      return res;
    }
    function allSettled() {
      var act = activeOffsets();
      if (act.length <= 1) return true;
      for (var q = 0; q < act.length; q++) {
        var x = act[q];
        if (!acted[x]) return false;
        if ((streetPut[x] || 0) < curBet - 1e-9) return false;
      }
      return true;
    }

    var idx = 0, guard = 0;
    while (guard++ < 90) {
      var off = preOrder[idx % preOrder.length]; idx++;
      if (hand.foldedAt[off] != null) continue;
      var rem = remaining(off);
      if (rem <= 0) continue; // all-in
      var owe = round2(curBet - (streetPut[off] || 0));
      if (owe <= 0 && acted[off]) {
        if (allSettled()) break;
        continue;
      }
      var wasRaises = raises;
      preDecision(off, raises === 0 && owe <= 0);
      if (raises !== wasRaises) limpers = 0; // raises absorb limps
      if (allSettled()) break;
      if (raises >= 4) {
        // cap: remaining players call or fold
        // handled by loop: raise-4 players will face raises>=3 branch
      }
    }

    // preflop uncalled bet
    refundUncalled(0);

    var active = activeOffsets();

    if (active.length === 1) {
      finishFold(active[0]);
      return hand;
    }
    // all-in preflop (e.g. 4-bet shove called)
    var anyAllIn = active.some(function (q) { return remaining(q) <= 0.001; });
    if (anyAllIn) {
      while (hand.board.length < 5) hand.board.push(deck[cursor++]);
      hand.showdown = true; hand.allInShowdown = true;
      for (var ai = 0; ai < active.length; ai++) { var ao = active[ai]; if (remaining(ao) > 0.001) { /* chips behind: assume check-down, no more betting */ } }
      finishShowdown(active, true);
      return hand;
    }

    // ---- postflop ----
    var leader = raises > 0 ? lastAggressor : null;
    streetPut = {}; acted = {};
    for (off = 0; off < n; off++) { streetPut[off] = 0; acted[off] = true; }
    var postOrder = [];
    for (off = 1; off < n; off++) postOrder.push(off);
    postOrder.push(0);

    for (var st = 1; st <= 3; st++) {
      active = activeOffsets();
      if (active.length <= 1) break;
      if (st === 1) { hand.board.push(deck[cursor++], deck[cursor++], deck[cursor++]); }
      else hand.board.push(deck[cursor++]);
      var allInNow = active.every(function (q) { return remaining(q) <= 0.001; });
      if (allInNow) continue;
      var pot = potSoFar();
      var lastActive = null;
      for (var po = 0; po < postOrder.length; po++) { var pq = postOrder[po]; if (hand.foldedAt[pq] == null && remaining(pq) > 0.001) lastActive = pq; }
      var bettor = null, betAmt = 0;
      for (var pi2 = 0; pi2 < postOrder.length; pi2++) {
        var q4 = postOrder[pi2];
        if (hand.foldedAt[q4] != null) continue;
        if (remaining(q4) <= 0.001) continue;
        var stg = handStrength(q4, hand.board) + (rng() - 0.5) * 0.22;
        var need;
        if (q4 === leader) need = POST[isHero(q4) ? 'hero' : 'vill'].betCut[st];
        else need = (q4 === lastActive || leader == null && q4 === postOrder.filter(function (x) { return hand.foldedAt[x] == null; })[0]) ? STAB_CUT[st] : 0.64;
        if (stg > need) {
          var f = st === 1 ? 0.5 + rng() * 0.25 : st === 2 ? 0.55 + rng() * 0.25 : 0.6 + rng() * 0.3;
          betAmt = round2(Math.max(bb, pot * f));
          var maxBet = remaining(q4), allInBet = false;
          if (betAmt >= maxBet - 1e-9) { betAmt = maxBet; allInBet = maxBet > 0; }
          if (betAmt > 0) {
            add(st, q4, 'bet', betAmt, { to: round2((streetPut[q4] || 0) + betAmt), allIn: allInBet });
            streetPut[q4] = round2((streetPut[q4] || 0) + betAmt);
            bettor = q4;
            break;
          }
        }
        add(st, q4, 'check', 0);
      }
      if (bettor == null) {
        // checked around
        streetPut = {}; acted = {};
        for (off = 0; off < n; off++) { streetPut[off] = 0; acted[off] = true; }
        continue;
      }
      // responders, starting after the bettor and wrapping around
      var responded = [];
      var seq = [];
      for (var s1 = 1; s1 <= n; s1++) { var q5 = (bettor + s1) % n; if (q5 !== bettor) seq.push(q5); }
      for (var ri = 0; ri < seq.length; ri++) {
        var q6 = seq[ri];
        if (hand.foldedAt[q6] != null) continue;
        if (remaining(q6) <= 0.001) continue;
        var stg2 = handStrength(q6, hand.board) + (rng() - 0.5) * 0.24;
        var cutoff = POST[isHero(q6) ? 'hero' : 'vill'].callCut[st];
        if (stg2 > cutoff) {
          var callAmt = Math.min(betAmt, remaining(q6));
          var callAllIn = remaining(q6) <= betAmt + 1e-9;
          add(st, q6, 'call', round2(callAmt), { allIn: callAllIn });
          streetPut[q6] = round2((streetPut[q6] || 0) + callAmt);
          responded.push(q6);
        } else {
          hand.foldedAt[q6] = st;
          add(st, q6, 'fold', 0, {});
        }
      }
      refundUncalled(st);
      if (!responded.length) { finishFold(bettor); return hand; }
      leader = bettor;
      active = activeOffsets();
      var hasAllIn = active.some(function (q) { return remaining(q) <= 0.001; });
      if (hasAllIn) {
        while (hand.board.length < 5) hand.board.push(deck[cursor++]);
        hand.showdown = true; hand.allInShowdown = true;
        finishShowdown(active, true);
        return hand;
      }
      streetPut = {}; acted = {};
      for (off = 0; off < n; off++) { streetPut[off] = 0; acted[off] = true; }
    }

    active = activeOffsets();
    if (active.length === 1) { finishFold(active[0]); return hand; }
    while (hand.board.length < 5) hand.board.push(deck[cursor++]);
    hand.showdown = true;
    finishShowdown(active, false);
    return hand;

    /* ---------------- closing helpers (hoisted function declarations) ---------------- */
    function refundUncalled(st) {
      var g = {}, q;
      for (var ai = 0; ai < hand.actions.length; ai++) {
        var a = hand.actions[ai];
        if (a.s !== st) continue;
        if (a.t === 'post' && (a.k === 'ante' || a.k === 'dead' || a.k === 'straddle')) continue;
        g[a.off] = round2((g[a.off] || 0) + a.a);
      }
      var m1 = -1, m2 = 0, who = null;
      for (q = 0; q < n; q++) {
        var v = g[q] || 0;
        if (v > m1) { m2 = m1 < 0 ? 0 : m1; m1 = v; who = q; }
        else if (v > m2) m2 = v;
      }
      var refund = round2(m1 - m2);
      if (who != null && refund > 0.004) {
        hand.invested[who] = round2((hand.invested[who] || 0) - refund);
        hand.returns.push({ s: st, off: who, p: players[who].name, amt: refund });
      }
    }

    function rakeFor(pot) {
      if (!(pot > 0)) return 0;
      var r = Math.min(2.0, round2(pot * 0.045));
      return round2(r);
    }

    function finishFold(winnerOff, potOverride) {
      var pot = potOverride != null ? potOverride : potSoFar();
      hand.showdown = false;
      hand.pot = round2(pot);
      hand.rake = 0; hand.splash = 0;
      hand.collected[players[winnerOff].name] = round2(pot);
    }

    function finishShowdown(activeList, allInAll) {
      var q, pot = potSoFar();
      // ensure every player who is all-in for less has equalised? assume matched
      var cont = activeList.filter(function (x) { return hand.foldedAt[x] == null; });
      var scores = {}, best = -1, winners = [];
      for (q = 0; q < cont.length; q++) {
        var o = cont[q];
        var sc = E.evalInts(hand.allCards[o].concat(hand.board));
        scores[o] = sc;
        if (sc > best) { best = sc; winners = [o]; } else if (sc === best) winners.push(o);
      }
      var rake = rakeFor(pot);
      var splash = (room === 'CoinPoker' && pot > 0) ? 0.02 : 0;
      if (rake + splash >= pot) { rake = 0; splash = 0; }
      var dist = round2(pot - rake - splash);
      hand.pot = round2(pot); hand.rake = rake; hand.splash = splash;
      var share = Math.floor((dist / winners.length) * 100) / 100;
      var rem = round2(dist - share * winners.length);
      for (q = 0; q < winners.length; q++) {
        var amt = share + (q === 0 ? rem : 0);
        hand.collected[players[winners[q]].name] = round2(amt);
      }
      // reveal all cards at showdown for summary (rooms expose mucked cards too)
      for (q = 0; q < cont.length; q++) hand.shown[players[cont[q]].name] = hand.allCards[cont[q]].slice();
      hand.allInShowdown = !!allInAll;
      // descriptions for everyone who gets a "with ..." phrase
      for (q = 0; q < cont.length; q++) {
        var oo = cont[q];
        hand.desc[players[oo].name] = describeScore(scores[oo]);
      }
      hand.winners = winners.map(function (x) { return players[x].name; });
    }
  }

  /* ------------ text writers ------------ */
  function seatLinePS(name, stack, room, cur) {
    if (room === 'PokerStars') return 'Seat %s: %s ($%s in chips)'.replace('%s', ''); // unused
    return '';
  }

  function emit(room, cfg, h, meta) {
    var L = [], i, q, p;
    var bb = h.bb, sb = h.sb;
    var cur = cfg.currency;
    var SYM = cur === 'USDT' ? '₮' : '$';
    function M(x) { return SYM + (room === 'PokerStars' ? money2(x) : moneyTrim(x)); }
    function Mx(x) { return moneyTrim(x); }
    var tz = TZ[room];
    var dateStr = dtStr(meta.ts, tz);
    var playersBySeat = h.players.slice().sort(function (a, b) { return a.seat - b.seat; });
    var byOff = h.players;

    // header
    if (room === 'PokerStars') L.push('PokerStars Hand #' + meta.handId + ': Hold\'em No Limit ($' + money2(sb) + '/$' + money2(bb) + ' ' + cur + ') - ' + dateStr);
    else if (room === 'GGPoker') L.push('Poker Hand #' + meta.handId + ': Hold\'em No Limit ($' + moneyTrim(sb) + '/$' + moneyTrim(bb) + ') - ' + dateStr);
    else L.push('CoinPoker Hand #' + meta.handId + ': Hold\'em No Limit (' + SYM + moneyTrim(sb) + '/' + SYM + moneyTrim(bb) + ') - ' + dateStr);
    var label = h.n + '-max';
    L.push('Table \'' + meta.table + '\' ' + label + ' Seat #' + h.buttonSeat + ' is the button');
    for (i = 0; i < playersBySeat.length; i++) {
      L.push('Seat ' + playersBySeat[i].seat + ': ' + playersBySeat[i].name + ' (' + M(playersBySeat[i].stack) + ' in chips)');
    }

    function streetActions(st) {
      var out = [];
      for (var k = 0; k < h.actions.length; k++) if (h.actions[k].s === st) out.push(h.actions[k]);
      return out;
    }
    function emitAction(a) {
      var nm = a.p;
      if (room === 'CoinPoker') {
        if (a.t === 'post') L.push(nm + ': posts ' + (a.k === 'sb' ? 'small blind ' : 'big blind ') + M(a.a));
        else if (a.t === 'fold') L.push(nm + ': folds');
        else if (a.t === 'check') L.push(nm + ': checks');
        else if (a.t === 'call') L.push(nm + ': calls ' + M(a.a) + (a.allIn ? ' and is all-in' : ''));
        else if (a.t === 'bet') L.push(nm + ': bets ' + M(a.a) + (a.allIn ? ' and is all-in' : ''));
        else if (a.t === 'raise') L.push(nm + ': raises ' + M(a.x) + ' to ' + M(a.to) + (a.allIn ? ' and is all-in' : ''));
        return;
      }
      // PokerStars / GGPoker
      if (a.t === 'post') L.push(nm + ': posts ' + (a.k === 'sb' ? 'small blind ' : 'big blind ') + M(a.a));
      else if (a.t === 'fold') L.push(nm + ': folds');
      else if (a.t === 'check') L.push(nm + ': checks');
      else if (a.t === 'call') L.push(nm + ': calls ' + M(a.a) + (a.allIn ? ' and is all-in' : ''));
      else if (a.t === 'bet') L.push(nm + ': bets ' + M(a.a) + (a.allIn ? ' and is all-in' : ''));
      else if (a.t === 'raise') L.push(nm + ': raises ' + M(a.x) + ' to ' + M(a.to) + (a.allIn ? ' and is all-in' : ''));
    }
    function emitReturns(st) {
      for (var k = 0; k < h.returns.length; k++) {
        var r = h.returns[k];
        if (r.s !== st) continue;
        if (room === 'CoinPoker') L.push(r.p + ': RETURN ' + M(r.amt));
        else L.push('Uncalled bet (' + M(r.amt) + ') returned to ' + r.p);
      }
    }

    // posts + hole cards
    var pre = streetActions(0);
    for (i = 0; i < pre.length; i++) if (pre[i].t === 'post') emitAction(pre[i]);
    L.push('*** HOLE CARDS ***');
    if (room === 'PokerStars') {
      L.push('Dealt to Hero [' + h.heroCards.map(global.PHH.Engine.intToCard).join(' ') + ']');
    } else {
      for (i = 0; i < byOff.length; i++) {
        var po = byOff[i];
        if (po.isHero) L.push('Dealt to Hero [' + h.heroCards.map(global.PHH.Engine.intToCard).join(' ') + ']');
        else L.push('Dealt to ' + po.name + ' ');
      }
    }
    for (i = 0; i < pre.length; i++) if (pre[i].t !== 'post') emitAction(pre[i]);

    var sawFlop = h.board.length >= 3;
    if (!sawFlop) {
      emitReturns(0);
    } else {
      emitReturns(0);
      L.push('*** FLOP *** [' + h.board.slice(0, 3).map(global.PHH.Engine.intToCard).join(' ') + ']');
      var fa = streetActions(1);
      for (i = 0; i < fa.length; i++) emitAction(fa[i]);
      emitReturns(1);
      if (h.board.length >= 4) {
        L.push('*** TURN *** [' + h.board.slice(0, 3).map(global.PHH.Engine.intToCard).join(' ') + '] [' + global.PHH.Engine.intToCard(h.board[3]) + ']');
        var ta = streetActions(2);
        for (i = 0; i < ta.length; i++) emitAction(ta[i]);
        emitReturns(2);
      }
      if (h.board.length >= 5) {
        L.push('*** RIVER *** [' + h.board.slice(0, 4).map(global.PHH.Engine.intToCard).join(' ') + '] [' + global.PHH.Engine.intToCard(h.board[4]) + ']');
        var ra = streetActions(3);
        for (i = 0; i < ra.length; i++) emitAction(ra[i]);
        emitReturns(3);
      }
    }

    // showdown in-play shows
    if (h.showdown) {
      L.push(room === 'GGPoker' ? '*** SHOWDOWN ***' : '*** SHOW DOWN ***');
      var winners = h.winners || [];
      for (i = 0; i < byOff.length; i++) {
        p = byOff[i];
        if (h.foldedAt[p.off] != null) continue;
        var isWinner = winners.indexOf(p.name) >= 0;
        var cardStr = '[' + h.allCards[p.off].map(global.PHH.Engine.intToCard).join(' ') + ']';
        if (room === 'CoinPoker') {
          if (isWinner || h.allInShowdown) L.push(p.name + ': shows ' + cardStr);
        } else {
          if (isWinner) L.push(p.name + ': shows ' + cardStr + ' (' + h.desc[p.name] + ')');
          else if (h.allInShowdown) L.push(p.name + ': shows ' + cardStr + ' (' + h.desc[p.name] + ')');
          else L.push(p.name + ': mucks hand');
        }
      }
    }
    // collected
    for (i = 0; i < byOff.length; i++) {
      p = byOff[i];
      if (h.collected[p.name] > 0) L.push(p.name + ' collected ' + M(h.collected[p.name]) + ' from pot');
    }

    // summary
    L.push('*** SUMMARY ***');
    if (room === 'GGPoker') L.push('Total pot ' + M(h.pot) + ' | Rake ' + M(h.rake) + ' | Jackpot $0 | Bingo $0');
    else if (room === 'CoinPoker') L.push('Total pot ' + M(h.pot) + ' | Rake ' + M(h.rake) + ' | Splash Fee ' + M(h.splash || 0));
    else L.push('Total pot ' + M(h.pot) + ' | Rake ' + M(h.rake));
    if (h.board.length) L.push('Board [' + h.board.map(global.PHH.Engine.intToCard).join(' ') + ']');
    var foldWord = ['before Flop', 'on the Flop', 'on the Turn', 'on the River'];
    var winnersS = h.winners || [];
    for (i = 0; i < playersBySeat.length; i++) {
      p = playersBySeat[i];
      var posTag = p.pos === 'BTN' ? ' (button)' : p.pos === 'SB' ? ' (small blind)' : p.pos === 'BB' ? ' (big blind)' : '';
      var line;
      if (h.collected[p.name] > 0) {
        if (h.showdown) {
          line = 'Seat ' + p.seat + ': ' + p.name + posTag + ' showed [' + h.allCards[p.off].map(global.PHH.Engine.intToCard).join(' ') + '] and won (' + M(h.collected[p.name]) + ') with ' + h.desc[p.name];
        } else {
          line = 'Seat ' + p.seat + ': ' + p.name + posTag + ' collected (' + M(h.collected[p.name]) + ')';
        }
      } else if (h.foldedAt[p.off] != null) {
        line = 'Seat ' + p.seat + ': ' + p.name + posTag + ' folded ' + foldWord[Math.min(3, h.foldedAt[p.off])];
      } else if (h.showdown) {
        var cs = '[' + h.allCards[p.off].map(global.PHH.Engine.intToCard).join(' ') + ']';
        if (room === 'PokerStars') line = 'Seat ' + p.seat + ': ' + p.name + posTag + ' mucked ' + cs;
        else line = 'Seat ' + p.seat + ': ' + p.name + posTag + ' showed ' + cs + ' and lost with ' + h.desc[p.name];
      } else {
        line = 'Seat ' + p.seat + ': ' + p.name + posTag + ' folded before Flop';
      }
      L.push(line);
    }
    return L.join('\n');
  }

  /* ------------ room file generation ------------ */
  var ROOM_CFG = {
    PokerStars: { count: 2000, sb: 0.25, bb: 0.50, currency: 'USD', idBase: 238100000000, startTs: Date.UTC(2026, 8, 1, 12, 0, 0), spanDays: 88 },
    GGPoker: { count: 1700, sb: 0.10, bb: 0.25, currency: 'USD', idBase: 238400000000, startTs: Date.UTC(2026, 8, 14, 9, 0, 0), spanDays: 78 },
    CoinPoker: { count: 1300, sb: 0.50, bb: 1.00, currency: 'USDT', idBase: 91000000000, startTs: Date.UTC(2026, 9, 1, 15, 0, 0), spanDays: 66 }
  };

  var capturedHands = null; // debug / test hook: filled when generate({ keepHands: true })

  function generateRoom(room, count, seed) {
    var base = ROOM_CFG[room];
    var cfg = { sb: base.sb, bb: base.bb, currency: base.currency };
    var rng = mulberry32(seed >>> 0);
    var start = base.startTs, spanMs = base.spanDays * 86400000;
    var stamps = [];
    for (var i = 0; i < count; i++) {
      var ts = start + Math.floor(((i + rng() * 0.95) / count) * spanMs);
      stamps.push(ts);
    }
    stamps.sort(function (a, b) { return a - b; });
    var out = [];
    for (i = 0; i < count; i++) {
      var h = simulate(room, cfg, rng);
      var handId;
      if (room === 'PokerStars') handId = String(base.idBase + i * 7 + 3);
      else if (room === 'GGPoker') handId = 'RC' + (base.idBase + i * 11 + 5);
      else handId = String(base.idBase + i * 13 + 7);
      var tables = TABLES[room];
      var table = tables[Math.floor(rng() * tables.length)];
      if (capturedHands) {
        h.id = (room === 'CoinPoker' ? 'CoinPoker' : room) + ':' + handId;
        h.room = room; h.handId = handId; h.ts = stamps[i]; h.table = table;
        h.sb = cfg.sb; h.bb = cfg.bb; h.currency = cfg.currency; h.isTournament = false;
        capturedHands.push(h);
      }
      out.push(emit(room, cfg, h, { handId: handId, ts: stamps[i], table: table }));
    }
    return out.join('\n\n') + '\n';
  }

  function generate(opts) {
    opts = opts || {};
    var seed = opts.seed == null ? 20261227 : opts.seed;
    var psCount = opts.ps == null ? 2000 : opts.ps;
    var ggCount = opts.gg == null ? 1700 : opts.gg;
    var cpCount = opts.cp == null ? 1300 : opts.cp;
    var files = [];
    capturedHands = opts.keepHands ? [] : null;
    if (psCount > 0) files.push({ name: 'PokerStars-sample-USD.txt', room: 'PokerStars', count: psCount, text: generateRoom('PokerStars', psCount, seed + 101) });
    if (ggCount > 0) files.push({ name: 'GGPoker-sample-USD.txt', room: 'GGPoker', count: ggCount, text: generateRoom('GGPoker', ggCount, seed + 202) });
    if (cpCount > 0) files.push({ name: 'CoinPoker-sample-USDT.txt', room: 'CoinPoker', count: cpCount, text: generateRoom('CoinPoker', cpCount, seed + 303) });
    var total = psCount + ggCount + cpCount;
    var hands = capturedHands; capturedHands = null;
    return { files: files, total: total, seed: seed, hands: hands || undefined };
  }

  function setParams(p) {
    if (!p) return;
    if (p.heroBet) POST.hero.betCut = p.heroBet;
    if (p.heroCall) POST.hero.callCut = p.heroCall;
    if (p.villBet) POST.vill.betCut = p.villBet;
    if (p.villCall) POST.vill.callCut = p.villCall;
    if (p.stab) { STAB_CUT[1] = p.stab[0]; STAB_CUT[2] = p.stab[1]; STAB_CUT[3] = p.stab[2]; }
  }
  global.PHH = global.PHH || {};
  global.PHH.Sample = { generate: generate, generateRoom: generateRoom, describeScore: describeScore, _setParams: setParams };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.PHH.Sample;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
