/* PHH Engine — exact hand-computed poker analytics, 7-card evaluator,
 * all-in equity (exact enumeration for 0-2 cards to come, seeded Monte Carlo
 * preflop), positional splits, red/blue-line series, leak diagnostics and
 * hand-view builders. Pure JS, zero dependencies. Runs in Worker, page, Node. */
(function (global) {
  'use strict';

  var RANK_CHARS = '23456789TJQKA';
  var SUIT_CHARS = 'cdhs';

  function cardToInt(c) {
    if (typeof c === 'number') return c;
    if (!c) return -1;
    var s = String(c).trim();
    var r = RANK_CHARS.indexOf(s.charAt(0).toUpperCase());
    if (r < 0 && s.charAt(0) === '1' && s.charAt(1) === '0') { r = 8; s = 'T' + s.slice(2); }
    var su = SUIT_CHARS.indexOf(s.charAt(s.length - 1).toLowerCase());
    if (r < 0 || su < 0) return -1;
    return r * 4 + su;
  }
  function cardsToInts(arr) {
    var out = [];
    if (!arr) return out;
    for (var i = 0; i < arr.length; i++) { var c = cardToInt(arr[i]); if (c >= 0) out.push(c); }
    return out;
  }
  function intToCard(c) { return RANK_CHARS.charAt(c >> 2) + SUIT_CHARS.charAt(c & 3); }

  /* ------------------------------------------------------------------ */
  /* Hand evaluator (5, 6 or 7 cards)                                    */
  /* ------------------------------------------------------------------ */
  function straightHigh(m) {
    for (var hi = 12; hi >= 4; hi--) {
      var w = 0x1F << (hi - 4);
      if ((m & w) === w) return hi;
    }
    if ((m & 0x100F) === 0x100F) return 3; // A-2-3-4-5 wheel (5-high)
    return -1;
  }
  function mk(cat, a, b, c, d, e) {
    return (((((cat * 15 + a) * 15 + b) * 15 + c) * 15 + d) * 15 + e);
  }

  var _rc = new Int8Array(13), _sc = new Int8Array(4), _sm = new Int32Array(4);
  function evalInts(cards) {
    var i, n = cards.length;
    if (n < 5 || n > 7) return -1;
    _rc.fill(0); _sc.fill(0); _sm.fill(0);
    var rmask = 0;
    for (i = 0; i < n; i++) {
      var cd = cards[i], r = cd >> 2, s = cd & 3;
      _rc[r]++; _sc[s]++; _sm[s] |= (1 << r); rmask |= (1 << r);
    }
    var flushSuit = -1;
    for (s = 0; s < 4; s++) if (_sc[s] >= 5) flushSuit = s;
    if (flushSuit >= 0) {
      var sf = straightHigh(_sm[flushSuit]);
      if (sf >= 0) return mk(8, sf, 0, 0, 0, 0);
    }
    var quad = -1, trips = [], pairs = [];
    for (r = 12; r >= 0; r--) {
      var k = _rc[r];
      if (k === 4) quad = r;
      else if (k === 3) trips.push(r);
      else if (k === 2) pairs.push(r);
    }
    if (quad >= 0) {
      var kick = 0;
      for (r = 12; r >= 0; r--) if (r !== quad && _rc[r] > 0) { kick = r; break; }
      return mk(7, quad, kick, 0, 0, 0);
    }
    if (trips.length >= 1 && (trips.length >= 2 || pairs.length >= 1)) {
      var t = trips[0];
      var p = trips.length >= 2 ? Math.max(trips[1], pairs.length ? pairs[0] : -1) : pairs[0];
      return mk(6, t, p, 0, 0, 0);
    }
    if (flushSuit >= 0) {
      var fm = _sm[flushSuit], fr = [];
      for (r = 12; r >= 0 && fr.length < 5; r--) if (fm & (1 << r)) fr.push(r);
      return mk(5, fr[0], fr[1], fr[2], fr[3], fr[4]);
    }
    var st = straightHigh(rmask);
    if (st >= 0) return mk(4, st, 0, 0, 0, 0);
    if (trips.length >= 1) {
      var tk = [];
      for (r = 12; r >= 0 && tk.length < 2; r--) if (r !== trips[0] && _rc[r] > 0) tk.push(r);
      return mk(3, trips[0], tk[0] || 0, tk[1] || 0, 0, 0);
    }
    if (pairs.length >= 2) {
      var pk = 0;
      for (r = 12; r >= 0; r--) if (r !== pairs[0] && r !== pairs[1] && _rc[r] > 0) { pk = r; break; }
      return mk(2, pairs[0], pairs[1], pk, 0, 0);
    }
    if (pairs.length === 1) {
      var pk2 = [];
      for (r = 12; r >= 0 && pk2.length < 3; r--) if (r !== pairs[0] && _rc[r] > 0) pk2.push(r);
      return mk(1, pairs[0], pk2[0] || 0, pk2[1] || 0, pk2[2] || 0, 0);
    }
    var hs = [];
    for (r = 12; r >= 0 && hs.length < 5; r--) if (_rc[r] > 0) hs.push(r);
    return mk(0, hs[0] || 0, hs[1] || 0, hs[2] || 0, hs[3] || 0, hs[4] || 0);
  }

  var CATEGORY_NAMES = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'];
  function describeScore(score) {
    if (score < 0) return '';
    var cat = Math.floor(score / 759375); // 15^5
    return CATEGORY_NAMES[cat] || '';
  }
  function evalCards(cards) { return evalInts(cardsToInts(cards)); }

  /* ------------------------------------------------------------------ */
  /* RNG + all-in equity                                                 */
  /* ------------------------------------------------------------------ */
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /* Returns {equity, exact, iterations} or null when inputs are invalid. */
  function equity(hero, villains, board, opts) {
    opts = opts || {};
    if (!hero || hero.length < 2 || !villains || !villains.length) return null;
    var i, j, v;
    var seen = new Uint8Array(52), all = [hero[0], hero[1]];
    for (i = 0; i < (board ? board.length : 0); i++) all.push(board[i]);
    for (v = 0; v < villains.length; v++) {
      if (!villains[v] || villains[v].length < 2) return null;
      all.push(villains[v][0], villains[v][1]);
    }
    for (i = 0; i < all.length; i++) {
      if (all[i] < 0 || all[i] > 51 || seen[all[i]]) return null;
      seen[all[i]] = 1;
    }
    var b0 = board ? board.slice() : [];
    var need = 5 - b0.length;
    if (need < 0) return null;
    var deck = [];
    for (i = 0; i < 52; i++) if (!seen[i]) deck.push(i);
    var nOpp = villains.length;
    var heroArr = [hero[0], hero[1]];
    var oppArrs = villains.map(function (x) { return [x[0], x[1]]; });

    function runout(fullBoard) {
      var hs = evalInts(heroArr.concat(fullBoard));
      var mx = hs, shares = 1, opp, os;
      var oppScores = new Array(nOpp);
      for (opp = 0; opp < nOpp; opp++) {
        os = evalInts(oppArrs[opp].concat(fullBoard));
        oppScores[opp] = os;
        if (os > mx) { mx = os; shares = 1; }
        else if (os === mx) shares++;
      }
      return hs === mx ? 1 / shares : 0;
    }

    var score = 0, total = 0, exact = false, iters, it;
    if (need === 0) { exact = true; total = 1; score = runout(b0); }
    else if (need === 1) {
      exact = true; var d0 = deck.length; total = d0;
      for (i = 0; i < d0; i++) score += runout(b0.concat([deck[i]]));
    } else if (need === 2) {
      exact = true; var d1 = deck.length; total = d1 * (d1 - 1) / 2;
      for (i = 0; i < d1; i++) for (j = i + 1; j < d1; j++) score += runout(b0.concat([deck[i], deck[j]]));
    } else {
      iters = opts.iterations || 2500;
      var rnd = mulberry32((opts.seed == null ? 1234567 : opts.seed) >>> 0);
      var pool = deck.slice(), plen = pool.length, picks = new Array(need);
      for (it = 0; it < iters; it++) {
        for (i = 0; i < need; i++) {
          j = i + Math.floor(rnd() * (plen - i));
          var tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp; picks[i] = pool[i];
        }
        score += runout(b0.concat(picks));
      }
      total = iters;
    }
    if (!(total > 0)) return null;
    return { equity: score / total, exact: exact, iterations: total };
  }

  /* ------------------------------------------------------------------ */
  /* Grouping helpers                                                    */
  /* ------------------------------------------------------------------ */
  function groupKey(hand) { return hand.isTournament ? 'TOURNEY' : (hand.currency || 'USD'); }
  var GROUP_TITLES = { USD: 'Cash · USD', EUR: 'Cash · EUR', GBP: 'Cash · GBP', USDT: 'Cash · USDT', CNY: 'Cash · CNY', CAD: 'Cash · CAD', AUD: 'Cash · AUD', INR: 'Cash · INR', BRL: 'Cash · BRL', JPY: 'Cash · JPY', PLAY: 'Play money', PLAYCHIPS: 'Home game chips (PokerNow)', TOURNEY: 'Tournaments (chips)' };
  function groupLabel(key, hands) {
    var t = GROUP_TITLES[key] || ('Cash · ' + key);
    return hands != null ? t + ' (' + hands + ' hands)' : t;
  }
  var GROUP_SYMBOLS = { USD: '$', EUR: '€', GBP: '£', USDT: '₮', CNY: '¥', CAD: 'C$', AUD: 'A$', INR: '₹', BRL: 'R$', JPY: '¥' };
  function symbolFor(key) { return GROUP_SYMBOLS[key] || ''; }

  /* ------------------------------------------------------------------ */
  /* Hero / dealt helpers                                                */
  /* ------------------------------------------------------------------ */
  function isPlayer(hand, name) {
    if (!hand.players) return false;
    for (var i = 0; i < hand.players.length; i++) if (hand.players[i].n === name) return true;
    return !!(hand.invested && name in hand.invested) || !!(hand.collected && name in hand.collected);
  }
  function heroCardsFor(hand, hero) {
    var auto = hand.autoHero || hand.heroName;
    if (hero === auto && hand.heroCards && hand.heroCards.length >= 2) return hand.heroCards;
    if (hand.shown && hand.shown[hero] && hand.shown[hero].length >= 2) return hand.shown[hero];
    if (hand.room === 'PokerNow' && hero === auto && hand.ownerCards && hand.ownerCards.length >= 2) return hand.ownerCards;
    return null;
  }
  function isDealt(hand, hero) {
    if (!hero) return false;
    var room = hand.room, d = hand.dealtIn || [];
    if (room === 'GGPoker' || room === 'CoinPoker' || room === 'PokerNow') {
      if (d.length) return d.indexOf(hero) >= 0;
      return isPlayer(hand, hero);
    }
    // PokerStars / ACR: "Dealt to" is printed only for the exporting hero in
    // recent formats; legacy ACR lists everyone via "received card".
    if (d.length) {
      if (d.indexOf(hero) >= 0) return true;
      if ((hand.autoHero || hand.heroName) === hero) return false; // owner was not dealt this hand
      return isPlayer(hand, hero);
    }
    return isPlayer(hand, hero);
  }

  /* ------------------------------------------------------------------ */
  /* All-in EV for one hand                                              */
  /* ------------------------------------------------------------------ */
  function computeHandEV(hand, hero) {
    if (!hand || !hero) return null;
    if (hand.showdown !== true) return null;
    var A = hand.actions || [], i;
    var hc = heroCardsFor(hand, hero);
    if (!hc) return null;
    var board = cardsToInts(hand.board || []);
    if (board.length !== 5) return null;
    // hero must go all-in before the river and never fold
    var allInStreet = -1, heroFolded = false, heroActions = 0;
    for (i = 0; i < A.length; i++) {
      var a = A[i];
      if (a.p !== hero) continue;
      heroActions++;
      if (a.t === 'fold') heroFolded = true;
      if (a.allIn && a.s <= 3 && allInStreet < 0) allInStreet = a.s;
    }
    if (heroFolded || allInStreet < 0 || allInStreet >= 3) return null;
    // every player who put money in and did not fold must have known cards
    var shown = hand.shown || {}, invested = hand.invested || {}, folded = hand.folded || {};
    var contenders = [], p;
    for (p in invested) {
      if (!Object.prototype.hasOwnProperty.call(invested, p)) continue;
      if (!(invested[p] > 0)) continue;
      if (folded[p]) continue;
      contenders.push(p);
    }
    if (contenders.indexOf(hero) < 0) return null;
    var villains = [];
    for (i = 0; i < contenders.length; i++) {
      p = contenders[i];
      if (p === hero) continue;
      if (!shown[p] || shown[p].length < 2) return null;
      villains.push(cardsToInts(shown[p]));
    }
    if (!villains.length || villains.length > 4) return null;
    // all folded players who showed cards are ignored; they are not contenders
    var potTotal = 0;
    for (p in hand.collected) if (Object.prototype.hasOwnProperty.call(hand.collected, p)) potTotal += hand.collected[p];
    if (!(potTotal > 0)) return null;
    var heroInvested = invested[hero] || 0;
    // Only the board cards known at the moment of the all-in count as known:
    // preflop -> nothing, flop -> 3 cards, turn -> 4 cards. Later streets are
    // exactly what the equity calculation must average over.
    var knownBoardLen = allInStreet === 0 ? 0 : (allInStreet === 1 ? 3 : 4);
    var eq = equity(cardsToInts(hc), villains, board.slice(0, knownBoardLen), {
      iterations: 2500,
      seed: hashStr(hand.id + '|' + hero + '|' + allInStreet)
    });
    if (!eq) return null;
    var actualNet = Math.round(((hand.collected[hero] || 0) - heroInvested) * 100) / 100;
    var evNet = Math.round((eq.equity * potTotal - heroInvested) * 100) / 100;
    return {
      equity: eq.equity, exact: eq.exact, iterations: eq.iterations,
      street: allInStreet, potTotal: potTotal, heroInvested: heroInvested,
      actualNet: actualNet, evNet: evNet, diff: Math.round((evNet - actualNet) * 100) / 100,
      villainCount: villains.length
    };
  }

  /* ------------------------------------------------------------------ */
  /* Per-hand facts for a hero perspective                               */
  /* ------------------------------------------------------------------ */
  function factsFor(hand, hero) {
    var bb = hand.bb > 0 ? hand.bb : 1;
    var invested = hand.invested || {}, collected = hand.collected || {};
    var A = hand.actions || [];
    var net = Math.round((((collected[hero] || 0) - (invested[hero] || 0))) * 100) / 100;
    var f = {
      id: hand.id, dealt: false, net: net, netBB: net / bb, pos: (hand.positions || {})[hero] || '—',
      vpip: false, pfr: false,
      threeBetOpp: false, threeBet: false, f3betOpp: false, f3betFold: false,
      cbetOpp: false, cbetMade: false, fcbOpp: false, fcbFold: false,
      sawFlop: false, wentToShowdown: false, wonAtShowdown: false,
      agg: 0, calls: 0, ev: null, evNet: null, equity: null,
      pot: hand.pot || 0, isTournament: !!hand.isTournament, currency: hand.currency,
      ts: hand.ts || 0, players: hand.tableSize || (hand.players ? hand.players.length : 0)
    };
    if (!isDealt(hand, hero)) return f;
    f.dealt = true;

    // ---------------- preflop ----------------
    var raises = 0, heroActedYet = false, heroRaised = false, facing3Bet = false;
    var lastAggressor = null, heroFoldedPre = false, i, a;
    for (i = 0; i < A.length; i++) {
      a = A[i];
      if (a.s !== 0 || a.t === 'post') continue;
      var isHero = a.p === hero;
      if (a.t === 'fold') {
        if (isHero) {
          heroFoldedPre = true;
          if (!heroActedYet) { heroActedYet = true; if (raises === 1) f.threeBetOpp = true; }
          if (facing3Bet) { f.f3betOpp = true; f.f3betFold = true; facing3Bet = false; }
        }
        continue;
      }
      if (a.t === 'check') continue;
      if (a.t === 'call') {
        if (isHero) {
          f.vpip = true;
          if (!heroActedYet) { heroActedYet = true; if (raises === 1) f.threeBetOpp = true; }
          if (facing3Bet) { f.f3betOpp = true; facing3Bet = false; }
        }
        continue;
      }
      // bet / raise (aggression)
      if (a.t === 'bet' && a.s !== 0) continue; // postflop handled later
      if (!isHero && heroRaised) facing3Bet = true;
      if (isHero) {
        f.vpip = true; f.pfr = true;
        if (!heroActedYet) {
          heroActedYet = true;
          if (raises === 1) { f.threeBetOpp = true; f.threeBet = true; }
        }
        if (facing3Bet) { f.f3betOpp = true; facing3Bet = false; }
        heroRaised = true;
      }
      raises++;
      lastAggressor = a.p;
    }

    // ---------------- postflop ----------------
    var hasPostflop = false, heroFoldedPost = false;
    for (i = 0; i < A.length; i++) {
      a = A[i];
      if (a.s < 1 || a.s > 3) continue;
      hasPostflop = true;
      if (a.p !== hero) continue;
      if (a.t === 'bet' || a.t === 'raise') f.agg++;
      else if (a.t === 'call') f.calls++;
      else if (a.t === 'fold') heroFoldedPost = true;
    }
    // A board of 3+ cards means the flop was dealt even if all players were
    // already all-in and no postflop actions were recorded.
    var flopDealt = !!(hand.board && hand.board.length >= 3);
    f.sawFlop = !heroFoldedPre && (hasPostflop || flopDealt);

    // flop actions for c-bet stats
    var flopActs = [];
    for (i = 0; i < A.length; i++) if (A[i].s === 1) flopActs.push(A[i]);

    if (f.sawFlop && flopActs.length) {
      // Flop c-bet: hero is the preflop aggressor and gets to bet before any bet
      if (lastAggressor === hero) {
        for (i = 0; i < flopActs.length; i++) {
          a = flopActs[i];
          if (a.p === hero) {
            f.cbetOpp = true;
            if (a.t === 'bet' || a.t === 'raise') f.cbetMade = true;
            break;
          }
          if (a.t === 'bet' || a.t === 'raise') break; // somebody bet before hero
        }
      } else if (lastAggressor && lastAggressor !== hero) {
        // Fold to c-bet: first flop bet is made by the preflop aggressor
        var firstBet = -1;
        for (i = 0; i < flopActs.length; i++) {
          if (flopActs[i].t === 'bet' || flopActs[i].t === 'raise') { firstBet = i; break; }
        }
        if (firstBet >= 0 && flopActs[firstBet].p === lastAggressor && flopActs[firstBet].t === 'bet') {
          var raisedFirst = false;
          for (i = firstBet + 1; i < flopActs.length; i++) {
            a = flopActs[i];
            if (a.t === 'raise') { raisedFirst = true; break; }
            if (a.p === hero) {
              f.fcbOpp = true;
              if (a.t === 'fold') f.fcbFold = true;
              break;
            }
          }
        }
      }
    }

    // showdown stats
    var reachedShowdown = f.sawFlop && !heroFoldedPost && hand.showdown === true;
    f.wentToShowdown = reachedShowdown;
    f.wonAtShowdown = reachedShowdown && (collected[hero] || 0) > 0;

    // all-in EV
    if (hand.showdown === true) {
      var ev = computeHandEV(hand, hero);
      if (ev) { f.ev = ev.equity; f.evNet = ev.evNet; f.evDetail = ev; }
    }
    return f;
  }

  /* ------------------------------------------------------------------ */
  /* Leak finder                                                         */
  /* ------------------------------------------------------------------ */
  function pct(x) { return x == null ? null : x * 100; }
  function fmtPct(x) { return x == null ? '—' : (Math.round(x * 10) / 10).toFixed(1) + '%'; }
  function fmtNum(x, d) { return x == null ? '—' : Number(x).toFixed(d == null ? 1 : d); }

  function confidenceFor(n, thresholds) {
    thresholds = thresholds || [30, 100, 300];
    if (n >= thresholds[2]) return 'high';
    if (n >= thresholds[1]) return 'medium';
    if (n >= thresholds[0]) return 'low';
    return 'very low';
  }
  var CONF_RANK = { high: 3, medium: 2, low: 1, 'very low': 0 };
  var SEV_RANK = { high: 0, medium: 1, low: 2, info: 3 };

  function findLeaks(m, ctx) {
    var leaks = [], strengths = [];
    var ring = m.sizeHint === 'full-ring';
    var H = m.hands;
    if (!H) return { leaks: leaks, strengths: strengths };
    var hands = H;
    var c = m.counts;
    var add = function (id, severity, title, statLine, sample, confText, explain, fix, extra) {
      var o = { id: id, severity: severity, title: title, stat: statLine, sample: sample, confidence: confText, explain: explain, fix: fix };
      if (extra) for (var k in extra) o[k] = extra[k];
      leaks.push(o);
    };

    // --- preflop looseness / passivity ---
    var gap = m.vpip != null && m.pfr != null ? (m.vpip - m.pfr) * 100 : null;
    var gapRule = gap != null && hands >= 150 && gap >= (ring ? 7 : 8);
    if (gapRule) {
      add('vpip_pfr_gap', gap >= 12 ? 'high' : 'medium',
        'Loose-passive preflop: calling more than raising',
        'VPIP ' + fmtPct(m.vpip * 100) + ' · PFR ' + fmtPct(m.pfr * 100) + ' · gap ' + fmtNum(gap) + ' pts',
        hands + ' hands · ' + fmtPct(m.vpip * 100) + ' VPIP over ' + c.vpip + ' hands',
        confidenceFor(hands),
        'You enter ' + fmtPct(m.vpip * 100) + ' of pots but raise only ' + fmtPct(m.pfr * 100) + '. A gap of ' + fmtNum(gap) + ' points means a big share of your range goes in as calls and limps. Called hands play poorly out of position, rarely win big pots and invite others into the pot behind you.',
        'Turn roughly one in four of your non-blind preflop calls into either a raise (when first in or isolating a limper) or a fold. Tighten early-position calls first: they are the least profitable.');
    } else {
      if (m.vpip != null && hands >= 200 && m.vpip * 100 > (ring ? 24 : 30)) {
        add('vpip_high', 'medium', 'Playing too many hands preflop',
          'VPIP ' + fmtPct(m.vpip * 100) + ' vs ' + (ring ? '18–20%' : '22–26%') + ' baseline',
          hands + ' hands', confidenceFor(hands),
          'You voluntarily enter ' + fmtPct(m.vpip * 100) + ' of pots. Against players who fold less than you hope, the weakest of those hands lose money postflop.',
          'Cut the bottom of your open and call ranges, starting with offsuit hands in EP/MP and weak aces in the small blind.');
      }
      if (m.pfr != null && hands >= 200 && m.pfr * 100 < (ring ? 12 : 15)) {
        add('pfr_low', 'medium', 'Raising too little preflop',
          'PFR ' + fmtPct(m.pfr * 100) + ' vs ' + (ring ? '14–17%' : '17–21%') + ' baseline',
          hands + ' hands', confidenceFor(hands),
          'Your raise frequency is low for the position mix you play. Limping and calling give up the initiative: you win fewer pots without a showdown and face tougher decisions after the flop.',
          'Raise or fold as your default preflop; reserve calls for hands that play well multiway (small pairs, suited connectors) and for defending the blinds.');
      }
    }

    // --- positional discipline ---
    var pos = m.positions || {};
    if (pos.BTN && pos.BTN.hands >= 120 && pos.BTN.vpip != null && pos.BTN.vpip * 100 < (ring ? 28 : 34) && pos.BTN.counts.vpip >= 20) {
      add('btn_tight', 'medium', 'Button is too tight',
        'BTN VPIP ' + fmtPct(pos.BTN.vpip * 100) + ' vs 40–50% open target (6-max)',
        pos.BTN.hands + ' BTN hands', confidenceFor(pos.BTN.hands, [50, 150, 400]),
        'The button is your most profitable seat because you act last after the flop. Entering only ' + fmtPct(pos.BTN.vpip * 100) + ' of buttons leaves money on the table: steals and in-position pots are being folded away.',
        'Open wider from the button: add suited gappers, offsuit broadways and weaker aces until you are raising around 2 in 5 buttons when it folds to you.');
    }
    if (pos.CO && pos.CO.hands >= 120 && pos.CO.vpip != null && pos.CO.vpip * 100 < (ring ? 15 : 20) && pos.CO.counts.vpip >= 12) {
      add('co_tight', 'low', 'Cutoff is too tight',
        'CO VPIP ' + fmtPct(pos.CO.vpip * 100) + ' vs 24–28% open target (6-max)',
        pos.CO.hands + ' CO hands', confidenceFor(pos.CO.hands, [50, 150, 400]),
        'You are passing up profitable cutoff opens. The cutoff is the second-best seat at a 6-max table: only the button and blinds act after you, so more hands can be opened profitably than from EP/MP.',
        'Add suited connectors, suited one-gappers and offsuit broadways to your cutoff opening range.');
    }
    if (pos.BB && pos.BB.hands >= 120 && pos.BB.vpip != null && pos.BB.vpip * 100 < (ring ? 14 : 16) && pos.BB.counts.vpip >= 6) {
      add('bb_tight', 'medium', 'Folding too much in the big blind',
        'BB VPIP ' + fmtPct(pos.BB.vpip * 100) + ' vs 22–30% defend target',
        pos.BB.hands + ' BB hands', confidenceFor(pos.BB.hands, [50, 150, 400]),
        'Already having a full big blind in the pot gives you a discount on every call. Entering only ' + fmtPct(pos.BB.vpip * 100) + ' of big blinds means you are surrendering that dead money too often to steals.',
        'Defend wider versus late-position raises: small pairs, suited hands, connected hands and A-x suited. Fold the dominated offsuit junk instead.');
    }
    if (pos.SB && pos.SB.hands >= 110 && pos.SB.vpip != null && pos.SB.vpip * 100 < (ring ? 13 : 16) && pos.SB.counts.vpip >= 5) {
      add('sb_tight', 'medium', 'Folding too much in the small blind',
        'SB VPIP ' + fmtPct(pos.SB.vpip * 100) + ' vs 24–32% target',
        pos.SB.hands + ' SB hands', confidenceFor(pos.SB.hands, [50, 150, 400]),
        'The small blind is the worst seat after the flop, so folding is fine against a raise — but a ' + fmtPct(pos.SB.vpip * 100) + ' entry rate suggests you are also passing on limped or folded pots where completing or raising prints money.',
        'Vs a limp, complete or raise with a wide linear range; vs a raise, 3-bet or fold rather than calling out of position.');
    }

    // --- 3-betting ---
    if (c.threeBetOpp >= 80) {
      var tb = m.threeBet * 100;
      if (tb < (ring ? 4 : 5)) {
        add('threebet_low', 'low', 'Under 3-betting preflop',
          '3-Bet ' + fmtPct(tb) + ' over ' + c.threeBetOpp + ' spots vs 6–9% baseline',
          c.threeBetOpp + ' 3-bet opportunities', confidenceFor(c.threeBetOpp, [40, 120, 300]),
          'You re-raise only ' + fmtPct(tb) + ' of the times you face a single raise. Calling instead lets the original raiser keep the initiative and drags the blinds in cheaply.',
          'Look for hands just below your calling threshold (A-x suited, K-Q, medium pairs in the blinds) and turn some calls into 3-bets, especially on the button and in the small blind.');
      } else if (tb > 13) {
        add('threebet_high', 'low', '3-betting too often',
          '3-Bet ' + fmtPct(tb) + ' over ' + c.threeBetOpp + ' spots vs 6–9% baseline',
          c.threeBetOpp + ' 3-bet opportunities', confidenceFor(c.threeBetOpp, [40, 120, 300]),
          'Re-raising ' + fmtPct(tb) + ' of raises is well above a healthy baseline. Good players will start calling in position and 4-betting, putting you in inflated pots with marginal hands.',
          'Tighten your 3-betting range out of position (SB/BB) and keep the weaker suited hands as calls instead.');
      }
    }
    if (c.f3betOpp >= 40) {
      var f3 = m.foldTo3Bet * 100;
      if (f3 > 66) {
        add('fold3bet_high', 'medium', 'Folding too much to 3-bets',
          'Fold to 3-Bet ' + fmtPct(f3) + ' over ' + c.f3betOpp + ' spots vs 50–58% baseline',
          c.f3betOpp + ' 3-bet spots faced', confidenceFor(c.f3betOpp, [25, 80, 200]),
          'After raising, you fold to a re-raise ' + fmtPct(f3) + ' of the time. Regular opponents can profitably 3-bet any two cards against your opens.',
          'Continue with more of your opening range: call 3-bets in position with suited broadways and medium pairs; use a few suited blockers to 4-bet instead of folding.');
      }
    }

    // --- flop c-betting ---
    if (c.cbetOpp >= 40) {
      var cb = m.cbet * 100;
      if (cb < 45) {
        add('cbet_low', cb < 38 ? 'high' : 'medium', 'Not c-betting enough on the flop',
          'Flop C-Bet ' + fmtPct(cb) + ' over ' + c.cbetOpp + ' flops vs 52–60% baseline',
          c.cbetOpp + ' flop c-bet opportunities', confidenceFor(c.cbetOpp, [30, 90, 200]),
          'As the preflop raiser you bet only ' + fmtPct(cb) + ' of flops. Checking back gives away the pot on boards where opponents usually missed; your strong hands also get underpaid because your betting range is too weak.',
          'On dry boards that favour the raiser (A-high, K-high, paired, disconnected) bet small (25–33% pot) with most of your range; check only your weakest give-ups and traps.');
      } else if (cb > 82) {
        add('cbet_high', 'low', 'C-betting too often on the flop',
          'Flop C-Bet ' + fmtPct(cb) + ' over ' + c.cbetOpp + ' flops vs 52–60% baseline',
          c.cbetOpp + ' flop c-bet opportunities', confidenceFor(c.cbetOpp, [30, 90, 200]),
          'Betting ' + fmtPct(cb) + ' of flops means your checking range is nearly empty. Observant opponents can call down light and raise your weak bets on boards that connect with their calling ranges.',
          'Give up more on boards that favour the caller (low connected, monotone or three-to-a-flush textures). Check back medium showdown hands on the flop to protect your checking range.');
      }
    }
    if (c.fcbOpp >= 40) {
      var fcb = m.foldToCbet * 100;
      if (fcb > 60) {
        add('foldcbet_high', fcb > 68 ? 'high' : 'medium', 'Over-folding to flop c-bets',
          'Fold to C-Bet ' + fmtPct(fcb) + ' over ' + c.fcbOpp + ' flops vs 45–55% baseline',
          c.fcbOpp + ' flops faced', confidenceFor(c.fcbOpp, [30, 90, 200]),
          'You fold ' + fmtPct(fcb) + ' of the time when the preflop raiser bets the flop. Any opponent who notices can c-bet any two cards and win the pot immediately.',
          'Defend more flops with backdoor draws, overcards and weak pairs, and raise a few strong draws. Position matters: call wider in position, tighten the weakest floats out of position.');
      } else if (fcb < 35) {
        add('foldcbet_low', 'low', 'Calling too many flop c-bets',
          'Fold to C-Bet ' + fmtPct(fcb) + ' over ' + c.fcbOpp + ' flops vs 45–55% baseline',
          c.fcbOpp + ' flops faced', confidenceFor(c.fcbOpp, [30, 90, 200]),
          'You continue against ' + fmtPct(100 - fcb) + ' of flop c-bets. Many of those calls are with hands that cannot improve or cannot stand another barrel, which inflates your losses on later streets.',
          'Call with hands that have real equity (pairs, gutshots, backdoor flush draws) and fold the weakest overcards and low-gap hands without a plan for the turn.');
      }
    }

    // --- showdown-bound leaks ---
    if (c.sawFlop >= 100) {
      var wtsd = m.wtsd * 100, wsd = m.wsd != null ? m.wsd * 100 : null;
      if (wtsd > 33) {
        add('wtsd_high', wtsd > 36 ? 'high' : 'medium', 'Calling down too light',
          'WTSD ' + fmtPct(wtsd) + ' vs 27–30% baseline' + (wsd != null ? ' · W$SD ' + fmtPct(wsd) : ''),
          c.sawFlop + ' flops seen · ' + c.sd + ' showdowns', confidenceFor(c.sawFlop, [60, 150, 400]),
          wsd != null && wsd < 50
            ? 'You reach showdown in ' + fmtPct(wtsd) + ' of the pots you see a flop with, and win only ' + fmtPct(wsd) + ' of those showdowns. That pattern means marginal hands are being taken too far against betting ranges that are stronger than yours.'
            : 'You reach showdown in ' + fmtPct(wtsd) + ' of the pots you see a flop with' + (wsd != null ? ' (winning ' + fmtPct(wsd) + ' of them)' : '') + '. Even when those calls are break-even, taking one-pair hands past the turn bloats pots out of position and exposes you to reverse implied odds whenever an opponent improves.',
          'On the turn and river, ask what worse hand is calling or what better hand is folding. Fold one-pair hands facing large bets on coordinated boards and stop calling river bets with bluff-catchers that beat nothing.');
      } else if (wtsd < 21) {
        add('wtsd_low', 'low', 'Giving up too often before showdown',
          'WTSD ' + fmtPct(wtsd) + ' vs 27–30% baseline',
          c.sawFlop + ' flops seen', confidenceFor(c.sawFlop, [60, 150, 400]),
          'You only show down ' + fmtPct(wtsd) + ' of the pots you see the flop with. Aggressive opponents can pressure you off every marginal hand on the turn and river.',
          'Call down a bit more with bluff-catchers on safe runouts, and check back medium hands on the river instead of turning them into bluffs.');
      }
      if (c.sd >= 30 && m.wsd != null && m.wsd * 100 < 46 && !(wtsd > 33)) {
        add('wsd_low', 'medium', 'Losing more than half of your showdowns',
          'W$SD ' + fmtPct(m.wsd * 100) + ' over ' + c.sd + ' showdowns vs 50–54% baseline',
          c.sd + ' showdowns', confidenceFor(c.sd, [20, 60, 150]),
          'Winning ' + fmtPct(m.wsd * 100) + ' at showdown usually means your calling range is too wide or too weak relative to the hands opponents bet with.',
          'Tighten the bottom of your calling range on the river and value-bet thinner on the river when you are ahead — both push W$SD back above 50%.');
      }
    }

    // --- aggression factor ---
    if (c.agg + c.calls >= 150 && m.af != null && isFinite(m.af) && m.af < 1.6) {
      add('af_low', 'medium', 'Passive postflop play',
        'Aggression Factor ' + fmtNum(m.af, 2) + ' vs 2.2–3.0 baseline',
        (c.agg + c.calls) + ' postflop bets, raises and calls', confidenceFor(c.agg + c.calls, [80, 200, 500]),
        'You make ' + c.agg + ' aggressive actions (bets and raises) for every ' + c.calls + ' calls after the flop (AF ' + fmtNum(m.af, 2) + '). Calling lets opponents realise their equity cheaply and keeps the pot small when you are ahead.',
        'When you are going to continue, prefer betting or raising over calling if the hand has equity and fold equity. Check-call less with medium hands on boards where you can bet for protection.');
    }

    leaks.sort(function (a, b) {
      var s = SEV_RANK[a.severity] - SEV_RANK[b.severity];
      if (s) return s;
      return (CONF_RANK[b.confidence] || 0) - (CONF_RANK[a.confidence] || 0);
    });

    // --- strengths (short positive notes) ---
    if (m.vpip != null && gap != null && gap <= (ring ? 5 : 6) && hands >= 150) strengths.push('Healthy VPIP–PFR gap (' + fmtNum(gap) + ' pts): your preflop ranges are balanced between raising and calling.');
    if (pos.BTN && pos.BTN.vpip != null && pos.BTN.hands >= 100 && pos.BTN.vpip * 100 >= 38) strengths.push('Button VPIP ' + fmtPct(pos.BTN.vpip * 100) + ' — you are attacking from the most profitable seat.');
    if (c.cbetOpp >= 40 && m.cbet != null && m.cbet * 100 >= 50 && m.cbet * 100 <= 68) strengths.push('Flop c-bet ' + fmtPct(m.cbet * 100) + ' sits in a healthy, hard-to-exploit band.');
    if (c.threeBetOpp >= 80 && m.threeBet != null && m.threeBet * 100 >= 5.5 && m.threeBet * 100 <= 11) strengths.push('3-bet frequency ' + fmtPct(m.threeBet * 100) + ' is close to a balanced 6-max baseline.');
    if (c.sd >= 25 && m.wsd != null && m.wsd * 100 >= 50) strengths.push('Winning ' + fmtPct(m.wsd * 100) + ' at showdown — your calling range is holding up.');
    if (c.agg + c.calls >= 100 && m.af != null && m.af >= 2) strengths.push('Aggression factor ' + fmtNum(m.af, 2) + ' — you are applying pressure after the flop.');
    return { leaks: leaks, strengths: strengths };
  }

  /* ------------------------------------------------------------------ */
  /* Aggregate analysis                                                  */
  /* ------------------------------------------------------------------ */
  var POSITIONS = ['EP', 'MP', 'CO', 'BTN', 'SB', 'BB'];
  function emptyBucket() {
    return { hands: 0, netBB: 0, vpip: 0, pfr: 0, threeBetOpp: 0, threeBet: 0, cbetOpp: 0, cbetMade: 0, sawFlop: 0, wtsd: 0, net: 0 };
  }
  function finishBucket(b) {
    return {
      hands: b.hands, net: Math.round(b.net * 100) / 100, netBB: Math.round(b.netBB * 100) / 100,
      bb100: b.hands ? b.netBB / b.hands * 100 : null,
      vpip: b.hands ? b.vpip / b.hands : null, pfr: b.hands ? b.pfr / b.hands : null,
      threeBet: b.threeBetOpp ? b.threeBet / b.threeBetOpp : null,
      cbet: b.cbetOpp ? b.cbetMade / b.cbetOpp : null,
      wtsd: b.sawFlop ? b.wtsd / b.sawFlop : null,
      counts: b
    };
  }

  function bigPotList(rows, hero) {
    var all = [], i;
    for (i = 0; i < rows.length; i++) {
      var h = rows[i].h, f = rows[i].f;
      // only hands the hero actually had a stake in
      if (!(h.invested && h.invested[hero] > 0) && !(h.collected && h.collected[hero] > 0)) continue;
      all.push({ id: h.id, ts: h.ts || 0, date: h.date || '', room: h.room, roomLabel: null, stakes: h.sb + '/' + h.bb, sb: h.sb, bb: h.bb, heroPos: f.pos,
        cards: heroCardsFor(h, hero) || null, pot: h.pot || 0, net: f.net, netBB: Math.round(f.netBB * 100) / 100,
        sd: !!f.wentToShowdown, players: f.players, ev: f.evNet });
    }
    var byId = {}, chosen = [];
    function take(list, n) {
      list = list.slice();
      for (var k = 0; k < list.length && k < n; k++) if (!byId[list[k].id]) { byId[list[k].id] = 1; chosen.push(list[k]); }
    }
    take(all.slice().sort(function (a, b) { return b.pot - a.pot; }), 100);
    take(all.slice().sort(function (a, b) { return b.net - a.net; }), 60);
    take(all.slice().sort(function (a, b) { return a.net - b.net; }), 60);
    return chosen;
  }

  function analyze(hands, opts) {
    opts = opts || {};
    var hero = opts.hero, group = opts.group;
    var heroRequested = opts.hero || null;
    var rows = [], i, h, f;
    // Who actually appears in this group? If the requested hero has no hands
    // here (e.g. the user switches to a PokerNow log where a different screen
    // name is the owner), fall back to the auto-detected hero of the group,
    // then to the most frequently seated player, instead of showing zeros.
    var seated = Object.create(null), autoVotes = Object.create(null), autoBest = null;
    for (i = 0; i < hands.length; i++) {
      h = hands[i];
      if (groupKey(h) !== group) continue;
      if (h.positions) for (var pn in h.positions) if (Object.prototype.hasOwnProperty.call(h.positions, pn)) seated[pn] = (seated[pn] || 0) + 1;
      if (h.autoHero) autoVotes[h.autoHero] = (autoVotes[h.autoHero] || 0) + 1;
    }
    for (var av in autoVotes) if (!autoBest || autoVotes[av] > autoVotes[autoBest]) autoBest = av;
    if (Object.keys(seated).length && (!hero || !seated[hero])) {
      if (autoBest && seated[autoBest]) hero = autoBest;
      else { var bestN = null; for (var sn in seated) if (!bestN || seated[sn] > seated[bestN]) bestN = sn; hero = bestN; }
    }
    if (!hero) hero = 'Hero';
    for (i = 0; i < hands.length; i++) {
      h = hands[i];
      if (groupKey(h) !== group) continue;
      f = factsFor(h, hero);
      if (!f.dealt) continue;
      rows.push({ h: h, f: f, i: i });
    }
    rows.sort(function (a, b) {
      var ta = a.h.ts || 0, tb = b.h.ts || 0;
      if (ta !== tb) return ta - tb;
      return a.i - b.i;
    });
    var n = rows.length;
    var c = {
      vpip: 0, pfr: 0, threeBetOpp: 0, threeBet: 0, f3betOpp: 0, f3betFold: 0, cbetOpp: 0, cbetMade: 0,
      fcbOpp: 0, fcbFold: 0, sawFlop: 0, wtsd: 0, sd: 0, wonSD: 0, agg: 0, calls: 0, aiHands: 0
    };
    var net = 0, netBB = 0, evNetTotal = 0, evBBTotal = 0, playersTotal = 0;
    var posB = {};
    for (i = 0; i < POSITIONS.length; i++) posB[POSITIONS[i]] = emptyBucket();
    var series = { net: [], ev: [], showdown: [], nonsd: [] };
    var cumNet = 0, cumEv = 0, cumSd = 0, cumNsd = 0;
    var firstTs = 0, lastTs = 0;
    for (i = 0; i < n; i++) {
      h = rows[i].h; f = rows[i].f;
      var bb = h.bb > 0 ? h.bb : 1;
      var netBBH = f.net / bb;
      net += f.net; netBB += netBBH;
      var ev = f.evNet != null ? f.evNet : f.net;
      evNetTotal += ev; evBBTotal += ev / bb;
      if (f.evNet != null) c.aiHands++;
      playersTotal += f.players || 0;
      if (!firstTs && h.ts) firstTs = h.ts;
      if (h.ts) lastTs = h.ts;
      if (f.vpip) c.vpip++;
      if (f.pfr) c.pfr++;
      if (f.threeBetOpp) { c.threeBetOpp++; if (f.threeBet) c.threeBet++; }
      if (f.f3betOpp) { c.f3betOpp++; if (f.f3betFold) c.f3betFold++; }
      if (f.cbetOpp) { c.cbetOpp++; if (f.cbetMade) c.cbetMade++; }
      if (f.fcbOpp) { c.fcbOpp++; if (f.fcbFold) c.fcbFold++; }
      if (f.sawFlop) {
        c.sawFlop++;
        if (f.wentToShowdown) { c.wtsd++; c.sd++; if (f.wonAtShowdown) c.wonSD++; }
      }
      c.agg += f.agg; c.calls += f.calls;
      cumNet += netBBH; cumEv += ev / bb;
      if (f.wentToShowdown) cumSd += netBBH; else cumNsd += netBBH;
      series.net.push(cumNet); series.ev.push(cumEv); series.showdown.push(cumSd); series.nonsd.push(cumNsd);
      var b = posB[f.pos];
      if (b) {
        b.hands++; b.netBB += netBBH; b.net += f.net;
        if (f.vpip) b.vpip++; if (f.pfr) b.pfr++;
        if (f.threeBetOpp) b.threeBetOpp++; if (f.threeBet) b.threeBet++;
        if (f.cbetOpp) b.cbetOpp++; if (f.cbetMade) b.cbetMade++;
        if (f.sawFlop) { b.sawFlop++; if (f.wentToShowdown) b.wtsd++; }
      }
    }
    var positions = {};
    for (i = 0; i < POSITIONS.length; i++) positions[POSITIONS[i]] = finishBucket(posB[POSITIONS[i]]);
    var avgPlayers = n ? playersTotal / n : 0;
    var m = {
      version: 1, hero: hero, heroRequested: heroRequested, group: group, groupLabel: groupLabel(group, n),
      hands: n,
      net: Math.round(net * 100) / 100, netBB: Math.round(netBB * 100) / 100,
      bb100: n ? netBB / n * 100 : null,
      evNet: Math.round(evNetTotal * 100) / 100,
      evBB100: n ? evBBTotal / n * 100 : null,
      aiHands: c.aiHands,
      vpip: n ? c.vpip / n : null, pfr: n ? c.pfr / n : null,
      threeBet: c.threeBetOpp ? c.threeBet / c.threeBetOpp : null,
      foldTo3Bet: c.f3betOpp ? c.f3betFold / c.f3betOpp : null,
      cbet: c.cbetOpp ? c.cbetMade / c.cbetOpp : null,
      foldToCbet: c.fcbOpp ? c.fcbFold / c.fcbOpp : null,
      wtsd: c.sawFlop ? c.wtsd / c.sawFlop : null,
      wsd: c.sd ? c.wonSD / c.sd : null,
      af: (c.agg + c.calls) ? (c.calls ? c.agg / c.calls : (c.agg ? Infinity : null)) : null,
      agg: c.agg, calls: c.calls, counts: c,
      positions: positions,
      series: series,
      sampleConfidence: confidenceFor(n, [100, 300, 1000]),
      sizeHint: avgPlayers >= 7.2 ? 'full-ring' : '6-max',
      avgPlayers: Math.round(avgPlayers * 10) / 10,
      range: { from: firstTs || null, to: lastTs || null },
      biggest: bigPotList(rows, hero)
    };
    var diag = findLeaks(m, {});
    m.leaks = diag.leaks; m.strengths = diag.strengths;
    // resolve room labels for biggest pots
    for (i = 0; i < m.biggest.length; i++) {
      var rl = global.PHH && global.PHH.Parsers && global.PHH.Parsers.ROOM_LABEL;
      m.biggest[i].roomLabel = rl ? (rl[m.biggest[i].room] || m.biggest[i].room) : m.biggest[i].room;
    }
    return m;
  }

  /* ------------------------------------------------------------------ */
  /* Database summary (groups, rooms, players, hero votes)               */
  /* ------------------------------------------------------------------ */
  function summarize(hands) {
    var groups = {}, rooms = {}, players = {}, votes = {}, i, h, key, n;
    for (i = 0; i < hands.length; i++) {
      h = hands[i];
      key = groupKey(h);
      if (!groups[key]) groups[key] = { key: key, label: GROUP_TITLES[key] || ('Cash · ' + key), hands: 0, rooms: {}, netByCurrency: true };
      groups[key].hands++;
      groups[key].rooms[h.room] = (groups[key].rooms[h.room] || 0) + 1;
      rooms[h.room] = (rooms[h.room] || 0) + 1;
      var auto = h.autoHero || h.heroName;
      if (auto) votes[auto] = (votes[auto] || 0) + 1;
      var seen = {};
      if (h.players) for (n = 0; n < h.players.length; n++) {
        var nm = h.players[n].n;
        if (seen[nm]) continue; seen[nm] = 1;
        players[nm] = (players[nm] || 0) + 1;
      }
      if (h.invested) for (var nm2 in h.invested) if (Object.prototype.hasOwnProperty.call(h.invested, nm2) && !seen[nm2]) { seen[nm2] = 1; players[nm2] = (players[nm2] || 0) + 1; }
    }
    var groupList = Object.keys(groups).map(function (k) { return groups[k]; });
    var order = { TOURNEY: 99 };
    groupList.sort(function (a, b) { return b.hands - a.hands; });
    var playerList = Object.keys(players).map(function (k) { return { name: k, hands: players[k], votes: votes[k] || 0 }; });
    playerList.sort(function (a, b) { return b.votes - a.votes || b.hands - a.hands || (a.name < b.name ? -1 : 1); });
    var bestHero = playerList.length ? playerList[0].name : null;
    return {
      total: hands.length, groups: groupList, rooms: rooms,
      players: playerList.slice(0, 400), playerCount: playerList.length,
      heroVotes: votes, hero: bestHero
    };
  }

  /* ------------------------------------------------------------------ */
  /* Hand viewer builder                                                 */
  /* ------------------------------------------------------------------ */
  var STREET_NAMES = ['Preflop', 'Flop', 'Turn', 'River'];
  var ACTION_NAMES = { fold: 'folds', check: 'checks', call: 'calls', bet: 'bets', raise: 'raises to', post: 'posts' };

  function buildHandView(hand, hero) {
    var A = hand.actions || [], i;
    var bb = hand.bb > 0 ? hand.bb : 1;
    var invested = hand.invested || {}, collected = hand.collected || {};
    var streets = [{ name: 'Preflop', board: [], actions: [], pot: 0 }, { name: 'Flop', board: [], actions: [], pot: 0 }, { name: 'Turn', board: [], actions: [], pot: 0 }, { name: 'River', board: [], actions: [], pot: 0 }, { name: 'Showdown', board: [], actions: [], pot: 0 }];
    var streetPut = { 0: {}, 1: {}, 2: {}, 3: {} };
    var running = 0, prevStreet = -1;
    for (i = 0; i < A.length; i++) {
      var a = A[i];
      if (a.s !== prevStreet) {
        if (prevStreet >= 0 && streets[prevStreet]) streets[prevStreet].pot = running;
        prevStreet = a.s;
      }
      var st = streets[a.s] || streets[4];
      var amt = a.a || 0;
      running += amt;
      var label;
      if (a.t === 'post') {
        var k = a.k === 'sb' ? 'small blind' : a.k === 'bb' ? 'big blind' : a.k === 'ante' ? 'ante' : a.k === 'dead' ? 'dead blind' : a.k === 'straddle' ? 'straddle' : 'blind';
        label = 'posts ' + k + ' ' + fmtChips(amt);
      } else if (a.t === 'call') label = 'calls ' + fmtChips(amt) + (a.allIn ? ' (all-in)' : '');
      else if (a.t === 'bet') label = 'bets ' + fmtChips(amt) + (a.allIn ? ' (all-in)' : '');
      else if (a.t === 'raise') {
        var to = (streetPut[a.s][a.p] || 0) + amt;
        label = 'raises to ' + fmtChips(to) + (a.allIn ? ' (all-in)' : '');
      } else if (a.t === 'fold') label = 'folds';
      else if (a.t === 'check') label = 'checks';
      else label = a.t;
      streetPut[a.s][a.p] = (streetPut[a.s][a.p] || 0) + amt;
      st.actions.push({ p: a.p, t: a.t, a: amt, label: label, isHero: a.p === hero, allIn: !!a.allIn, potAfter: Math.round(running * 100) / 100 });
    }
    if (prevStreet >= 0 && streets[prevStreet]) streets[prevStreet].pot = running;
    // boards per street
    var board = hand.board || [];
    var maxBoardStreet = board.length >= 5 ? 3 : board.length >= 4 ? 2 : board.length >= 3 ? 1 : 0;
    for (var s2 = Math.max(0, prevStreet) + 1; s2 <= maxBoardStreet; s2++) streets[s2].pot = running;
    streets[0].board = [];
    streets[1].board = board.slice(0, 3);
    streets[2].board = board.slice(3, 4);
    streets[3].board = board.slice(4, 5);
    var shown = hand.shown || {};
    var players = (hand.players || []).map(function (p) {
      return {
        n: p.n, seat: p.seat, pos: (hand.positions || {})[p.n] || '', stack: p.stack,
        invested: Math.round((invested[p.n] || 0) * 100) / 100,
        collected: Math.round((collected[p.n] || 0) * 100) / 100,
        net: Math.round(((collected[p.n] || 0) - (invested[p.n] || 0)) * 100) / 100,
        shown: shown[p.n] || null, isHero: p.n === hero, folded: !!hand.folded[p.n]
      };
    });
    var hc = heroCardsFor(hand, hero);
    var heroNet = Math.round(((collected[hero] || 0) - (invested[hero] || 0)) * 100) / 100;
    return {
      id: hand.id, handId: hand.handId, room: hand.room, isTournament: !!hand.isTournament, currency: hand.currency,
      sb: hand.sb, bb: hand.bb, ante: hand.ante || 0, date: hand.date || '', ts: hand.ts || 0,
      table: hand.table || '', tableSize: hand.tableSize || players.length,
      hero: hero, heroPos: (hand.positions || {})[hero] || '—', heroCards: hc, heroNet: heroNet,
      pot: hand.pot || 0, rake: hand.rake || 0, board: board,
      streets: streets, players: players, showdown: hand.showdown === true, folded: hand.folded || {},
      summary: { pot: hand.pot || 0, rake: hand.rake || 0, net: heroNet, wentToShowdown: false, won: (collected[hero] || 0) > 0 },
      facts: factsFor(hand, hero)
    };
  }
  function fmtChips(x) { return (Math.round(x * 100) / 100).toFixed(2).replace(/\.00$/, ''); }

  global.PHH = global.PHH || {};
  var api = {
    cardToInt: cardToInt, cardsToInts: cardsToInts, intToCard: intToCard,
    evalInts: evalInts, evalCards: evalCards, describeScore: describeScore,
    equity: equity, computeHandEV: computeHandEV, factsFor: factsFor,
    analyze: analyze, summarize: summarize, findLeaks: findLeaks, buildHandView: buildHandView,
    groupKey: groupKey, groupLabel: groupLabel, symbolFor: symbolFor,
    POSITIONS: POSITIONS, GROUP_TITLES: GROUP_TITLES,
    heroCardsFor: heroCardsFor, isDealt: isDealt, hashStr: hashStr
  };
  global.PHH.Engine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
