#!/usr/bin/env node
// Herramientas de mantenimiento del servidor propio.
//
//   node server/tools.js export <carpeta>          CSV por pestaña + props.json (para volver a Google Sheets)
//   node server/tools.js import <carpeta> [--force] CSV descargados de la hoja "Partio datos" (un fichero por pestaña,
//                                                  con el nombre de la pestaña: Partes.csv, Facturas.csv...) y props.json
//   node server/tools.js counters                  muestra los contadores (facturas, presupuestos, partes)
//
// Usa la base de datos de DB_PATH (por defecto server/data/partio.db). Para el servidor antes de importar.
'use strict';
const fs = require('fs');
const path = require('path');
const { createRuntime } = require('./runtime');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'partio.db');

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const csvCell = (v) => (/[",\r\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));

function exportAll(dir, rt) {
  fs.mkdirSync(dir, { recursive: true });
  for (const key of rt.tables) {
    const { name, cols } = rt.ctx.SHEETS[key];
    const rows = rt.db.prepare(`SELECT * FROM "${key}" ORDER BY _pos`).all();
    const lines = [cols.map(csvCell).join(',')].concat(rows.map((r) => cols.map((c) => csvCell(r[c] ?? '')).join(',')));
    fs.writeFileSync(path.join(dir, name + '.csv'), lines.join('\r\n') + '\r\n');
    console.log(`${name}: ${rows.length} filas`);
  }
  const props = Object.fromEntries(rt.db.prepare('SELECT key, value FROM props').all().map((r) => [r.key, r.value]));
  fs.writeFileSync(path.join(dir, 'props.json'), JSON.stringify(props, null, 2));
  console.log('props.json: ' + Object.keys(props).join(', '));
}

function importAll(dir, rt, force) {
  const nonEmpty = rt.tables.filter((k) => rt.db.prepare(`SELECT COUNT(*) AS n FROM "${k}"`).get().n > 0 && k !== 'workers');
  if (nonEmpty.length && !force) throw new Error('La base de datos ya tiene datos (' + nonEmpty.join(', ') + '). Usa --force para reemplazarlos.');
  rt.db.exec('BEGIN IMMEDIATE');
  try {
    for (const key of rt.tables) {
      const { name, oldName, cols } = rt.ctx.SHEETS[key];
      const file = [name, oldName].filter(Boolean).map((n) => path.join(dir, n + '.csv')).find((f) => fs.existsSync(f));
      if (!file) { console.log(`${name}: sin fichero, se deja como está`); continue; }
      const [header, ...rows] = parseCsv(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
      const idx = cols.map((c) => header.indexOf(c));
      const missing = cols.filter((c, i) => idx[i] < 0);
      if (missing.length) console.log(`${name}: AVISO, columnas que no están en el CSV y quedan vacías: ${missing.join(', ')}`);
      rt.db.exec(`DELETE FROM "${key}"`);
      const ins = rt.db.prepare(`INSERT INTO "${key}" (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
      let n = 0;
      for (const r of rows) {
        if (!r.some((v) => v !== '')) continue;
        ins.run(...idx.map((i) => (i < 0 ? '' : r[i] ?? '')));
        n++;
      }
      console.log(`${name}: ${n} filas`);
    }
    const propsFile = path.join(dir, 'props.json');
    if (fs.existsSync(propsFile)) {
      const props = JSON.parse(fs.readFileSync(propsFile, 'utf8'));
      const set = rt.db.prepare('INSERT INTO props (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const [k, v] of Object.entries(props)) if (k !== 'SPREADSHEET_ID' && k !== 'HOLDED_API_KEY') set.run(k, String(v));
      console.log('props.json: ' + Object.keys(props).join(', '));
    }
    rt.db.exec('COMMIT');
  } catch (err) {
    rt.db.exec('ROLLBACK');
    throw err;
  }
}

function main(argv) {
  const [cmd, dir, flag] = argv;
  const rt = createRuntime({ dbPath: DB_PATH });
  rt.setup();
  try {
    if (cmd === 'export' && dir) exportAll(dir, rt);
    else if (cmd === 'import' && dir) importAll(dir, rt, flag === '--force');
    else if (cmd === 'counters') {
      for (const r of rt.db.prepare("SELECT key, value FROM props WHERE key LIKE 'NEXT_%' ORDER BY key").all()) console.log(`${r.key} = ${r.value}`);
    } else {
      console.log('Uso: node server/tools.js export <carpeta> | import <carpeta> [--force] | counters');
      process.exitCode = 1;
    }
  } finally {
    rt.close();
  }
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (err) { console.error(err.message); process.exitCode = 1; }
}

module.exports = { parseCsv, exportAll, importAll };
