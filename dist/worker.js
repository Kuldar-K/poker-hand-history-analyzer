/* PHH Worker — owns the hand database, runs archive extraction, parsing,
 * deduplication, analytics and optional IndexedDB persistence off the main
 * thread. The same message handler runs in a Web Worker (importScripts) or on
 * the page as a fallback when Workers are unavailable (e.g. file://). */
(function (global) {
  'use strict';

  // Inside a real Web Worker, pull in the zero-dependency engine scripts.
  if (typeof importScripts === 'function' && typeof window === 'undefined') {
    try { importScripts('archive.js', 'parsers.js', 'engine.js', 'sample.js'); } catch (e) { /* surfaced through handle() */ }
  }

  var IDB_NAME = 'phh-poker-db', IDB_STORE = 'kv', IDB_KEY = 'database';

  function nowMs() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }

  /* ---------------- IndexedDB (worker-safe) ---------------- */
  function ensureStore(db) {
    if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
  }
  function idbOpen() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB is not available')); return; }
      // Open at the current version (or create at version 1 when absent) so a
      // self-healed database that was bumped to version 2+ keeps working.
      var req = indexedDB.open(IDB_NAME);
      req.onupgradeneeded = function () { ensureStore(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB open failed')); };
      req.onblocked = function () { reject(new Error('IndexedDB is blocked by another tab or window using an older version')); };
      req.onsuccess = function () {
        var db = req.result;
        if (db.objectStoreNames.contains(IDB_STORE)) { resolve(db); return; }
        // Self-heal: a database shell can exist at version 1 without its store
        // (for example after an interrupted delete). Reopen one version higher
        // so onupgradeneeded runs and creates the store.
        var nextVersion = db.version + 1;
        db.close();
        var req2 = indexedDB.open(IDB_NAME, nextVersion);
        req2.onupgradeneeded = function () { ensureStore(req2.result); };
        req2.onerror = function () { reject(req2.error || new Error('IndexedDB could not be repaired')); };
        req2.onblocked = function () { reject(new Error('IndexedDB is blocked by another tab')); };
        req2.onsuccess = function () { resolve(req2.result); };
      };
    });
  }
  function idbPut(value) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(value, IDB_KEY);
        tx.oncomplete = function () { db.close(); resolve(true); };
        tx.onerror = function () { db.close(); reject(tx.error || new Error('IndexedDB write failed')); };
        tx.onabort = function () { db.close(); reject(tx.error || new Error('IndexedDB write aborted')); };
      });
    });
  }
  function idbGet() {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, 'readonly');
        var req = tx.objectStore(IDB_STORE).get(IDB_KEY);
        req.onsuccess = function () { var v = req.result || null; db.close(); resolve(v); };
        req.onerror = function () { db.close(); reject(req.error || new Error('IndexedDB read failed')); };
      });
    });
  }
  async function idbDelete() {
    if (typeof indexedDB === 'undefined') return true;
    // Wipe the stored record but keep the database shell. Deleting the whole
    // database races with other tabs and with queued open requests (Chromium
    // can leave an empty version-1 shell behind), so clearing the record is the
    // safer, always-reliable operation. idbOpen() self-heals older shells.
    try {
      var db = await idbOpen();
      var ok = await new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).delete(IDB_KEY);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
          tx.onabort = function () { resolve(false); };
        } catch (e) { resolve(false); }
      });
      db.close();
      return ok;
    } catch (e) { return false; }
  }

  /* ---------------- Core ---------------- */
  function Core() {
    this.hands = [];
    this.seen = Object.create(null);
    this.summary = null;
    this.stats = this.freshStats();
  }
  Core.prototype.freshStats = function () {
    return { parsed: 0, added: 0, duplicates: 0, skippedHands: 0, skippedLines: 0, skippedReasons: {}, skipSamples: [], archiveSkipped: 0, archiveSamples: [], bytesIn: 0, files: 0, filesDetail: [] };
  };
  Core.prototype.clear = function () {
    this.hands = []; this.seen = Object.create(null); this.summary = null; this.stats = this.freshStats();
  };
  Core.prototype.addParsed = function (res, fileName) {
    var added = 0, dup = 0, i, h;
    for (i = 0; i < res.hands.length; i++) {
      h = res.hands[i];
      if (!h || !h.id) continue;
      if (this.seen[h.id]) { dup++; continue; }
      this.seen[h.id] = 1;
      this.hands.push(h);
      added++;
    }
    var s = this.stats, sk = res.skippedHands || [];
    s.parsed += res.hands.length + sk.length;
    s.added += added;
    s.duplicates += dup;
    s.skippedHands += sk.length;
    s.skippedLines += res.unsupportedLines || 0;
    for (i = 0; i < sk.length; i++) {
      var r = sk[i].reason || 'unsupported';
      s.skippedReasons[r] = (s.skippedReasons[r] || 0) + 1;
      if (s.skipSamples.length < 12) s.skipSamples.push({ room: sk[i].room || null, handId: sk[i].handId || null, reason: r });
    }
    return { name: fileName, hands: res.hands.length, added: added, duplicates: dup, skipped: sk.length, lines: res.unsupportedLines || 0 };
  };
  Core.prototype.ingestTexts = function (texts) {
    var detail = [], t0 = nowMs(), i;
    for (i = 0; i < texts.length; i++) {
      var tx = texts[i];
      this.stats.files++;
      this.stats.bytesIn += tx.text.length;
      var res = global.PHH.Parsers.parseText(tx.text);
      detail.push(this.addParsed(res, tx.name));
    }
    this.stats.filesDetail = this.stats.filesDetail.concat(detail).slice(-40);
    this.summary = global.PHH.Engine.summarize(this.hands);
    return detail;
  };
  Core.prototype.ingestFiles = async function (files) {
    var i, t0 = nowMs(), self = this;
    for (i = 0; i < files.length; i++) self.stats.bytesIn += (files[i].bytes && files[i].bytes.byteLength) || 0;
    var exp = await global.PHH.Archive.expandFiles(files);
    var s = this.stats;
    s.archiveSkipped += exp.skipped.length;
    for (i = 0; i < exp.skipped.length; i++) {
      if (s.archiveSamples.length < 10) s.archiveSamples.push({ name: exp.skipped[i].name, reason: exp.skipped[i].reason });
      s.skippedLines += 1;
    }
    var texts = exp.files.map(function (f) { return { name: f.name, text: global.PHH.Parsers.decodeText(f.bytes) }; });
    this.ingestTexts(texts);
    return { elapsedMs: Math.round(nowMs() - t0), files: texts.length, archiveSkipped: exp.skipped.length };
  };
  Core.prototype.snapshot = function () {
    var s = this.stats, sum = this.summary;
    return {
      parsed: s.parsed, added: s.added, duplicates: s.duplicates, skippedHands: s.skippedHands, skippedLines: s.skippedLines,
      skippedReasons: s.skippedReasons, skipSamples: s.skipSamples, archiveSkipped: s.archiveSkipped, archiveSamples: s.archiveSamples,
      bytesIn: s.bytesIn, files: s.files, filesDetail: s.filesDetail,
      totalHands: this.hands.length, summary: sum
    };
  };
  Core.prototype.defaultGroup = function (summary) {
    if (!summary || !summary.groups.length) return null;
    var order = summary.groups.slice().sort(function (a, b) {
      var pa = (a.key === 'PLAY' || a.key === 'PLAYCHIPS' || a.key === 'TOURNEY') ? 1 : 0;
      var pb = (b.key === 'PLAY' || b.key === 'PLAYCHIPS' || b.key === 'TOURNEY') ? 1 : 0;
      if (pa !== pb) return pa - pb;
      return b.hands - a.hands;
    });
    return order[0].key;
  };
  Core.prototype.analyze = function (hero, group) {
    var E = global.PHH.Engine;
    if (!this.summary) this.summary = E.summarize(this.hands);
    if (!hero) hero = this.summary.hero;
    if (!group) group = this.defaultGroup(this.summary);
    var res = E.analyze(this.hands, { hero: hero, group: group });
    return res;
  };
  Core.prototype.saveDb = async function (hero, group) {
    if (!this.hands.length) throw new Error('Nothing to save yet');
    await idbPut({ version: 1, savedAt: Date.now(), hero: hero || null, group: group || null, hands: this.hands });
    return { saved: true, hands: this.hands.length, savedAt: Date.now() };
  };
  Core.prototype.loadDb = async function () {
    var rec = await idbGet();
    if (!rec || !Array.isArray(rec.hands) || !rec.hands.length) return { restored: false };
    this.hands = rec.hands;
    this.seen = Object.create(null);
    for (var i = 0; i < this.hands.length; i++) this.seen[this.hands[i].id] = 1;
    this.summary = global.PHH.Engine.summarize(this.hands);
    this.stats = this.freshStats();
    this.stats.added = this.hands.length; this.stats.parsed = this.hands.length;
    return { restored: true, hands: this.hands.length, savedAt: rec.savedAt || null, hero: rec.hero || null, group: rec.group || null, summary: this.summary };
  };

  /* ---------------- message handler ---------------- */
  var core = new Core();

  async function handle(msg) {
    var id = msg && msg.id;
    async function run() {
      switch (msg.type) {
        case 'ping':
          return { type: 'pong', engine: 'phh-worker-1' };
        case 'ingest': {
          var info = await core.ingestFiles(msg.files || []);
          var snap = core.snapshot();
          snap.type = 'ingested'; snap.elapsedMs = info.elapsedMs; snap.extractedFiles = info.files;
          return snap;
        }
        case 'sample': {
          var g = global.PHH.Sample.generate(msg.options || {});
          var t0 = nowMs();
          core.ingestTexts(g.files.map(function (f) { return { name: f.name, text: f.text }; }));
          var snap2 = core.snapshot();
          var hero = core.summary.hero;
          var group = core.defaultGroup(core.summary);
          var analysis = core.analyze(hero, group);
          snap2.type = 'sampled'; snap2.elapsedMs = Math.round(nowMs() - t0); snap2.analysis = analysis; snap2.hero = hero; snap2.group = group;
          snap2.sampleFiles = g.files.map(function (f) { return { name: f.name, room: f.room, hands: f.count }; });
          return snap2;
        }
        case 'analyze': {
          if (!core.summary) core.summary = global.PHH.Engine.summarize(core.hands);
          return { type: 'analysis', analysis: core.analyze(msg.hero || core.summary.hero, msg.group || core.defaultGroup(core.summary)) };
        }
        case 'getHand': {
          var E = global.PHH.Engine, h = null;
          for (var i = 0; i < core.hands.length; i++) if (core.hands[i].id === msg.handId) { h = core.hands[i]; break; }
          if (!h) return { type: 'handView', view: null, error: 'Hand not found' };
          var view = E.buildHandView(h, msg.hero || core.summary && core.summary.hero);
          return { type: 'handView', view: view };
        }
        case 'exportHands':
          return { type: 'handsExport', hands: core.hands, hero: core.summary ? core.summary.hero : null };
        case 'idbSave': {
          try { var r = await core.saveDb(msg.hero, msg.group); return { type: 'idbSaved', ok: true, hands: r.hands, savedAt: r.savedAt }; }
          catch (e) { return { type: 'idbSaved', ok: false, error: String(e && e.message || e) }; }
        }
        case 'idbLoad': {
          try { var lr = await core.loadDb(); lr.type = 'idbLoaded'; return lr; }
          catch (e) { return { type: 'idbLoaded', restored: false, error: String(e && e.message || e) }; }
        }
        case 'idbClear': {
          var ok = await idbDelete();
          return { type: 'idbCleared', ok: ok };
        }
        case 'wipe': {
          core.clear();
          return { type: 'wiped' };
        }
        default:
          return { type: 'error', error: 'Unknown message type: ' + (msg && msg.type) };
      }
    }
    try {
      var out = await run();
      out.id = id;
      return out;
    } catch (e) {
      return { type: 'error', id: id, error: String(e && e.message || e), requestType: msg && msg.type };
    }
  }

  global.PHH = global.PHH || {};
  global.PHH.WorkerCore = { handle: handle, Core: Core };

  if (typeof importScripts === 'function' && typeof window === 'undefined') {
    // running inside a real Web Worker
    global.onmessage = function (ev) {
      handle(ev.data).then(function (res) { global.postMessage(res); });
    };
  }
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
