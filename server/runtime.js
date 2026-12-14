// Ejecuta backend/Code.gs en Node, sin cambios, guardando los datos en SQLite.
//
// Code.gs solo habla con la hoja a través de unas pocas llamadas de Apps Script
// (getRange, getValues, setValues, deleteRow...). Aquí se imitan esas llamadas sobre
// una tabla SQLite por pestaña, con una columna por cada columna de la hoja. Así la
// lógica de negocio sigue en un único sitio y los tests existentes valen para los dos
// backends.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const { DatabaseSync } = require('node:sqlite');

const CODE_PATH = path.join(__dirname, '..', 'backend', 'Code.gs');
const TZ = 'Europe/Madrid';
/** Acciones que llaman a Holded: devuelven un error claro en el servidor propio. */
const HOLDED_OFF = 'Holded no está conectado en este servidor';

const q = (name) => '"' + String(name).replace(/"/g, '""') + '"';

/** Convierte un valor de Code.gs al texto que guardaría la hoja (formato '@'). */
function cell(x) {
  if (x === null || x === undefined) return '';
  if (x === true) return 'TRUE';
  if (x === false) return 'FALSE';
  if (x instanceof Date) return x.toISOString();
  return String(x);
}

function formatDate(d, tz, fmt) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(d).map((p) => [p.type, p.value]));
  return String(fmt || 'yyyy-MM-dd')
    .replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day)
    .replace('HH', parts.hour).replace('mm', parts.minute).replace('ss', parts.second);
}

function createRuntime({ dbPath = ':memory:', codePath = CODE_PATH, log = () => {} } = {}) {
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA busy_timeout = 5000');
  }
  db.exec('CREATE TABLE IF NOT EXISTS props (key TEXT PRIMARY KEY, value TEXT NOT NULL)');

  // CacheService (bloqueo tras PIN fallidos) se guarda en disco para que reiniciar no lo borre.
  db.exec('CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, exp INTEGER NOT NULL)');
  db.prepare('DELETE FROM cache WHERE exp < ?').run(Date.now());

  const code = fs.readFileSync(codePath, 'utf8');
  const cache = new Map(db.prepare('SELECT key, value, exp FROM cache').all().map((r) => [r.key, { v: r.value, exp: r.exp }]));
  // Se escriben al terminar la petición: un PIN incorrecto responde ok:false y su transacción se deshace.
  const cacheWrites = new Map();
  const ctx = {
    console, JSON, Date, Math, Object, String, Number, Array,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => { const r = db.prepare('SELECT value FROM props WHERE key = ?').get(k); return r ? r.value : null; },
        setProperty: (k, v) => { db.prepare('INSERT INTO props (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v)); },
        deleteProperty: (k) => { db.prepare('DELETE FROM props WHERE key = ?').run(k); }
      })
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => { const e = cache.get(k); if (!e || e.exp < Date.now()) { cache.delete(k); return null; } return e.v; },
        put: (k, v, secs) => { const e = { v: String(v), exp: Date.now() + (secs || 600) * 1000 }; cache.set(k, e); cacheWrites.set(k, e); },
        remove: (k) => { cache.delete(k); cacheWrites.set(k, null); }
      })
    },
    // Node atiende una petición cada vez y cada una va en su propia transacción.
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
    Logger: { log: (m) => log(m) },
    UrlFetchApp: { fetch: () => { throw new ctx.AppError(HOLDED_OFF, 'holded'); } },
    Session: { getScriptTimeZone: () => TZ },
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
      formatDate
    }
  };
  vm.createContext(ctx);
  vm.runInContext(code + '\n;this.SHEETS = SHEETS; this.AppError = AppError;', ctx, { filename: 'Code.gs' });

  // Pestaña de la hoja -> tabla SQLite (workers, jobs, entries...).
  const defs = ctx.SHEETS;
  const byName = {};
  for (const key of Object.keys(defs)) {
    byName[defs[key].name] = key;
    db.exec(`CREATE TABLE IF NOT EXISTS ${q(key)} (_pos INTEGER PRIMARY KEY AUTOINCREMENT)`);
    const have = new Set(db.prepare(`PRAGMA table_info(${q(key)})`).all().map((c) => c.name));
    for (const c of defs[key].cols) if (!have.has(c)) db.exec(`ALTER TABLE ${q(key)} ADD COLUMN ${q(c)} TEXT NOT NULL DEFAULT ''`);
    db.exec(`CREATE INDEX IF NOT EXISTS ${q(key + '_id')} ON ${q(key)} (${q('id')})`);
  }

  const sheets = {};
  const makeSheet = (key) => {
    const cols = defs[key].cols;
    const t = q(key);
    const count = () => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    const posAt = (i) => { const r = db.prepare(`SELECT _pos FROM ${t} ORDER BY _pos LIMIT 1 OFFSET ?`).get(i); return r ? r._pos : null; };
    return {
      getName: () => defs[key].name,
      setName() { return this; },
      setFrozenRows() {},
      getLastRow: () => count() + 1,
      getLastColumn: () => cols.length,
      deleteRow: (r) => { const p = posAt(r - 2); if (p !== null) db.prepare(`DELETE FROM ${t} WHERE _pos = ?`).run(p); },
      getRange: (r, c, nr = 1, nc = 1) => {
        const names = cols.slice(c - 1, c - 1 + nc);
        const range = {
          setFontWeight() { return range; },
          setNumberFormat() { return range; },
          getValues() {
            const out = [];
            let row = r;
            if (row === 1) { out.push(names.slice()); row++; }
            const want = r + nr - row;
            if (want > 0) {
              const sel = names.length ? names.map(q).join(', ') : '_pos';
              const rows = db.prepare(`SELECT ${sel} FROM ${t} ORDER BY _pos LIMIT ? OFFSET ?`).all(want, row - 2);
              for (let i = 0; i < want; i++) {
                const o = rows[i] || {};
                out.push(names.map((n) => (o[n] === undefined || o[n] === null ? '' : o[n])));
              }
            }
            return out;
          },
          setValues(values) {
            const first = Math.max(r, 2);
            const pos = db.prepare(`SELECT _pos FROM ${t} ORDER BY _pos LIMIT ? OFFSET ?`)
              .all(values.length, first - 2).map((o) => o._pos);
            values.forEach((vals, i) => {
              const row = r + i;
              if (row === 1) return; // cabecera: las columnas ya existen en la tabla
              const set = names.slice(0, vals.length);
              const v = vals.slice(0, set.length).map(cell);
              const p = pos[row - first] ?? null;
              if (p !== null) {
                db.prepare(`UPDATE ${t} SET ${set.map((n) => q(n) + ' = ?').join(', ')} WHERE _pos = ?`).run(...v, p);
              } else {
                db.prepare(`INSERT INTO ${t} (${set.map(q).join(', ')}) VALUES (${set.map(() => '?').join(', ')})`).run(...v);
              }
            });
            return range;
          }
        };
        return range;
      }
    };
  };
  const sheet = (key) => sheets[key] || (sheets[key] = makeSheet(key));
  const ss = {
    getId: () => 'sqlite',
    getUrl: () => '',
    getSheetByName: (n) => (byName[n] ? sheet(byName[n]) : null),
    insertSheet: (n) => {
      if (!byName[n]) throw new Error('Pestaña desconocida: ' + n);
      return sheet(byName[n]);
    },
    getSheets: () => Object.keys(defs).map(sheet),
    deleteSheet() {}
  };
  ctx.SpreadsheetApp = { create: () => ss, openById: () => ss };

  /** Una petición = una transacción: si la acción falla, no queda nada a medias. */
  function post(body) {
    db.exec('BEGIN IMMEDIATE');
    let res;
    try {
      res = JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text);
    } catch (err) {
      db.exec('ROLLBACK');
      flushCache();
      throw err;
    }
    db.exec(res.ok ? 'COMMIT' : 'ROLLBACK');
    flushCache();
    return res;
  }

  function flushCache() {
    for (const [k, e] of cacheWrites) {
      if (e) db.prepare('INSERT INTO cache (key, value, exp) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, exp = excluded.exp').run(k, e.v, e.exp);
      else db.prepare('DELETE FROM cache WHERE key = ?').run(k);
    }
    cacheWrites.clear();
  }

  function setup() {
    db.exec('BEGIN IMMEDIATE');
    try { ctx.setup(); db.exec('COMMIT'); } catch (err) { db.exec('ROLLBACK'); throw err; }
  }

  return { post, setup, db, ctx, tables: Object.keys(defs), close: () => db.close() };
}

module.exports = { createRuntime, formatDate };
