/* PHH App — UI controller for the Poker LeakLab hand history analyzer.
 * Talks to the Web Worker (or an on-page fallback when Workers are blocked),
 * renders KPIs, the pure-SVG results graph, leak cards, tables and the hand
 * viewer, and handles CSV / JSON exports, printing and IndexedDB persistence. */
(function () {
  'use strict';

  var P = window.PHH.Parsers, E = window.PHH.Engine;
  var $ = function (id) { return document.getElementById(id); };
  var ROOM_LABEL = P.ROOM_LABEL;
  var POS_LABELS = { EP: 'EP / UTG', MP: 'MP', CO: 'CO', BTN: 'BTN', SB: 'SB', BB: 'BB' };

  var state = {
    summary: null, hero: null, group: null, analysis: null, snap: null,
    sort: 'pot', busy: false, idbWanted: false, idbSavedAt: null, idbSavedHands: 0, idbHasSavedCopy: false, idbSaveError: null,
    theme: 'dark', lastFocus: null, chartData: null, wipeArmed: false, wipeTimer: null,
    viewHandId: null, restored: false, lastIngestNone: false
  };

  var dom = {};
  function cacheDom() {
    ['phhRoot', 'sampleBtn', 'browseBtn', 'browseBtn2', 'fileInput', 'dropzone', 'progressWrap', 'progressBar', 'progressText',
      'ingestStats', 'dbBar', 'heroSelect', 'groupSelect', 'dbMeta', 'idbToggle', 'wipeBtn', 'exportCsvSummary', 'exportCsvPositional',
      'exportJson', 'printBtn', 'results', 'confidenceBanner', 'groupTitle', 'groupSub', 'kpiGrid', 'chartWrap', 'chartSvg', 'chartTip',
      'chartFoot', 'leakCount', 'leaksList', 'strengthsList', 'posBody', 'biggestSort', 'biggestBody', 'bigSub', 'emptyNote',
      'handModal', 'handTitle', 'handMeta', 'handBody', 'handClose', 'toast', 'srStatus', 'privacyBadge', 'netCalls', 'netBytes',
      'netCallsFoot', 'themeBtn', 'printMeta', 'chartTitle', 'results']
      .forEach(function (id) { dom[id] = $(id); });
  }

  /* ---------------- utilities ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var nf0 = new Intl.NumberFormat('en-US');
  function fmtInt(n) { return nf0.format(Math.round(n || 0)); }
  function fmtSigned(x, d) {
    if (x == null || !isFinite(x)) return '—';
    d = d == null ? 1 : d;
    var s = x > 0 ? '+' : (x < 0 ? '-' : '');
    return s + Math.abs(x).toFixed(d);
  }
  function fmtPct(x) { return (x == null || !isFinite(x)) ? '—' : (x * 100).toFixed(1) + '%'; }
  function shortNum(x) {
    var r = Math.round(x * 100) / 100;
    return Math.abs(r - Math.round(r)) < 1e-9 ? String(Math.round(r)) : String(r);
  }
  function groupIsChips(key) { return key === 'TOURNEY' || key === 'PLAY' || key === 'PLAYCHIPS'; }
  function fmtMoney(x, key) {
    if (x == null || !isFinite(x)) return '—';
    var sign = x > 0 ? '+' : (x < 0 ? '-' : '');
    if (groupIsChips(key)) {
      var unit = key === 'PLAYCHIPS' ? ' chips' : (key === 'PLAY' ? ' play' : ' chips');
      return sign + fmtInt(Math.abs(x)) + unit;
    }
    var sym = E.symbolFor(key);
    return sign + sym + Math.abs(x).toFixed(2);
  }
  function stakesLabel(view) {
    if (view.isTournament || view.currency === 'TOURNEY' || view.currency === 'PLAYCHIPS' || view.currency === 'PLAY') return shortNum(view.sb) + '/' + shortNum(view.bb) + (view.currency === 'PLAYCHIPS' ? ' chips' : '');
    var sym = E.symbolFor(view.currency);
    return sym + shortNum(view.sb) + '/' + sym + shortNum(view.bb);
  }
  function signCls(x) { return x == null ? '' : (x > 0 ? 'phh-pos' : (x < 0 ? 'phh-neg' : '')); }
  function shortDate(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    try { return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); }
    catch (e) { return (d.getUTCMonth() + 1) + '/' + d.getUTCDate(); }
  }
  function longDate(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    try { return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }); }
    catch (e) { return ''; }
  }
  function toast(msg, ms) {
    if (!dom.toast) return;
    dom.toast.textContent = msg;
    dom.toast.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { dom.toast.hidden = true; }, ms || 4200);
  }
  function announce(msg) { if (dom.srStatus) dom.srStatus.textContent = msg; }
  function scrollToEl(el) { try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { el.scrollIntoView(); } }
  function setBusy(flag, text) {
    state.busy = flag;
    dom.progressWrap.hidden = !flag;
    if (text) dom.progressText.textContent = text;
    [dom.sampleBtn, dom.browseBtn, dom.browseBtn2, dom.wipeBtn, dom.idbToggle].forEach(function (b) { if (b) b.disabled = flag; });
  }

  /* ---------------- backend (worker + on-page fallback) ---------------- */
  var backend = (function () {
    var worker = null, local = false, seq = 0, pending = new Map();

    function goLocal() {
      local = true;
      if (worker) { try { worker.terminate(); } catch (e) {} }
      worker = null;
    }
    try {
      if (typeof Worker === 'undefined' || location.protocol === 'file:') goLocal();
      else {
        worker = new Worker('worker.js');
        worker.onmessage = function (ev) {
          var m = ev.data;
          if (m && m.id != null && pending.has(m.id)) {
            var p = pending.get(m.id); pending.delete(m.id);
            if (m.type === 'error') p.reject(new Error(m.error || 'Worker error')); else p.resolve(m);
          }
        };
        worker.onerror = function () {
          goLocal();
          pending.forEach(function (p) { p.reject(Object.assign(new Error('worker-failed'), { workerFail: true })); });
          pending.clear();
          toast('Web Worker was blocked — continuing on the page thread instead.');
        };
      }
    } catch (e) { goLocal(); }

    function request(type, payload, transfer) {
      var msg = Object.assign({ id: ++seq, type: type }, payload || {});
      if (local) return window.PHH.WorkerCore.handle(msg);
      return new Promise(function (resolve, reject) {
        pending.set(msg.id, { resolve: resolve, reject: reject });
        try { worker.postMessage(msg, transfer || []); }
        catch (e) { pending.delete(msg.id); reject(e); }
      }).catch(function (err) {
        if (err && err.workerFail) { msg.id = ++seq; return window.PHH.WorkerCore.handle(msg); }
        throw err;
      });
    }
    return { request: request, isLocal: function () { return local; } };
  })();

  /* ---------------- theme ---------------- */
  function applyTheme(theme) {
    state.theme = theme === 'light' ? 'light' : 'dark';
    dom.phhRoot.setAttribute('data-theme', state.theme);
    var light = state.theme === 'light';
    dom.themeBtn.setAttribute('aria-pressed', light ? 'true' : 'false');
    dom.themeBtn.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', light ? '#f3f6fb' : '#0a0f14');
    try { localStorage.setItem('phh.theme', state.theme); } catch (e) {}
  }

  /* ---------------- network badge ---------------- */
  function updateNetBadge() {
    var s = window.__phhNet || { calls: 0, bytes: 0 };
    if (dom.netCalls) dom.netCalls.textContent = String(s.calls);
    if (dom.netBytes) dom.netBytes.textContent = String(s.bytes);
    if (dom.netCallsFoot) dom.netCallsFoot.textContent = String(s.calls);
    if (dom.privacyBadge) dom.privacyBadge.classList.toggle('is-breach', s.calls > 0);
  }

  /* ---------------- summary helpers ---------------- */
  function playerExists(sum, name) { return !!(sum && sum.players && sum.players.some(function (p) { return p.name === name; })); }
  function groupExists(sum, key) { return !!(sum && sum.groups && sum.groups.some(function (g) { return g.key === key; })); }
  function defaultGroupKey(sum) {
    if (!sum || !sum.groups.length) return null;
    var rank = function (k) { return (k === 'PLAY' || k === 'PLAYCHIPS' || k === 'TOURNEY') ? 1 : 0; };
    var sorted = sum.groups.slice().sort(function (a, b) {
      if (rank(a.key) !== rank(b.key)) return rank(a.key) - rank(b.key);
      return b.hands - a.hands;
    });
    return sorted[0].key;
  }
  function sortedGroups(sum) {
    var rank = function (k) { return (k === 'PLAY' || k === 'PLAYCHIPS' || k === 'TOURNEY') ? 1 : 0; };
    return sum.groups.slice().sort(function (a, b) {
      if (rank(a.key) !== rank(b.key)) return rank(a.key) - rank(b.key);
      return b.hands - a.hands;
    });
  }

  function populateSelects() {
    var sum = state.summary, i;
    var heroHtml = '';
    var players = (sum.players || []).slice();
    if (state.hero && !players.some(function (p) { return p.name === state.hero; })) players.unshift({ name: state.hero, hands: 0, votes: 0 });
    for (i = 0; i < players.length; i++) {
      var p = players[i];
      var tag = p.votes > 0 ? ' · auto-detected' : '';
      heroHtml += '<option value="' + esc(p.name) + '"' + (p.name === state.hero ? ' selected' : '') + '>' + esc(p.name) + ' · ' + fmtInt(p.hands) + ' hands' + tag + '</option>';
    }
    dom.heroSelect.innerHTML = heroHtml;
    dom.heroSelect.value = state.hero || '';
    var groups = sortedGroups(sum);
    dom.groupSelect.innerHTML = groups.map(function (g) {
      return '<option value="' + esc(g.key) + '"' + (g.key === state.group ? ' selected' : '') + '>' + esc(E.groupLabel(g.key, g.hands)) + '</option>';
    }).join('');
    dom.groupSelect.value = state.group || '';
  }

  function renderIngest(snap, opts) {
    opts = opts || {};
    var html = '<div class="phh-ingest-main">';
    html += '<strong>' + fmtInt(snap.totalHands) + ' hands in database</strong>';
    html += '<span>parsed ' + fmtInt(snap.parsed || 0) + '</span>';
    html += '<span' + ((snap.duplicates > 0) ? ' class="phh-warn"' : '') + '>' + fmtInt(snap.duplicates || 0) + ' duplicates removed</span>';
    html += '<span' + ((snap.skippedHands > 0) ? ' class="phh-warn"' : '') + '>' + fmtInt(snap.skippedHands || 0) + ' skipped hands</span>';
    html += '<span' + ((snap.skippedLines > 0) ? ' class="phh-warn"' : '') + '>' + fmtInt(snap.skippedLines || 0) + ' skipped lines</span>';
    if (opts.sample) html += '<span class="phh-good">built-in sample · 2,000 PokerStars + 1,700 GGPoker (USD) + 1,300 CoinPoker (USDT)</span>';
    if (opts.restored) html += '<span class="phh-good">restored from IndexedDB</span>';
    html += '</div>';
    var detail = (snap.filesDetail || []).slice(-8);
    if (detail.length) {
      html += '<div class="phh-ingest-files">';
      for (var i = 0; i < detail.length; i++) {
        var f = detail[i];
        html += '<div><code>' + esc(f.name) + '</code>' + fmtInt(f.hands) + ' hands read · ' + fmtInt(f.added) + ' new · ' + fmtInt(f.duplicates) + ' duplicate' + (f.duplicates === 1 ? '' : 's') + ' · ' + fmtInt(f.skipped) + ' skipped · ' + fmtInt(f.lines) + ' odd lines</div>';
      }
      html += '</div>';
    }
    var reasons = snap.skippedReasons || {};
    var rkeys = Object.keys(reasons);
    if (rkeys.length) {
      html += '<div class="phh-ingest-files">';
      for (var k = 0; k < rkeys.length; k++) html += '<div>Skipped: ' + fmtInt(reasons[rkeys[k]]) + ' × ' + esc(rkeys[k]) + '</div>';
      html += '</div>';
    }
    var asamp = snap.archiveSamples || [];
    if (asamp.length && (snap.archiveSkipped || 0) > 0) {
      html += '<div class="phh-ingest-files">';
      for (var a = 0; a < Math.min(4, asamp.length); a++) html += '<div>Archive item skipped: ' + esc(asamp[a].name) + ' — ' + esc(asamp[a].reason) + '</div>';
      html += '</div>';
    }
    dom.ingestStats.innerHTML = html;
    dom.ingestStats.hidden = false;
  }

  function updateDbMeta(extra) {
    if (!state.summary) return;
    var sum = state.summary;
    var rooms = Object.keys(sum.rooms).map(function (r) { return (ROOM_LABEL[r] || r) + ' ' + fmtInt(sum.rooms[r]); }).join(' · ');
    var saveTxt;
    if (state.idbWanted && state.idbSavedAt) saveTxt = '<b>Saved locally</b> · ' + fmtInt(state.idbSavedHands || sum.total) + ' hands · ' + new Date(state.idbSavedAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    else if (state.idbWanted && state.idbSaveError) saveTxt = '<b>Local save failed</b> — ' + esc(state.idbSaveError) + '. Data stays in this tab only.';
    else if (state.idbWanted) saveTxt = 'Saving locally…';
    else if (state.idbHasSavedCopy) saveTxt = 'Local saving is off — a saved copy stays in this browser until Wipe';
    else saveTxt = 'Not saved across reloads — turn on “Save database locally”';
    dom.dbMeta.innerHTML = '<b>' + fmtInt(sum.total) + '</b> hands · ' + esc(rooms) + '<br>' + saveTxt;
  }

  /* ---------------- snapshot handling ---------------- */
  function applySnapshot(snap, opts) {
    opts = opts || {};
    state.snap = snap;
    state.summary = snap.summary;
    var sum = state.summary;
    if (!sum || !sum.total) { showEmpty(); return; }
    if (!state.hero || !playerExists(sum, state.hero)) state.hero = sum.hero;
    if (!state.group || !groupExists(sum, state.group)) state.group = defaultGroupKey(sum);
    populateSelects();
    dom.dbBar.hidden = false;
    dom.ingestStats.hidden = false;
    dom.emptyNote.style.display = 'none';
    if (!opts.keepIngest) renderIngest(snap, opts);
    updateDbMeta();
  }

  function showEmpty() {
    dom.dbBar.hidden = true;
    dom.results.hidden = true;
    dom.emptyNote.style.display = '';
    dom.ingestStats.hidden = true;
  }

  /* ---------------- analysis flow ---------------- */
  var saveTimer = null;
  function scheduleSave() {
    if (!state.idbWanted) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { doSave(); }, 500);
  }
  function doSave() {
    if (!state.idbWanted || !state.summary || !state.summary.total) return;
    return backend.request('idbSave', { hero: state.hero, group: state.group }).then(function (res) {
      if (res && res.ok) {
        state.idbSavedAt = res.savedAt; state.idbSavedHands = res.hands; state.idbHasSavedCopy = true; state.idbSaveError = null;
        updateDbMeta();
      } else {
        state.idbSaveError = (res && res.error) || 'unknown error';
        updateDbMeta();
        toast('Could not save the local database: ' + state.idbSaveError);
      }
    }).catch(function (e) {
      state.idbSaveError = (e && e.message) || 'unknown error';
      updateDbMeta();
      toast('Could not save the local database: ' + state.idbSaveError);
    });
  }

  function runAnalyze(opts) {
    opts = opts || {};
    if (!state.summary || !state.summary.total) return Promise.resolve();
    if (!opts.silent) setBusy(true, 'Computing stats, all-in equity and leaks in your browser…');
    return backend.request('analyze', { hero: state.hero, group: state.group }).then(function (res) {
      if (res && res.type === 'analysis' && res.analysis) {
        state.analysis = res.analysis;
        // The engine falls back to a player that exists in this group when the
        // requested hero has no hands here (e.g. PokerNow's owner in a play-chip
        // group). Follow that switch so the dropdown and hand viewer agree.
        if (res.analysis.hero && res.analysis.hero !== state.hero) {
          state.hero = res.analysis.hero;
          populateSelects();
        }
        renderResults();
        if (!opts.noSave) scheduleSave();
      }
    }).catch(function (e) {
      toast('Analysis failed: ' + (e && e.message || e));
    }).then(function () { if (!opts.silent) setBusy(false); });
  }

  function handleSample() {
    if (state.busy) return;
    setBusy(true, 'Generating 5,000 hands, parsing them, computing equity and leaks — all in this tab…');
    backend.request('sample', {}).then(function (res) {
      if (!res || res.type === 'error') throw new Error((res && res.error) || 'Sample generation failed');
      state.hero = res.hero; state.group = res.group; state.summary = res.summary; state.snap = res;
      applySnapshot(res, { sample: true });
      state.analysis = res.analysis;
      renderResults();
      setBusy(false);
      announce('Sample database loaded: ' + fmtInt(res.totalHands) + ' hands.');
      scheduleSave();
      scrollToEl(dom.results);
    }).catch(function (e) {
      setBusy(false);
      toast('Sample failed: ' + (e && e.message || e));
    });
  }

  function readFileBytes(file) {
    if (file.arrayBuffer) return file.arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(new Uint8Array(fr.result)); };
      fr.onerror = function () { reject(fr.error || new Error('Could not read ' + file.name)); };
      fr.readAsArrayBuffer(file);
    });
  }

  function handleFiles(fileList) {
    if (state.busy) return;
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    setBusy(true, 'Reading ' + files.length + ' file' + (files.length === 1 ? '' : 's') + ' on this device…');
    Promise.all(files.map(readFileBytes)).then(function (buffers) {
      var payload = files.map(function (f, i) { return { name: f.name, bytes: buffers[i] }; });
      var transfer = buffers.map(function (b) { return b.buffer; });
      dom.progressText.textContent = 'Unpacking archives, parsing and deduplicating in your browser…';
      return backend.request('ingest', { files: payload }, transfer);
    }).then(function (res) {
      if (!res || res.type === 'error') throw new Error((res && res.error) || 'Import failed');
      if (!res.totalHands) {
        renderIngest(res, {});
        dom.ingestStats.hidden = false;
        toast('No supported hands found in those files. See the skipped reasons above.');
        setBusy(false);
        return;
      }
      applySnapshot(res, {});
      setBusy(false);
      return runAnalyze({ silent: false }).then(function () {
        announce(res.added + ' hands imported.');
        scrollToEl(dom.results);
      });
    }).catch(function (e) {
      setBusy(false);
      toast('Import failed: ' + (e && e.message || e));
    });
  }

  /* ---------------- rendering: KPIs ---------------- */
  function kpi(label, value, sub, cls, key, primary) {
    return '<div class="phh-kpi' + (primary ? ' is-primary' : '') + '" data-kpi="' + esc(key) + '">' +
      '<span class="phh-kpi-label">' + esc(label) + '</span>' +
      '<span class="phh-kpi-value ' + (cls || '') + '">' + esc(value) + '</span>' +
      '<span class="phh-kpi-sub">' + esc(sub) + '</span></div>';
  }
  function renderKpis(m) {
    var c = m.counts;
    var afTxt = m.af == null ? '—' : (isFinite(m.af) ? m.af.toFixed(2) : '∞');
    var html = '';
    html += kpi('Hands Played', fmtInt(m.hands), (m.avgPlayers ? m.avgPlayers + ' players avg · ' : '') + (m.sizeHint === 'full-ring' ? 'full-ring' : '6-max') + ' baseline', '', 'hands', true);
    html += kpi('Net Won', fmtMoney(m.net, m.group), fmtSigned(m.netBB, 1) + ' BB', signCls(m.net), 'net');
    html += kpi('Winrate · BB/100', m.bb100 == null ? '—' : fmtSigned(m.bb100, 1), 'BB per 100 hands · actual', signCls(m.bb100), 'bb100');
    html += kpi('All-in EV · BB/100', m.evBB100 == null ? '—' : fmtSigned(m.evBB100, 1), m.aiHands ? 'BB/100 · ' + fmtInt(m.aiHands) + ' runout' + (m.aiHands === 1 ? '' : 's') + ' repriced' : 'no repriced runouts', signCls(m.evBB100), 'evBB100');
    html += kpi('VPIP', fmtPct(m.vpip), 'voluntarily put chips in preflop', '', 'vpip');
    html += kpi('PFR', fmtPct(m.pfr), 'raised preflop', '', 'pfr');
    html += kpi('3-Bet', fmtPct(m.threeBet), fmtInt(c.threeBetOpp) + ' spots faced', '', '3bet');
    html += kpi('Fold to 3-Bet', fmtPct(m.foldTo3Bet), fmtInt(c.f3betOpp) + ' spots faced', '', 'f3b');
    html += kpi('Flop C-Bet', fmtPct(m.cbet), fmtInt(c.cbetOpp) + ' flops as preflop raiser', '', 'cbet');
    html += kpi('Fold to C-Bet', fmtPct(m.foldToCbet), fmtInt(c.fcbOpp) + ' flops faced', '', 'fcb');
    html += kpi('WTSD', fmtPct(m.wtsd), fmtInt(c.sd) + ' showdowns / ' + fmtInt(c.sawFlop) + ' flops seen', '', 'wtsd');
    html += kpi('W$SD', fmtPct(m.wsd), 'won money at showdown', '', 'wsd');
    html += kpi('Aggression Factor', afTxt, fmtInt(m.agg) + ' bets+raises ÷ ' + fmtInt(c.calls) + ' calls (postflop)', '', 'af');
    dom.kpiGrid.innerHTML = html;
  }

  /* ---------------- rendering: SVG chart ---------------- */
  function niceStep(raw) {
    if (!(raw > 0)) return 1;
    var pow = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var n = raw / pow;
    var step;
    if (n <= 1) step = 1; else if (n <= 2) step = 2; else if (n <= 2.5) step = 2.5; else if (n <= 5) step = 5; else step = 10;
    return step * pow;
  }
  function tickLabel(v, step) {
    var d = step >= 1 ? 0 : (step >= 0.1 ? 1 : 2);
    return (v > 0 ? '+' : '') + (Math.abs(v) < 1e-9 ? '0' : Number(v).toFixed(d));
  }
  function linePath(xs, ys, vals) {
    var out = [];
    for (var i = 0; i < vals.length; i++) out.push((i ? 'L' : 'M') + xs[i].toFixed(1) + ' ' + ys(vals[i]).toFixed(1));
    return out.join(' ');
  }

  function renderChart(m) {
    var series = m.series, n = series.net.length;
    var svg = dom.chartSvg;
    if (!n) {
      svg.innerHTML = '<text x="430" y="160" text-anchor="middle" fill="var(--phh-muted)" font-size="14">No hands in this group yet</text>';
      dom.chartFoot.innerHTML = '';
      state.chartData = null;
      return;
    }
    var W = 860, H = 320, L = 48, R = 16, T = 14, B = 30;
    var plotW = W - L - R, plotH = H - T - B;
    var step = Math.max(1, Math.ceil(n / 420));
    var idxs = [];
    for (var i = 0; i < n; i += step) idxs.push(i);
    if (idxs[idxs.length - 1] !== n - 1) idxs.push(n - 1);
    var net = [], ev = [], sd = [], nsd = [];
    for (i = 0; i < idxs.length; i++) { net.push(series.net[idxs[i]]); ev.push(series.ev[idxs[i]]); sd.push(series.showdown[idxs[i]]); nsd.push(series.nonsd[idxs[i]]); }
    var mn = 0, mx = 0;
    for (i = 0; i < idxs.length; i++) {
      mn = Math.min(mn, net[i], ev[i], sd[i], nsd[i]);
      mx = Math.max(mx, net[i], ev[i], sd[i], nsd[i]);
    }
    if (mx - mn < 1) { mx += 1; mn -= 1; }
    var st = niceStep((mx - mn) / 4.2);
    var yMin = Math.floor(mn / st) * st, yMax = Math.ceil(mx / st) * st;
    if (yMax - yMin < st * 2) yMax = yMin + st * 2;
    function xOf(handIdx) { return L + (n <= 1 ? plotW / 2 : (handIdx / (n - 1)) * plotW); }
    function yOf(v) { return T + ((yMax - v) / (yMax - yMin)) * plotH; }
    var xs = idxs.map(xOf);
    var ys = {};
    var parts = [];
    parts.push('<defs><linearGradient id="phhAreaGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--phh-accent)" stop-opacity="0.22"/><stop offset="1" stop-color="var(--phh-accent)" stop-opacity="0"/></linearGradient></defs>');
    // grid + y labels
    var ticks = [];
    for (var v = yMin; v <= yMax + st * 0.001; v += st) ticks.push(Math.round(v / st) * st);
    for (i = 0; i < ticks.length; i++) {
      var ty = yOf(ticks[i]);
      parts.push('<line x1="' + L + '" y1="' + ty.toFixed(1) + '" x2="' + (W - R) + '" y2="' + ty.toFixed(1) + '" stroke="' + (Math.abs(ticks[i]) < 1e-9 ? 'var(--phh-border-2)' : 'var(--phh-border)') + '" stroke-width="' + (Math.abs(ticks[i]) < 1e-9 ? '1.3' : '1') + '" ' + (Math.abs(ticks[i]) < 1e-9 ? '' : 'stroke-dasharray="2 4"') + '/>');
      parts.push('<text x="' + (L - 8) + '" y="' + (ty + 4).toFixed(1) + '" text-anchor="end" font-size="11" fill="var(--phh-faint)">' + tickLabel(ticks[i], st) + '</text>');
    }
    // x labels
    var xTicks = n <= 1 ? [0] : [0, Math.floor((n - 1) / 2), n - 1];
    for (i = 0; i < xTicks.length; i++) {
      var xv = xOf(xTicks[i]);
      parts.push('<text x="' + xv.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="' + (i === 0 ? 'start' : (i === xTicks.length - 1 ? 'end' : 'middle')) + '" font-size="11" fill="var(--phh-faint)">' + fmtInt(xTicks[i] + 1) + '</text>');
    }
    // y unit label (bottom-left, clear of the top tick)
    parts.push('<text x="10" y="' + (H - 8) + '" font-size="10" fill="var(--phh-faint)">BB</text>');
    // net area
    var netD = linePath(xs, yOf, net);
    parts.push('<path d="' + netD + ' L' + xs[xs.length - 1].toFixed(1) + ' ' + yOf(Math.max(yMin, Math.min(yMax, 0))).toFixed(1) + ' L' + xs[0].toFixed(1) + ' ' + yOf(Math.max(yMin, Math.min(yMax, 0))).toFixed(1) + ' Z" fill="url(#phhAreaGrad)"/>');
    // series lines (non-sd red, sd blue, ev amber dashed, net accent)
    parts.push('<path d="' + linePath(xs, yOf, nsd) + '" fill="none" stroke="var(--phh-red)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" opacity="0.85" vector-effect="non-scaling-stroke"/>');
    parts.push('<path d="' + linePath(xs, yOf, sd) + '" fill="none" stroke="var(--phh-blue)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" opacity="0.9" vector-effect="non-scaling-stroke"/>');
    parts.push('<path d="' + linePath(xs, yOf, ev) + '" fill="none" stroke="var(--phh-amber)" stroke-width="1.8" stroke-dasharray="6 4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>');
    parts.push('<path d="' + netD + '" fill="none" stroke="var(--phh-accent)" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>');
    // end dots for net + ev
    parts.push('<circle cx="' + xs[xs.length - 1].toFixed(1) + '" cy="' + yOf(net[net.length - 1]).toFixed(1) + '" r="3.4" fill="var(--phh-accent)"/>');
    parts.push('<circle cx="' + xs[xs.length - 1].toFixed(1) + '" cy="' + yOf(ev[ev.length - 1]).toFixed(1) + '" r="2.8" fill="var(--phh-amber)"/>');
    svg.innerHTML = parts.join('');

    state.chartData = { n: n, step: step, idxs: idxs, net: net, ev: ev, sd: sd, nsd: nsd, W: W, L: L, plotW: plotW, xs: xs };
    dom.chartFoot.innerHTML = '<span>Last hand: <b class="' + signCls(net[net.length - 1]) + '">' + fmtSigned(net[net.length - 1], 1) + ' BB</b> net · <b class="' + signCls(ev[ev.length - 1]) + '">' + fmtSigned(ev[ev.length - 1], 1) + ' BB</b> all-in EV</span>' +
      '<span>Showdown (blue): <b class="' + signCls(sd[sd.length - 1]) + '">' + fmtSigned(sd[sd.length - 1], 1) + ' BB</b> · Non-showdown (red): <b class="' + signCls(nsd[nsd.length - 1]) + '">' + fmtSigned(nsd[nsd.length - 1], 1) + ' BB</b></span>' +
      '<span>' + fmtInt(n) + ' hands · ' + (m.range && m.range.from ? esc(longDate(m.range.from)) + ' – ' + esc(longDate(m.range.to)) : 'dates unavailable') + '</span>';
  }

  function onChartMove(ev) {
    var d = state.chartData, tip = dom.chartTip;
    if (!d) return;
    var rect = dom.chartSvg.getBoundingClientRect();
    if (!rect.width) return;
    var px = (ev.clientX - rect.left) / rect.width * d.W;
    var rel = Math.min(1, Math.max(0, (px - d.L) / d.plotW));
    var pos = rel * (d.n - 1);
    var si = Math.round(pos / d.step);
    if (si < 0) si = 0; if (si > d.idxs.length - 1) si = d.idxs.length - 1;
    var handNo = d.idxs[si] + 1;
    tip.innerHTML = '<b>Hand #' + fmtInt(handNo) + '</b><br>Net: ' + fmtSigned(d.net[si], 1) + ' BB · All-in EV: ' + fmtSigned(d.ev[si], 1) + ' BB<br>Showdown: ' + fmtSigned(d.sd[si], 1) + ' BB · Non-showdown: ' + fmtSigned(d.nsd[si], 1) + ' BB';
    tip.hidden = false;
    var wrapRect = dom.chartWrap.getBoundingClientRect();
    var left = d.xs[si] / d.W * rect.width + (rect.left - wrapRect.left) + 14;
    if (left + tip.offsetWidth > wrapRect.width - 6) left = left - tip.offsetWidth - 28;
    if (left < 6) left = 6;
    tip.style.left = left + 'px';
    tip.style.top = '10px';
  }
  function hideChartTip() { if (dom.chartTip) dom.chartTip.hidden = true; }

  /* ---------------- rendering: leaks ---------------- */
  var SEV_LABEL = { high: 'High priority', medium: 'Medium priority', low: 'Low priority', info: 'Info' };
  function renderLeaks(m) {
    dom.leakCount.textContent = m.leaks.length + ' flagged';
    var html = '';
    if (!m.hands) {
      html = '<div class="phh-leak is-ok" data-leak="empty"><div class="phh-leak-top"><span class="phh-sev">No hands</span><span class="phh-conf">empty group for ' + esc(state.hero) + '</span></div>' +
        '<h4 class="phh-leak-title">No hands for this player in this group</h4>' +
        '<p>Nothing to analyse here yet. Pick another hero or game group from the dropdowns above, or import more hand histories.</p></div>';
    } else if (!m.leaks.length && m.hands < 50) {
      html = '<div class="phh-leak is-ok" data-leak="thin"><div class="phh-leak-top"><span class="phh-sev">Thin sample</span><span class="phh-conf">' + fmtInt(m.hands) + ' hands · ' + esc(m.sampleConfidence) + ' confidence</span></div>' +
        '<h4 class="phh-leak-title">Not enough hands to judge leaks yet</h4>' +
        '<p>Leak rules need at least ~100 hands in a group and ~40 spots per situation before they say anything useful. Load the 5,000-hand sample or import more histories to see diagnostics for this view.</p></div>';
    } else if (!m.leaks.length) {
      html = '<div class="phh-leak is-ok" data-leak="none"><div class="phh-leak-top"><span class="phh-sev">Clean</span><span class="phh-conf">' + fmtInt(m.hands) + ' hands · ' + esc(m.sampleConfidence) + ' confidence</span></div>' +
        '<h4 class="phh-leak-title">No major leaks flagged in this sample</h4>' +
        '<p>Your core frequencies sit inside the baseline bands used by this rule set. Add more hands or switch group for a sharper read.</p></div>';
    } else {
      for (var i = 0; i < m.leaks.length; i++) {
        var l = m.leaks[i];
        html += '<article class="phh-leak phh-sev-' + esc(l.severity) + '" data-leak="' + esc(l.id) + '">' +
          '<div class="phh-leak-top"><span class="phh-sev">' + esc(SEV_LABEL[l.severity] || l.severity) + '</span><span class="phh-conf">' + esc(l.confidence) + ' confidence · ' + esc(l.sample) + '</span></div>' +
          '<h4 class="phh-leak-title">' + esc(l.title) + '</h4>' +
          '<div class="phh-leak-stat">' + esc(l.stat) + '</div>' +
          '<p>' + esc(l.explain) + '</p>' +
          '<p class="phh-leak-fix"><strong>Fix:</strong> ' + esc(l.fix) + '</p></article>';
      }
    }
    dom.leaksList.innerHTML = html;
    if (m.strengths && m.strengths.length) {
      dom.strengthsList.hidden = false;
      dom.strengthsList.innerHTML = '<h4>What is working</h4><ul>' + m.strengths.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>';
    } else {
      dom.strengthsList.hidden = true;
      dom.strengthsList.innerHTML = '';
    }
  }

  /* ---------------- rendering: positional table ---------------- */
  function renderPositions(m) {
    var html = '';
    for (var i = 0; i < E.POSITIONS.length; i++) {
      var pos = E.POSITIONS[i], b = m.positions[pos];
      if (!b || !b.hands) {
        html += '<tr class="phh-pos-row" data-pos="' + pos + '"><td class="phh-pos-name">' + POS_LABELS[pos] + '</td><td>0</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td></tr>';
        continue;
      }
      html += '<tr class="phh-pos-row" data-pos="' + pos + '">' +
        '<td class="phh-pos-name">' + POS_LABELS[pos] + '</td>' +
        '<td>' + fmtInt(b.hands) + '</td>' +
        '<td class="' + signCls(b.netBB) + '">' + fmtSigned(b.netBB, 1) + '</td>' +
        '<td class="' + signCls(b.bb100) + '">' + (b.bb100 == null ? '—' : fmtSigned(b.bb100, 1)) + '</td>' +
        '<td>' + fmtPct(b.vpip) + '</td>' +
        '<td>' + fmtPct(b.pfr) + '</td>' +
        '<td>' + fmtPct(b.threeBet) + '</td>' +
        '<td>' + fmtPct(b.cbet) + '</td>' +
        '<td>' + fmtPct(b.wtsd) + '</td></tr>';
    }
    dom.posBody.innerHTML = html;
  }

  /* ---------------- rendering: biggest pots ---------------- */
  function cardHtml(card, large) {
    if (!card) return '<span class="phh-pcard' + (large ? ' phh-pcard-lg' : '') + ' is-empty">?</span>';
    var r = card.charAt(0) === 'T' ? '10' : card.charAt(0);
    var s = card.charAt(1);
    var sym = { c: '♣', d: '♦', h: '♥', s: '♠' }[s] || '?';
    return '<span class="phh-pcard' + (large ? ' phh-pcard-lg' : '') + ((s === 'h' || s === 'd') ? ' is-red' : '') + '">' + esc(r) + '<span>' + sym + '</span></span>';
  }
  function cardsHtml(cards, large) {
    if (!cards || !cards.length) return '<span class="phh-pcard is-empty">—</span>';
    return cards.map(function (c) { return cardHtml(c, large); }).join('');
  }
  function sortedBiggest(list) {
    var arr = list.slice();
    if (state.sort === 'net') arr.sort(function (a, b) { return b.netBB - a.netBB || b.pot - a.pot; });
    else if (state.sort === 'loss') arr.sort(function (a, b) { return a.netBB - b.netBB || b.pot - a.pot; });
    else if (state.sort === 'date') arr.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0) || b.pot - a.pot; });
    else arr.sort(function (a, b) { return b.pot - a.pot || Math.abs(b.netBB) - Math.abs(a.netBB); });
    return arr;
  }
  function renderBiggest(m) {
    if (!m.biggest.length) {
      dom.biggestBody.innerHTML = '<tr><td colspan="8" class="phh-table-empty">No hands in this group.</td></tr>';
      return;
    }
    var arr = sortedBiggest(m.biggest).slice(0, 240);
    var html = '';
    for (var i = 0; i < arr.length; i++) {
      var h = arr[i];
      var rc = h.netBB > 0 ? 'win' : (h.netBB < 0 ? 'loss' : 'even');
      var rt = h.netBB > 0 ? 'Won ' + fmtSigned(h.netBB, 1) + ' BB' : (h.netBB < 0 ? 'Lost ' + fmtSigned(h.netBB, 1) + ' BB' : 'Break even');
      html += '<tr data-hand-id="' + esc(h.id) + '" tabindex="0" role="button" aria-label="Open hand ' + esc(h.id) + '">' +
        '<td>' + esc(shortDate(h.ts)) + '</td>' +
        '<td>' + esc(h.roomLabel || ROOM_LABEL[h.room] || h.room) + '</td>' +
        '<td>' + esc(stakesFromList(h)) + '</td>' +
        '<td><span class="phh-pos-pill">' + esc(h.heroPos || '—') + '</span></td>' +
        '<td><span class="phh-pcards">' + cardsHtml(h.cards) + '</span></td>' +
        '<td class="phh-num">' + esc(potText(h.pot)) + '</td>' +
        '<td class="phh-num ' + signCls(h.netBB) + '">' + fmtSigned(h.netBB, 1) + '</td>' +
        '<td><span class="phh-res ' + rc + '">' + esc(rt) + '</span></td></tr>';
    }
    dom.biggestBody.innerHTML = html;
    dom.bigSub.textContent = 'Showing ' + fmtInt(arr.length) + ' hands (largest pots, wins and losses in this group) — click any hand for a street-by-street breakdown.';
  }
  function stakesFromList(h) {
    // stakes column: "0.25/0.5" with the group symbol (or plain numbers for chip games)
    var sym = groupIsChips(state.group) ? '' : E.symbolFor(state.group);
    return h.stakes.split('/').map(function (x) { return sym + shortNum(parseFloat(x)); }).join('/');
  }
  function potText(x) {
    if (groupIsChips(state.group)) return shortNum(Math.abs(x)) + ' chips';
    return E.symbolFor(state.group) + Math.abs(x).toFixed(2);
  }

  /* ---------------- render all ---------------- */
  function renderResults() {
    var m = state.analysis;
    if (!m || !state.summary) return;
    dom.results.hidden = false;
    var sub = 'Hero perspective: ' + state.hero + ' · ' + fmtInt(m.hands) + ' hands · ' + (m.range && m.range.from ? longDate(m.range.from) + ' – ' + longDate(m.range.to) : '');
    dom.groupTitle.textContent = E.groupLabel(state.group, m.hands);
    dom.groupSub.textContent = sub;
    dom.printMeta.textContent = state.hero + ' · ' + E.groupLabel(state.group) + ' · ' + m.hands + ' hands · report built ' + new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    // sample confidence banner
    if (m.hands < 100) {
      dom.confidenceBanner.hidden = false;
      dom.confidenceBanner.innerHTML = '<b>Very small sample (' + fmtInt(m.hands) + ' hands).</b> Every leak card below is directional only. Aim for 1,000+ hands and 100+ opportunities per stat before acting on a leak.';
    } else if (m.hands < 300) {
      dom.confidenceBanner.hidden = false;
      dom.confidenceBanner.innerHTML = '<b>Low confidence (' + fmtInt(m.hands) + ' hands).</b> Frequencies can swing a few points on this sample; each leak card shows its own denominator and confidence.';
    } else {
      dom.confidenceBanner.hidden = true;
      dom.confidenceBanner.innerHTML = '';
    }
    renderKpis(m);
    renderChart(m);
    renderLeaks(m);
    renderPositions(m);
    renderBiggest(m);
    updateDbMeta();
    announce('Analysis ready for ' + state.group + ': ' + m.hands + ' hands, ' + m.leaks.length + ' leaks flagged.');
    if (window.__phh) { window.__phh.lastAnalysis = m; window.__phh.lastHero = state.hero; window.__phh.lastGroup = state.group; }
  }

  /* ---------------- hand viewer ---------------- */
  function openHand(id) {
    state.viewHandId = id;
    backend.request('getHand', { handId: id, hero: state.hero }).then(function (res) {
      if (!res || !res.view) { toast((res && res.error) || 'Hand not found'); return; }
      renderHand(res.view);
    }).catch(function (e) { toast('Could not load hand: ' + (e && e.message || e)); });
  }

  function renderHand(v) {
    var sym = groupIsChips(state.group) ? '' : E.symbolFor(state.group);
    function money(x) { return groupIsChips(state.group) ? shortChips(x) : sym + Math.abs(x).toFixed(2); }
    function signedMoney(x) { var s = x > 0 ? '+' : (x < 0 ? '-' : ''); return s + money(x); }
    function shortChips(x) { return (Math.round(Math.abs(x) * 100) / 100).toFixed(2).replace(/\.00$/, '') + ' chips'; }
    dom.handTitle.textContent = (ROOM_LABEL[v.room] || v.room) + ' · ' + stakesLabel(v);
    dom.handMeta.textContent = (v.date ? v.date : '') + ' · Hand #' + v.handId + ' · ' + v.tableSize + '-handed' + (v.table ? ' · Table ' + v.table : '') + ' · Hero on ' + v.heroPos;
    var html = '';
    // top summary
    var resCls = signCls(v.heroNet);
    html += '<div class="phh-hv-top"><div class="phh-hv-who"><span>Hero · ' + esc(v.heroPos) + ' · ' + esc(v.hero) + '</span><div class="phh-pcards">' + cardsHtml(v.heroCards, true) + '</div>' +
      '<div class="phh-hv-pills"><span class="phh-hv-pill">Pot <b>' + esc(money(v.pot)) + '</b></span><span class="phh-hv-pill">Rake <b>' + esc(money(v.rake)) + '</b></span>' +
      (v.facts && v.facts.evNet != null ? '<span class="phh-hv-pill">All-in EV net <b class="' + signCls(v.facts.evNet) + '">' + fmtSigned(v.facts.evNet / (v.bb || 1), 1) + ' BB</b> · equity <b>' + (v.facts.ev * 100).toFixed(1) + '%</b></span>' : '') +
      (v.facts && v.facts.wentToShowdown ? '<span class="phh-hv-pill">Went to showdown</span>' : '') + '</div></div>' +
      '<div class="phh-hv-result"><b class="' + resCls + '">' + esc(signedMoney(v.heroNet)) + '</b><span>' + fmtSigned(v.heroNet / (v.bb || 1), 1) + ' BB · result</span></div></div>';
    // board
    html += '<div class="phh-hv-board"><span>Board</span><span class="phh-pcards">';
    for (var b = 0; b < 5; b++) html += cardHtml(v.board[b] || null, true);
    html += '</span></div>';
    // streets
    for (var s = 0; s < 4; s++) {
      var st = v.streets[s];
      if (!st.actions.length && !st.board.length) continue;
      html += '<section class="phh-hv-street"><div class="phh-hv-street-head"><h4>' + esc(st.name) + (st.board.length ? '<span class="phh-hv-street-cards phh-pcards">' + cardsHtml(st.board, false) + '</span>' : '') + '</h4><span class="phh-hv-street-pot">Pot ' + esc(money(st.pot)) + '</span></div>';
      if (st.actions.length) {
        html += '<ul class="phh-hv-acts">';
        for (var a = 0; a < st.actions.length; a++) {
          var ac = st.actions[a];
          html += '<li class="phh-hv-act' + (ac.isHero ? ' is-hero' : '') + (ac.t === 'fold' ? ' is-fold' : '') + '"><span class="phh-hv-p">' + (ac.isHero ? '<strong>' + esc(ac.p) + '</strong>' : esc(ac.p)) + '</span><span class="phh-hv-a">' + esc(ac.label) + '</span><span class="phh-hv-pot">pot ' + esc(money(ac.potAfter)) + '</span></li>';
        }
        html += '</ul>';
      } else {
        html += '<div class="phh-hv-show"><div class="phh-hv-note">No betting on this street — cards ran out.</div></div>';
      }
      html += '</section>';
    }
    // showdown
    if (v.showdown) {
      html += '<section class="phh-hv-street"><div class="phh-hv-street-head"><h4>Showdown</h4></div><div class="phh-hv-show">';
      var anyShown = false;
      for (var p = 0; p < v.players.length; p++) {
        var pl = v.players[p];
        if (!pl.shown) continue;
        anyShown = true;
        var won = pl.collected > 0;
        html += '<div class="phh-hv-show-row' + (won ? ' is-winner' : '') + '"><b>' + esc(pl.n) + '</b><span class="phh-pcards">' + cardsHtml(pl.shown, false) + '</span><span>' + (won ? 'wins ' + esc(money(pl.collected)) : 'loses') + '</span></div>';
      }
      if (!anyShown) html += '<div class="phh-hv-note">No cards were revealed at showdown.</div>';
      html += '</div></section>';
    }
    // players table
    html += '<section class="phh-hv-street"><div class="phh-hv-street-head"><h4>Players &amp; accounting</h4><span class="phh-hv-street-pot">' + v.players.length + ' seats</span></div><div class="phh-table-wrap" style="border:0;border-radius:0"><table class="phh-table" style="min-width:520px"><thead><tr><th>Seat</th><th>Player</th><th>Pos</th><th class="phh-num">Invested</th><th class="phh-num">Collected</th><th class="phh-num">Net (BB)</th></tr></thead><tbody>';
    var players = v.players.slice().sort(function (a, c) { return a.seat - c.seat; });
    for (var q = 0; q < players.length; q++) {
      var x = players[q];
      html += '<tr' + (x.isHero ? ' style="background:color-mix(in srgb,var(--phh-accent) 6%,transparent)"' : '') + '><td>' + esc(x.seat) + '</td><td>' + (x.isHero ? '<strong>' + esc(x.n) + '</strong> (Hero)' : esc(x.n)) + '</td><td>' + (x.pos ? '<span class="phh-pos-pill">' + esc(x.pos) + '</span>' : '—') + '</td><td class="phh-num">' + esc(money(x.invested)) + '</td><td class="phh-num">' + esc(money(x.collected)) + '</td><td class="phh-num ' + signCls(x.net) + '">' + fmtSigned(x.net / (v.bb || 1), 1) + '</td></tr>';
    }
    html += '</tbody></table></div></section>';
    dom.handBody.innerHTML = html;
    state.lastFocus = document.activeElement;
    dom.handModal.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    try { dom.handClose.focus(); } catch (e) {}
  }
  function closeHand() {
    dom.handModal.hidden = true;
    document.documentElement.style.overflow = '';
    if (state.lastFocus && state.lastFocus.focus) { try { state.lastFocus.focus(); } catch (e) {} }
    state.lastFocus = null;
  }

  /* ---------------- exports ---------------- */
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function toCsv(rows) { return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n'; }
  function numOrEmpty(x, d) { return (x == null || !isFinite(x)) ? '' : Number(x).toFixed(d == null ? 2 : d); }
  function pctOrEmpty(x) { return (x == null || !isFinite(x)) ? '' : (x * 100).toFixed(2); }
  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename; a.rel = 'noopener'; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { try { document.body.removeChild(a); } catch (e) {} URL.revokeObjectURL(url); }, 1500);
  }
  function dateStamp() { var d = new Date(); return d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2); }
  function safeName(s) { return String(s).replace(/[^a-z0-9_-]+/gi, '-'); }

  function buildSummaryCsv(m) {
    var rows = [[
      'group', 'hero', 'hands', 'net_won', 'net_bb', 'bb_per_100', 'aiev_bb_per_100', 'allin_hands_repriced',
      'vpip_pct', 'pfr_pct', 'threebet_pct', 'fold_to_threebet_pct', 'flop_cbet_pct', 'fold_to_cbet_pct',
      'wtsd_pct', 'wsd_pct', 'aggression_factor', 'saw_flop', 'showdowns', 'threebet_spots', 'cbet_spots', 'fold_to_cbet_spots',
      'avg_players', 'baseline', 'exported_at'
    ], [
      m.group, m.hero, m.hands, numOrEmpty(m.net), numOrEmpty(m.netBB), numOrEmpty(m.bb100), numOrEmpty(m.evBB100), m.aiHands,
      pctOrEmpty(m.vpip), pctOrEmpty(m.pfr), pctOrEmpty(m.threeBet), pctOrEmpty(m.foldTo3Bet), pctOrEmpty(m.cbet), pctOrEmpty(m.foldToCbet),
      pctOrEmpty(m.wtsd), pctOrEmpty(m.wsd), (m.af == null || !isFinite(m.af)) ? '' : numOrEmpty(m.af),
      m.counts.sawFlop, m.counts.sd, m.counts.threeBetOpp, m.counts.cbetOpp, m.counts.fcbOpp,
      m.avgPlayers, m.sizeHint, new Date().toISOString()
    ]];
    return toCsv(rows);
  }
  function buildPositionalCsv(m) {
    var rows = [['position', 'hands', 'net_bb', 'bb_per_100', 'vpip_pct', 'pfr_pct', 'threebet_pct', 'flop_cbet_pct', 'wtsd_pct']];
    for (var i = 0; i < E.POSITIONS.length; i++) {
      var pos = E.POSITIONS[i], b = m.positions[pos];
      rows.push([POS_LABELS[pos], b.hands, numOrEmpty(b.netBB), numOrEmpty(b.bb100), pctOrEmpty(b.vpip), pctOrEmpty(b.pfr), pctOrEmpty(b.threeBet), pctOrEmpty(b.cbet), pctOrEmpty(b.wtsd)]);
    }
    return toCsv(rows);
  }

  function exportSummaryCsv() {
    if (!state.analysis) return;
    var name = 'phh-summary-' + safeName(state.group) + '-' + dateStamp() + '.csv';
    download(name, buildSummaryCsv(state.analysis), 'text/csv;charset=utf-8');
    toast('Summary CSV downloaded: ' + name);
  }
  function exportPositionalCsv() {
    if (!state.analysis) return;
    var name = 'phh-positional-' + safeName(state.group) + '-' + dateStamp() + '.csv';
    download(name, buildPositionalCsv(state.analysis), 'text/csv;charset=utf-8');
    toast('Positional CSV downloaded: ' + name);
  }
  function exportJson() {
    if (!state.summary) return;
    toast('Preparing JSON backup of ' + fmtInt(state.summary.total) + ' hands…', 1800);
    backend.request('exportHands', {}).then(function (res) {
      if (!res || !res.hands) throw new Error('No hands to export');
      var payload = {
        format: 'phh-backup', version: 1, exportedAt: new Date().toISOString(),
        hero: state.hero, group: state.group, handsCount: res.hands.length, hands: res.hands
      };
      var name = 'phh-backup-' + dateStamp() + '.json';
      download(name, JSON.stringify(payload), 'application/json;charset=utf-8');
      toast('JSON backup downloaded: ' + name);
    }).catch(function (e) { toast('JSON export failed: ' + (e && e.message || e)); });
  }
  function printReport() {
    if (!state.analysis) return;
    updatePrintMeta();
    setTimeout(function () { window.print(); }, 30);
  }
  function updatePrintMeta() {
    if (state.analysis && dom.printMeta) {
      dom.printMeta.textContent = state.hero + ' · ' + E.groupLabel(state.group) + ' · ' + state.analysis.hands + ' hands · built ' + new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    }
  }

  /* ---------------- wipe / persistence ---------------- */
  function performWipe() {
    Promise.all([
      backend.request('wipe', {}).catch(function () { return null; }),
      backend.request('idbClear', {}).catch(function () { return null; })
    ]).then(function () {
      try { localStorage.removeItem('phh.idb'); } catch (e) {}
      clearTimeout(saveTimer);
      state.summary = null; state.analysis = null; state.hero = null; state.group = null; state.snap = null;
      state.idbWanted = false; state.idbSavedAt = null; state.idbSavedHands = 0; state.idbHasSavedCopy = false; state.idbSaveError = null; state.chartData = null; state.restored = false;
      dom.idbToggle.checked = false;
      dom.dbBar.hidden = true;
      dom.results.hidden = true;
      dom.ingestStats.hidden = true;
      dom.ingestStats.innerHTML = '';
      dom.emptyNote.style.display = '';
      dom.kpiGrid.innerHTML = ''; dom.posBody.innerHTML = ''; dom.biggestBody.innerHTML = ''; dom.leaksList.innerHTML = ''; dom.strengthsList.innerHTML = '';
      dom.chartSvg.innerHTML = ''; dom.chartFoot.innerHTML = ''; dom.confidenceBanner.hidden = true;
      resetWipeBtn();
      if (window.__phh) { window.__phh.lastAnalysis = null; }
      toast('Local database wiped from memory and IndexedDB.');
      announce('Local database wiped.');
    });
  }
  function resetWipeBtn() {
    state.wipeArmed = false;
    clearTimeout(state.wipeTimer);
    dom.wipeBtn.classList.remove('is-armed');
    dom.wipeBtn.textContent = 'Wipe local data';
  }
  function onWipeClick() {
    if (!state.wipeArmed) {
      state.wipeArmed = true;
      dom.wipeBtn.classList.add('is-armed');
      dom.wipeBtn.textContent = 'Click again to wipe everything';
      state.wipeTimer = setTimeout(resetWipeBtn, 4000);
      return;
    }
    resetWipeBtn();
    performWipe();
  }

  function onIdbToggle() {
    state.idbWanted = !!dom.idbToggle.checked;
    try { localStorage.setItem('phh.idb', state.idbWanted ? '1' : '0'); } catch (e) {}
    state.idbSaveError = null;
    if (state.idbWanted) {
      if (state.summary && state.summary.total) {
        doSave().then(function () {
          if (state.idbSavedAt) toast('Saved ' + fmtInt(state.summary.total) + ' hands in this browser (IndexedDB). Nothing leaves this device.');
        });
        updateDbMeta();
      } else {
        toast('Local saving is on. The next import (or the sample) will be saved in this browser.');
      }
    } else {
      state.idbSavedAt = null;
      updateDbMeta();
      toast('Local saving off. A previously saved copy stays until you press Wipe.');
    }
  }

  /* ---------------- events ---------------- */
  function openFilePicker() { if (!state.busy) dom.fileInput.click(); }

  function wireEvents() {
    dom.themeBtn.addEventListener('click', function () { applyTheme(state.theme === 'dark' ? 'light' : 'dark'); });
    dom.sampleBtn.addEventListener('click', handleSample);
    dom.browseBtn.addEventListener('click', openFilePicker);
    dom.browseBtn2.addEventListener('click', function (e) { e.stopPropagation(); openFilePicker(); });
    dom.fileInput.addEventListener('change', function () { handleFiles(dom.fileInput.files); dom.fileInput.value = ''; });
    dom.dropzone.addEventListener('click', function (e) { if (e.target === dom.dropzone || e.target.closest('.phh-drop-ico') || e.target.closest('.phh-drop-text')) openFilePicker(); });
    dom.dropzone.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFilePicker(); } });
    ['dragenter', 'dragover'].forEach(function (evt) {
      dom.dropzone.addEventListener(evt, function (e) { e.preventDefault(); e.stopPropagation(); dom.dropzone.classList.add('is-over'); });
    });
    ['dragleave', 'dragend'].forEach(function (evt) {
      dom.dropzone.addEventListener(evt, function (e) { e.preventDefault(); dom.dropzone.classList.remove('is-over'); });
    });
    dom.dropzone.addEventListener('drop', function (e) {
      e.preventDefault(); e.stopPropagation(); dom.dropzone.classList.remove('is-over');
      var dt = e.dataTransfer;
      if (dt && dt.files && dt.files.length) handleFiles(dt.files);
    });
    // stop the browser from navigating when a file is dropped outside the zone
    window.addEventListener('dragover', function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) e.preventDefault(); });
    window.addEventListener('drop', function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0 && !dom.dropzone.contains(e.target)) e.preventDefault(); });

    dom.heroSelect.addEventListener('change', function () {
      state.hero = dom.heroSelect.value;
      runAnalyze({});
    });
    dom.groupSelect.addEventListener('change', function () {
      state.group = dom.groupSelect.value;
      runAnalyze({});
    });
    dom.biggestSort.addEventListener('change', function () {
      state.sort = dom.biggestSort.value;
      if (state.analysis) renderBiggest(state.analysis);
    });
    dom.biggestBody.addEventListener('click', function (e) {
      var tr = e.target.closest('tr[data-hand-id]'); if (tr) openHand(tr.getAttribute('data-hand-id'));
    });
    dom.biggestBody.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var tr = e.target.closest('tr[data-hand-id]'); if (tr) { e.preventDefault(); openHand(tr.getAttribute('data-hand-id')); }
    });
    dom.handClose.addEventListener('click', closeHand);
    dom.handModal.addEventListener('click', function (e) { if (e.target && e.target.getAttribute && e.target.getAttribute('data-close')) closeHand(); });
    document.addEventListener('keydown', function (e) {
      if (dom.handModal.hidden) return;
      if (e.key === 'Escape') { closeHand(); return; }
      if (e.key === 'Tab') {
        var panel = dom.handModal.querySelector('.phh-modal-panel');
        var focusables = panel.querySelectorAll('button, [href], select, input, [tabindex]:not([tabindex="-1"])');
        if (!focusables.length) return;
        var first = focusables[0], last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    dom.chartWrap.addEventListener('pointermove', onChartMove);
    dom.chartWrap.addEventListener('pointerdown', onChartMove);
    dom.chartWrap.addEventListener('pointerleave', hideChartTip);
    dom.chartWrap.addEventListener('pointercancel', hideChartTip);

    dom.idbToggle.checked = state.idbWanted;
    dom.idbToggle.addEventListener('change', onIdbToggle);
    dom.wipeBtn.addEventListener('click', onWipeClick);
    dom.exportCsvSummary.addEventListener('click', exportSummaryCsv);
    dom.exportCsvPositional.addEventListener('click', exportPositionalCsv);
    dom.exportJson.addEventListener('click', exportJson);
    dom.printBtn.addEventListener('click', printReport);
    document.addEventListener('phh-net', updateNetBadge);
    window.addEventListener('beforeprint', updatePrintMeta);
  }

  /* ---------------- boot ---------------- */
  // Exposed before any wiring runs so QA, the load fallback and bug reports can
  // still reach the app state even if a later init step fails.
  var bootHandle = null;
  function init() {
    cacheDom();
    bootHandle = {
      state: state, backend: backend, handleSample: handleSample, runAnalyze: runAnalyze, openHand: openHand,
      performWipe: performWipe, buildSummaryCsv: buildSummaryCsv, buildPositionalCsv: buildPositionalCsv,
      netCalls: function () { return (window.__phhNet || {}).calls || 0; }, lastAnalysis: null, lastHero: null, lastGroup: null
    };
    window.__phh = bootHandle;
    try { state.idbWanted = localStorage.getItem('phh.idb') === '1'; } catch (e) {}
    var savedTheme = 'dark';
    try { savedTheme = localStorage.getItem('phh.theme') || 'dark'; } catch (e) {}
    applyTheme(savedTheme);
    updateNetBadge();
    setInterval(updateNetBadge, 1000);
    wireEvents();
    if (state.idbWanted) {
      backend.request('idbLoad', {}).then(function (res) {
        if (!res || !res.restored) { updateDbMetaIfAny(); return; }
        state.restored = true;
        state.idbSavedAt = res.savedAt || Date.now();
        state.idbSavedHands = res.hands;
        state.idbHasSavedCopy = true;
        if (res.hero && playerExists(res.summary, res.hero)) state.hero = res.hero;
        if (res.group && groupExists(res.summary, res.group)) state.group = res.group;
        applySnapshot({
          totalHands: res.hands, parsed: res.hands, added: res.hands, duplicates: 0, skippedHands: 0, skippedLines: 0,
          summary: res.summary, filesDetail: []
        }, { restored: true });
        return runAnalyze({ silent: true, noSave: true }).then(function () {
          toast('Restored ' + fmtInt(res.hands) + ' hands saved in this browser.');
        });
      }).catch(function () { updateDbMetaIfAny(); });
    }
  }
  function updateDbMetaIfAny() { if (state.summary) updateDbMeta(); }

  var bootStarted = false;
  function bootOnce() {
    if (bootStarted || window.__phh) return;
    bootStarted = true;
    try { init(); }
    catch (e) {
      bootStarted = false;
      (window.__phhErrors = window.__phhErrors || []).push('init: ' + String((e && e.message) || e));
      try { console.error('Poker LeakLab failed to start:', e); } catch (x) {}
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootOnce);
  else bootOnce();
  // Safety net: if the DOMContentLoaded hook was missed for any reason, boot on load.
  window.addEventListener('load', function () { if (!window.__phh) bootOnce(); });
})();
