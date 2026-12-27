/* Golden hands with hand-computed expectations for the analytics engine.
 * Each hand is deliberately tiny so every stat denominator is obvious:
 *   g1  BTN open, blinds fold (no flop)                  -> +1.5 BB, VPIP+PFR, no 3-bet spot
 *   g2  EP open, MP 3-bets, Hero folds                  -> -3 BB, fold to 3-bet = 1/1
 *   g3  CO open, BB calls; flop c-bet, BB folds         -> +3 BB, c-bet 1/1, saw flop, no showdown
 *   g4  BB calls BTN open; flop check-fold vs c-bet     -> -3 BB, 3-bet spot 1 (not taken), fold to c-bet 1/1
 *   g5  BTN open, BB calls; c-bet called; river call, wins at showdown -> +14.5 BB, WTSD 1/1, W$SD 1/1, AF 1/1
 *   g6  BTN 100bb open-shove, BB calls all-in, Hero wins -> +100.5 BB, all-in EV adjusted (AA vs KK)
 * Aggregates over g1..g6 (hand-computed):
 *   hands 6, net +113.5 BB, VPIP 6/6 = 100%, PFR 5/6 = 83.333%,
 *   3-bet 0/1 = 0%, fold to 3-bet 1/1 = 100%, c-bet 2/2 = 100%, fold to c-bet 1/1 = 100%,
 *   saw flop 4 (g3,g4,g5,g6), WTSD 2/4 = 50%, W$SD 2/2 = 100%, AF = 2/1 = 2.0
 */
export function act(s, p, t, a, allIn) { const o = { s, p, t, a: a || 0 }; if (allIn) o.allIn = true; return o; }

export function baseHand(over = {}) {
  const h = {
    id: 'PokerStars:g0', room: 'PokerStars', handId: 'g0', game: 'NLHE', isTournament: false, currency: 'USD',
    sb: 0.5, bb: 1, ante: 0, date: '', ts: 1000, table: 'Golden', maxSeats: 6, buttonSeat: 4,
    players: [
      { n: 'V1', seat: 1, stack: 100 }, { n: 'V2', seat: 2, stack: 100 }, { n: 'V3', seat: 3, stack: 100 },
      { n: 'V4', seat: 4, stack: 100 }, { n: 'V5', seat: 5, stack: 100 }, { n: 'Hero', seat: 6, stack: 100 }
    ],
    dealtIn: ['Hero'], positions: { Hero: 'BTN', V1: 'BB', V2: 'EP', V3: 'MP', V4: 'CO', V5: 'SB' }, tableSize: 6,
    heroCards: ['Ah', 'Kd'], heroName: 'Hero', autoHero: 'Hero', ownerCards: null, ownerName: null,
    board: [], actions: [], invested: {}, collected: {}, shown: {}, folded: {}, showdown: false, pot: 0, rake: 0, flags: {}
  };
  return Object.assign(h, over);
}

export function goldenHands() {
  const h1 = baseHand({
    id: 'PokerStars:g1', handId: 'g1', ts: 1000, positions: { Hero: 'BTN', V1: 'BB', V2: 'EP', V3: 'MP', V4: 'CO', V5: 'SB' },
    actions: [
      act(0, 'V5', 'post', 0.5), act(0, 'V1', 'post', 1), act(0, 'V2', 'fold'), act(0, 'V3', 'fold'), act(0, 'V4', 'fold'),
      act(0, 'Hero', 'raise', 3), act(0, 'V5', 'fold'), act(0, 'V1', 'fold')
    ],
    invested: { V5: 0.5, V1: 1, Hero: 1 }, collected: { Hero: 2.5 },
    folded: { V2: true, V3: true, V4: true, V5: true, V1: true }, pot: 2.5
  });
  const h2 = baseHand({
    id: 'PokerStars:g2', handId: 'g2', ts: 2000, positions: { Hero: 'EP', V1: 'BB', V2: 'MP', V3: 'CO', V4: 'BTN', V5: 'SB' },
    actions: [
      act(0, 'V5', 'post', 0.5), act(0, 'V1', 'post', 1), act(0, 'Hero', 'raise', 3), act(0, 'V2', 'raise', 9),
      act(0, 'V3', 'fold'), act(0, 'V4', 'fold'), act(0, 'V5', 'fold'), act(0, 'V1', 'fold'), act(0, 'Hero', 'fold')
    ],
    invested: { V5: 0.5, V1: 1, V2: 3, Hero: 3 }, collected: { V2: 7.5 },
    folded: { V3: true, V4: true, V5: true, V1: true, Hero: true }, pot: 7.5
  });
  const h3 = baseHand({
    id: 'PokerStars:g3', handId: 'g3', ts: 3000, positions: { Hero: 'CO', V1: 'BB', V2: 'EP', V3: 'MP', V4: 'BTN', V5: 'SB' },
    board: ['7c', '2d', 'Ks'],
    actions: [
      act(0, 'V5', 'post', 0.5), act(0, 'V1', 'post', 1), act(0, 'V2', 'fold'), act(0, 'V3', 'fold'),
      act(0, 'Hero', 'raise', 3), act(0, 'V4', 'fold'), act(0, 'V5', 'fold'), act(0, 'V1', 'call', 2),
      act(1, 'V1', 'check'), act(1, 'Hero', 'bet', 4), act(1, 'V1', 'fold')
    ],
    invested: { V5: 0.5, V1: 3, Hero: 3 }, collected: { Hero: 6 },
    folded: { V2: true, V3: true, V4: true, V5: true, V1: true }, pot: 6
  });
  const h4 = baseHand({
    id: 'PokerStars:g4', handId: 'g4', ts: 4000, positions: { Hero: 'BB', V1: 'SB', V2: 'EP', V3: 'MP', V4: 'BTN', V5: 'CO' },
    board: ['Jh', '6c', '2s'],
    actions: [
      act(0, 'V1', 'post', 0.5), act(0, 'Hero', 'post', 1), act(0, 'V2', 'fold'), act(0, 'V3', 'fold'),
      act(0, 'V4', 'raise', 3), act(0, 'V5', 'fold'), act(0, 'V1', 'fold'), act(0, 'Hero', 'call', 2),
      act(1, 'Hero', 'check'), act(1, 'V4', 'bet', 5), act(1, 'Hero', 'fold')
    ],
    invested: { V1: 0.5, Hero: 3, V4: 3 }, collected: { V4: 6.5 },
    folded: { V2: true, V3: true, V5: true, V1: true, Hero: true }, pot: 6.5
  });
  const h5 = baseHand({
    id: 'PokerStars:g5', handId: 'g5', ts: 5000, positions: { Hero: 'BTN', V1: 'BB', V2: 'EP', V3: 'MP', V4: 'CO', V5: 'SB' },
    board: ['Kc', '7s', '2d', '9h', '3c'], showdown: true,
    shown: { V1: ['Kh', 'Qd'], Hero: ['Ah', 'Kd'] },
    actions: [
      act(0, 'V5', 'post', 0.5), act(0, 'V1', 'post', 1), act(0, 'V2', 'fold'), act(0, 'V3', 'fold'), act(0, 'V4', 'fold'),
      act(0, 'Hero', 'raise', 3), act(0, 'V5', 'fold'), act(0, 'V1', 'call', 2),
      act(1, 'V1', 'check'), act(1, 'Hero', 'bet', 4), act(1, 'V1', 'call', 4),
      act(2, 'V1', 'check'), act(2, 'Hero', 'check'),
      act(3, 'V1', 'bet', 7), act(3, 'Hero', 'call', 7)
    ],
    invested: { V5: 0.5, V1: 14, Hero: 14 }, collected: { Hero: 28.5 },
    folded: { V2: true, V3: true, V4: true, V5: true }, pot: 28.5
  });
  const h6 = baseHand({
    id: 'PokerStars:g6', handId: 'g6', ts: 6000, positions: { Hero: 'BTN', V1: 'BB', V2: 'EP', V3: 'MP', V4: 'CO', V5: 'SB' },
    board: ['7c', '2d', '9s', '4h', 'Jc'], showdown: true, heroCards: ['Ah', 'Ad'],
    shown: { V1: ['Kh', 'Kd'], Hero: ['Ah', 'Ad'] },
    actions: [
      act(0, 'V5', 'post', 0.5), act(0, 'V1', 'post', 1), act(0, 'V2', 'fold'), act(0, 'V3', 'fold'), act(0, 'V4', 'fold'),
      act(0, 'Hero', 'raise', 100, true), act(0, 'V5', 'fold'), act(0, 'V1', 'call', 99, true)
    ],
    invested: { V5: 0.5, V1: 100, Hero: 100 }, collected: { Hero: 200.5 },
    folded: { V2: true, V3: true, V4: true, V5: true }, pot: 200.5
  });
  return [h1, h2, h3, h4, h5, h6];
}

/* Minimal metrics object for leak-rule unit tests. */
export function metrics(over = {}) {
  const counts = Object.assign({
    vpip: 250, pfr: 200, threeBetOpp: 100, threeBet: 8, f3betOpp: 60, f3betFold: 32,
    cbetOpp: 120, cbetMade: 68, fcbOpp: 100, fcbFold: 48, sawFlop: 400, wtsd: 116, sd: 116, wonSD: 60,
    agg: 240, calls: 100, aiHands: 0
  }, over.counts || {});
  const m = Object.assign({
    hands: 1000, hero: 'Hero', group: 'USD', sizeHint: '6-max', avgPlayers: 6,
    net: 0, netBB: 0, bb100: 0, evNet: 0, evBB100: 0, aiHands: 0,
    vpip: 0.25, pfr: 0.20, threeBet: 0.08, foldTo3Bet: 0.53, cbet: 0.57, foldToCbet: 0.48,
    wtsd: 0.29, wsd: 0.52, af: 2.4, agg: 240, calls: 100,
    counts: counts,
    positions: {}, leaks: [], strengths: [], series: { net: [], ev: [], showdown: [], nonsd: [] },
    biggest: [], sampleConfidence: 'high'
  }, over);
  m.counts = counts;
  m.af = over.af !== undefined ? over.af : (counts.calls ? counts.agg / counts.calls : null);
  m.vpip = over.vpip !== undefined ? over.vpip : counts.vpip / m.hands;
  m.pfr = over.pfr !== undefined ? over.pfr : counts.pfr / m.hands;
  m.threeBet = over.threeBet !== undefined ? over.threeBet : (counts.threeBetOpp ? counts.threeBet / counts.threeBetOpp : null);
  m.foldTo3Bet = over.foldTo3Bet !== undefined ? over.foldTo3Bet : (counts.f3betOpp ? counts.f3betFold / counts.f3betOpp : null);
  m.cbet = over.cbet !== undefined ? over.cbet : (counts.cbetOpp ? counts.cbetMade / counts.cbetOpp : null);
  m.foldToCbet = over.foldToCbet !== undefined ? over.foldToCbet : (counts.fcbOpp ? counts.fcbFold / counts.fcbOpp : null);
  m.wtsd = over.wtsd !== undefined ? over.wtsd : (counts.sawFlop ? counts.wtsd / counts.sawFlop : null);
  m.wsd = over.wsd !== undefined ? over.wsd : (counts.sd ? counts.wonSD / counts.sd : null);
  return m;
}
