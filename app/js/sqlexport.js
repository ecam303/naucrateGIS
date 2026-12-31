// SPDX-License-Identifier: GPL-3.0-or-later
// web3dgis, © 2026 Rosie Campbell. See LICENSE and CHANGELOG.md.
// A plain-SQLite local database (localdb.js, format 'sqlite') written out as a SQL script: CREATE TABLE + INSERT statements that can be run
// in PostgreSQL (psql -f file.sql) or SQLite (sqlite3 db < file.sql) without any connection from this viewer.
// Geometry is kept as WKT text (geom_wkt) with X / Y / Z for points; for PostGIS a ready-made block at the end (commented out) turns it into a
// geometry column. Links between tables become FOREIGN KEY constraints; parents are created and filled before their children.
const all = (db, sql, p = []) => { const st = db.prepare(sql); st.bind(p); const r = []; while (st.step()) r.push(st.getAsObject()); st.free(); return r; };

/** { text, tables: [{ name, rows }] } for flavour 'postgresql' or 'sqlite'. */
export function toSqlScript(SQL, bytes, flavour = 'postgresql', { epsg = null, note = '' } = {}) {
  const pg = flavour === 'postgresql', db = new SQL.Database(bytes);
  const names = all(db, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map(r => r.name);
  const links = names.includes('_links') ? all(db, 'SELECT * FROM _links') : [];
  const ident = (n) => pg ? `"${String(n).toLowerCase().replace(/"/g, '""')}"` : `"${String(n).replace(/"/g, '""')}"`;
  const lit = (v) => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? (Number.isFinite(v) ? String(v) : 'NULL') : `'${String(v).replace(/'/g, "''")}'`;
  // parents before children
  const order = [], seen = new Set(), parentOf = (t) => links.filter(l => l.table_name === t).map(l => l.parent_table);
  const visit = (t, stack = []) => { if (seen.has(t) || stack.includes(t)) return; for (const p of parentOf(t)) if (names.includes(p)) visit(p, [...stack, t]); seen.add(t); order.push(t); };
  names.filter(n => !n.startsWith('_')).forEach(n => visit(n)); names.filter(n => n.startsWith('_')).forEach(n => visit(n));
  const out = [`-- web3dgis local database as a ${pg ? 'PostgreSQL' : 'SQLite'} script, ${new Date().toISOString().slice(0, 10)}`, epsg ? `-- coordinates are in EPSG:${epsg}` : '-- coordinate system not recorded', note ? `-- ${note}` : '',
    '-- Records keep their uuid; links between tables are the <parent>_uuid columns. Geometry is in geom_wkt (WKT text), with geom_x / geom_y / geom_z for points.', ''].filter((x, i) => x !== '' || i > 3);
  out.push(pg ? 'BEGIN;' : 'PRAGMA foreign_keys = OFF;\nBEGIN TRANSACTION;', '');
  const report = [], geomTables = [];
  for (const t of order) {
    const cols = all(db, `PRAGMA table_info("${t.replace(/"/g, '""')}")`), fk = links.filter(l => l.table_name === t);
    const typeOf = (c) => {
      if (c.name === 'fid') return pg ? 'BIGINT' : 'INTEGER';
      if (c.name === 'uuid' || fk.some(l => l.column_name === c.name)) return pg ? 'UUID' : 'TEXT';
      const ty = String(c.type).toUpperCase();
      return ty.includes('INT') ? (pg ? 'BIGINT' : 'INTEGER') : ty.includes('REAL') || ty.includes('FLOA') || ty.includes('DOUB') ? (pg ? 'DOUBLE PRECISION' : 'REAL') : 'TEXT';
    };
    const defs = cols.map(c => `  ${ident(c.name)} ${typeOf(c)}${c.name === 'fid' ? ' PRIMARY KEY' : c.name === 'uuid' ? ' NOT NULL UNIQUE' : c.name === 'removed_from_source' ? ' NOT NULL DEFAULT 0' : ''}`);
    for (const l of fk) defs.push(`  FOREIGN KEY (${ident(l.column_name)}) REFERENCES ${ident(l.parent_table)} (${ident(l.parent_column || 'uuid')})`);
    out.push(`CREATE TABLE ${ident(t)} (\n${defs.join(',\n')}\n);`);
    const rows = all(db, `SELECT * FROM "${t.replace(/"/g, '""')}"${cols.some(c => c.name === 'fid') ? ' ORDER BY fid' : ''}`);
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      out.push(`INSERT INTO ${ident(t)} (${cols.map(c => ident(c.name)).join(', ')}) VALUES\n${chunk.map(r => `  (${cols.map(c => lit(r[c.name])).join(', ')})`).join(',\n')};`);
    }
    out.push('');
    if (cols.some(c => c.name === 'geom_wkt')) geomTables.push(t);
    report.push({ name: t, rows: rows.length });
  }
  out.push('COMMIT;');
  if (pg && geomTables.length) {
    out.push('', '-- Optional, with PostGIS installed (CREATE EXTENSION postgis;): turn the WKT text into real geometry columns.');
    for (const t of geomTables) out.push(`-- ALTER TABLE ${ident(t)} ADD COLUMN geom geometry;`, `-- UPDATE ${ident(t)} SET geom = ST_GeomFromText(geom_wkt${epsg ? `, ${epsg}` : ''}) WHERE geom_wkt IS NOT NULL;`);
  }
  db.close();
  return { text: out.join('\n') + '\n', tables: report };
}
