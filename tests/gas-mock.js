// Simulación mínima de los servicios de Apps Script para probar backend/Code.gs con Node.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');

/** PARTIO_BACKEND=sqlite ejecuta los mismos tests con server/runtime.js (SQLite en memoria). */
const SQLITE = process.env.PARTIO_BACKEND === 'sqlite';

function createBackend({ holded } = {}) {
  if (SQLITE) {
    const rt = require('../server/runtime').createRuntime();
    rt.setup();
    return { post: rt.post, runtime: rt, sheets: null, fetches: [], props: null };
  }
  const fetches = [];
  const props = {};
  const cache = {};
  const sheets = {};
  const makeSheet = (name) => {
    const rows = [];
    const sh = {
      name, rows,
      getName() { return this.name; },
      setName(n) { delete sheets[this.name]; this.name = n; sheets[n] = this; return this; },
      getLastRow: () => rows.length,
      getLastColumn: () => (rows[0] || []).length,
      setFrozenRows() {},
      deleteRow: (r) => rows.splice(r - 1, 1),
      getRange: (r, c, nr = 1, nc = 1) => ({
        setValues(v) { v.forEach((vals, i) => { rows[r - 1 + i] = rows[r - 1 + i] || []; vals.forEach((x, j) => { rows[r - 1 + i][c - 1 + j] = typeof x === 'number' ? String(x) : x; }); }); return this; },
        getValues() { return Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (rows[r - 1 + i] || [])[c - 1 + j] ?? '')); },
        setFontWeight() { return this; },
        setNumberFormat() { return this; }
      })
    };
    return sh;
  };
  const ss = {
    getId: () => 'sheet1', getUrl: () => 'https://docs.google.com/spreadsheets/d/sheet1',
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => (sheets[n] = makeSheet(n)),
    getSheets: () => Object.values(sheets),
    deleteSheet: (s) => delete sheets[s.name]
  };
  const ctx = {
    console, JSON, Date, Math, Object, String, Number, Array,
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; } }) },
    SpreadsheetApp: { create: () => ss, openById: () => ss },
    CacheService: { getScriptCache: () => ({ get: (k) => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: (k) => delete cache[k] }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Logger: { log() {} },
    UrlFetchApp: {
      fetch: (url, opts) => {
        const u = new URL(url);
        const req = { method: opts.method, path: u.pathname.replace('/api/v2', ''), query: Object.fromEntries(u.searchParams), headers: opts.headers, body: opts.payload ? JSON.parse(opts.payload) : null };
        fetches.push(req);
        const [code, data] = holded ? holded(req) : [404, { message: 'not found' }];
        return { getResponseCode: () => code, getContentText: () => JSON.stringify(data) };
      }
    },
    Session: { getScriptTimeZone: () => 'Europe/Madrid' },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ text: t, setMimeType() { return this; } }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, s) => [...crypto.createHash('sha256').update(s).digest()],
      computeHmacSha256Signature: (t, k) => [...crypto.createHmac('sha256', k).update(t).digest()],
      base64Encode: (b) => Buffer.from(b).toString('base64'),
      base64EncodeWebSafe: (b) => Buffer.from(typeof b === 'string' ? Buffer.from(b) : b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      base64DecodeWebSafe: (s) => [...Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')],
      newBlob: (b) => ({ getDataAsString: () => Buffer.from(b).toString('utf8') }),
      formatDate: (d) => d.toISOString().slice(0, 10)
    }
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'backend', 'Code.gs'), 'utf8'), ctx);
  ctx.setup();
  const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  return { post, sheets, fetches, props };
}

module.exports = { createBackend, SQLITE };
