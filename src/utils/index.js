// Small shared helpers: timestamps, canonical JSON, strict type checks.

const TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+06:00$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parse an official timestamp (always +06:00, whole seconds).
 *  Returns { epoch, y, mo, d, h, mi, s } in Dhaka wall-clock terms, or null. */
export function parseTs(v) {
  if (typeof v !== 'string') return null;
  const m = TS_RE.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || h > 23 || mi > 59 || s > 59 || d < 1) return null;
  const utc = Date.UTC(y, mo - 1, d, h, mi, s);
  const check = new Date(utc);
  if (check.getUTCDate() !== d || check.getUTCMonth() !== mo - 1) return null; // e.g. 31 Feb
  return { epoch: utc / 1000 - 6 * 3600, y, mo, d, h, mi, s, dayIndex: Math.floor(utc / 86400000) };
}

/** Parse YYYY-MM-DD -> day index (days since epoch), or null. */
export function parseDateDay(v) {
  if (typeof v !== 'string') return null;
  const m = DATE_RE.exec(v);
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number);
  const utc = Date.UTC(y, mo - 1, d);
  const c = new Date(utc);
  if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo - 1 || c.getUTCDate() !== d) return null;
  return Math.floor(utc / 86400000);
}

/** Deterministic JSON (sorted keys) used for payload comparison. */
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
}

export const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
export const isStr = (v) => typeof v === 'string';
export const isBool = (v) => typeof v === 'boolean';
export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Dotted-path lookup; undefined/null both mean "missing" and return null. */
export function getPath(obj, path) {
  let cur = obj;
  for (const part of path.split('.')) {
    if (!isObj(cur) || !(part in cur)) return null;
    cur = cur[part];
  }
  return cur === undefined ? null : cur;
}

/** Type-strict identity key: 1, true and "1" never collide. */
export const tkey = (v) => `${typeof v}:${typeof v === 'string' ? v : JSON.stringify(v)}`;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
