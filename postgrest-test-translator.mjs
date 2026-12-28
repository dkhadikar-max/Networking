// Test-only: answers the PostgREST requests supabase-js makes from a real PostgreSQL pool, so a test can run
// the real server without Supabase. Used by test-connected-accounts.mjs; never loaded by the server.

import http from 'node:http';

class PgLike extends Error { constructor(status, code, message) { super(message); this.status = status; this.pgCode = code; } }
const NON_FILTER = new Set(['select', 'order', 'limit', 'offset', 'columns', 'on_conflict']);
export function makeTranslator(pool) {
  const log = [];           // every request the server makes: "METHOD table"
  const failNext = new Set(); // "METHOD table" entries answered with 500 while present
  const colCache = new Map();
  async function tableCols(table) {
    if (colCache.has(table)) return colCache.get(table);
    const r = await pool.query(`SELECT column_name, udt_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [table]);
    const v = r.rows.length ? new Map(r.rows.map(x => [x.column_name, x.udt_name])) : null; colCache.set(table, v); return v;
  }
  function cond(table, cols, args, col, notFlag, op, val) {
    if (!cols.has(col)) throw new PgLike(400, '42703', `column ${table}.${col} does not exist`);
    const udt = cols.get(col); const q = `"${col}"`; let sql;
    if (op === 'is') sql = `${q} IS ${val === 'null' ? 'NULL' : val === 'true' ? 'TRUE' : 'FALSE'}`;
    else if (op === 'in') { args.push(val.replace(/^\(|\)$/g, '').split(',').map(s => s.replace(/^"|"$/g, ''))); sql = `${q} = ANY($${args.length}::${udt}[])`; }
    else if (['eq', 'neq', 'gt', 'gte', 'lt', 'lte'].includes(op)) { args.push(val); sql = `${q} ${{ eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op]} $${args.length}::${udt}`; }
    else if (op === 'ilike') { args.push(val); sql = `${q} ILIKE $${args.length}`; }
    else if (op === 'ov') { args.push(val); sql = `${q} && $${args.length}::${udt}`; }
    else throw new PgLike(400, 'PGRST100', `unsupported operator ${op}`);
    return notFlag ? `NOT (${sql})` : sql;
  }
  function splitTop(s) { const out = []; let depth = 0, cur = ''; for (const ch of s) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch; } if (cur) out.push(cur); return out; }
  function orItem(table, cols, args, item) {
    const g = /^and\((.*)\)$/.exec(item);
    if (g) return '(' + splitTop(g[1]).map(c => orItem(table, cols, args, c)).join(' AND ') + ')';
    const m = /^([a-z_0-9]+)\.(not\.)?([a-z]+)\.(.*)$/.exec(item); if (!m) throw new PgLike(400, 'PGRST100', `bad or() condition ${item}`);
    return cond(table, cols, args, m[1], !!m[2], m[3], m[4]);
  }
  function where(table, cols, params, args) {
    const parts = [];
    for (const [k, v] of params) {
      if (NON_FILTER.has(k)) continue;
      if (k === 'or') { parts.push('(' + splitTop(v.replace(/^\(|\)$/g, '')).map(c => orItem(table, cols, args, c)).join(' OR ') + ')'); continue; }
      const m = /^(not\.)?([a-z]+)\.(.*)$/.exec(v); if (!m) throw new PgLike(400, 'PGRST100', `bad filter ${k}=${v}`);
      parts.push(cond(table, cols, args, k, !!m[1], m[2], m[3]));
    }
    return parts.length ? 'WHERE ' + parts.join(' AND ') : '';
  }
  function orderBy(cols, params) {
    const o = params.get('order'); if (!o) return '';
    return 'ORDER BY ' + o.split(',').map(s => { const [c, d] = s.split('.'); if (!cols.has(c)) throw new PgLike(400, '42703', `column ${c} does not exist`); return `"${c}" ${d === 'desc' ? 'DESC' : 'ASC'}`; }).join(', ');
  }
  function pick(row, sel, cols, table) {
    if (!sel || sel === '*' || sel.includes('(')) return row;
    const out = {}; for (const c of sel.split(',').map(s => s.trim()).filter(Boolean)) { if (!cols.has(c)) throw new PgLike(400, '42703', `column ${table}.${c} does not exist`); out[c] = row[c]; }
    return out;
  }
  // alias:users!<table>_<column>_fkey(columns): the joined row, or null (a LEFT JOIN, like PostgREST).
  function embeds(table, sel) {
    let out = '';
    for (const [, alias, target, col, list] of (sel || '').matchAll(new RegExp(`(\\w+):(\\w+)!${table}_(\\w+)_fkey\\(([^)]*)\\)`, 'g')))
      out += ` || jsonb_build_object('${alias}', (SELECT to_jsonb(a) FROM (SELECT ${list.split(',').map(c => `"${c.trim()}"`).join(', ')} FROM "${target}" u WHERE u.id = t."${col}") a))`;
    return out;
  }
  const server = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c));
    req.on('end', async () => {
      const url = new URL(req.url, 'http://mock'); const table = url.pathname.replace(/^\/rest\/v1\//, '');
      const raw = Buffer.concat(chunks).toString('utf8'); let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
      const wantObject = (req.headers.accept || '').includes('vnd.pgrst.object+json'); const prefer = req.headers.prefer || '';
      const send = (status, payload, extra = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...extra }); res.end(payload === undefined ? undefined : JSON.stringify(payload)); };
      const err = (status, code, message) => send(status, { code, message, details: null, hint: null });
      const objectOr406 = list => list.length === 1 ? send(200, list[0]) : err(406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned');
      log.push(`${req.method} ${table}`);
      if (failNext.has(`${req.method} ${table}`)) return err(500, 'XX000', 'injected test failure');
      try {
        const rpc = /^rpc\/(\w+)$/.exec(table);
        if (rpc) {
          const exists = await pool.query('SELECT 1 FROM pg_proc WHERE proname = $1', [rpc[1]]);
          if (!exists.rows.length) return err(404, 'PGRST202', `Could not find the function public.${rpc[1]}`);
          const names = Object.keys(body || {});
          const r = await pool.query(`SELECT ${rpc[1]}(${names.map((k, n) => `${k} := $${n + 1}`).join(', ')}) AS r`, names.map(k => body[k]));
          return send(200, r.rows[0].r);
        }
        const cols = await tableCols(table);
        if (!cols) return err(404, 'PGRST205', `Could not find the table 'public.${table}' in the schema cache`);
        const known = o => { for (const c of Object.keys(o)) if (!cols.has(c)) throw new PgLike(400, 'PGRST204', `Could not find the '${c}' column of '${table}' in the schema cache`); };
        const cast = (c, v) => cols.get(c) === 'jsonb' && v !== null ? JSON.stringify(v) : v;
        const ph = (k, n) => `$${n}${cols.get(k) === 'jsonb' ? '::jsonb' : ''}`;
        const args = [];
        if (req.method === 'GET' || req.method === 'HEAD') {
          const w = where(table, cols, url.searchParams, args);
          const lim = `LIMIT ${Math.min(1000, parseInt(url.searchParams.get('limit') || '1000', 10))} OFFSET ${parseInt(url.searchParams.get('offset') || '0', 10)}`;
          const rows = (await pool.query(`SELECT to_jsonb(t)${embeds(table, url.searchParams.get('select'))} AS r FROM "${table}" t ${w} ${orderBy(cols, url.searchParams)} ${lim}`, args)).rows.map(r => pick(r.r, url.searchParams.get('select'), cols, table));
          const n = /count=exact/.test(prefer) ? Number((await pool.query(`SELECT count(*) c FROM "${table}" t ${w}`, args)).rows[0].c) : rows.length;
          if (wantObject) return objectOr406(rows);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Range': `*/${n}` });
          return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(rows));
        }
        if (req.method === 'POST') {
          const list = Array.isArray(body) ? body : [body]; list.forEach(known);
          const keys = Object.keys(list[0]);
          const values = list.map(row => `(${keys.map(k => { args.push(cast(k, row[k])); return ph(k, args.length); }).join(',')})`).join(',');
          const target = url.searchParams.get('on_conflict'); let conflict = '';
          if (target && /ignore-duplicates/.test(prefer)) conflict = `ON CONFLICT (${target}) DO NOTHING`;
          else if (target && /merge-duplicates/.test(prefer)) conflict = `ON CONFLICT (${target}) DO UPDATE SET ${keys.map(k => `"${k}" = EXCLUDED."${k}"`).join(', ')}`;
          const rows = (await pool.query(`INSERT INTO "${table}" (${keys.map(k => `"${k}"`).join(',')}) VALUES ${values} ${conflict} RETURNING to_jsonb("${table}") AS r`, args)).rows.map(r => r.r);
          return /return=representation/.test(prefer) ? (wantObject ? objectOr406(rows) : send(201, rows)) : send(201, undefined);
        }
        if (req.method === 'PATCH') {
          known(body);
          const sets = Object.entries(body).map(([k, v]) => { args.push(cast(k, v)); return `"${k}" = ${ph(k, args.length)}`; });
          const rows = (await pool.query(`UPDATE "${table}" SET ${sets.join(', ')} ${where(table, cols, url.searchParams, args)} RETURNING to_jsonb("${table}") AS r`, args)).rows.map(r => r.r);
          if (/return=representation/.test(prefer)) return wantObject ? objectOr406(rows) : send(200, rows);
          return send(204);
        }
        if (req.method === 'DELETE') { const r = await pool.query(`DELETE FROM "${table}" ${where(table, cols, url.searchParams, args)} RETURNING *`, args); return /representation/.test(prefer) ? send(200, r.rows) : send(204); }
        send(405);
      } catch (e) {
        if (e instanceof PgLike) return err(e.status, e.pgCode, e.message);
        err(e.code === '23505' ? 409 : 400, e.code || 'XX000', e.message);
      }
    });
  });
  return { server, log, failNext };
}
