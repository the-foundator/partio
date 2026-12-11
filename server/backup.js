// Copias de la base de datos: una por hora (se guardan 48) y una por día (se guardan 90).
// VACUUM INTO crea un fichero SQLite completo y coherente sin parar el servidor.
// El contenedor "offsite" sube la carpeta de copias a la casa y a Cloudflare R2.
'use strict';
const fs = require('fs');
const path = require('path');

const KEEP_HOURLY = 48;
const KEEP_DAILY = 90;

function stamp(d = new Date()) {
  return d.toISOString().slice(0, 13).replace('T', '-'); // 2026-12-11-15 (UTC)
}

function snapshot(db, dir, now = new Date()) {
  fs.mkdirSync(path.join(dir, 'hourly'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'daily'), { recursive: true });
  const hourly = path.join(dir, 'hourly', `partio-${stamp(now)}.db`);
  const daily = path.join(dir, 'daily', `partio-${stamp(now).slice(0, 10)}.db`);
  for (const file of [hourly, daily]) {
    if (fs.existsSync(file)) continue;
    const tmp = file + '.tmp';
    fs.rmSync(tmp, { force: true });
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    fs.renameSync(tmp, file); // la copia solo aparece completa
  }
  prune(path.join(dir, 'hourly'), KEEP_HOURLY);
  prune(path.join(dir, 'daily'), KEEP_DAILY);
  return hourly;
}

function prune(dir, keep) {
  const files = fs.readdirSync(dir).filter((f) => /^partio-.*\.db$/.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.rmSync(path.join(dir, f));
}

module.exports = { snapshot, prune };
