// Historical features (Rule Language §1.6).
// History = every valid, non-duplicate event already processed tonight, in seq
// order, whatever decision it got. Each item is the event payload plus `_t`
// (epoch seconds of ts). Windows are inclusive: ts in [t - W*60, t].
import { FEATURES, KEY_PATHS } from './keywordRegistry.js';
import { getPath, isInt, tkey } from '../utils/index.js';

const FILTERS = {
  failed: (e) => e.success === false,
  success: (e) => e.success === true,
  big10000: (e) => isInt(e.amount) && e.amount >= 10000,
  small100: (e) => isInt(e.amount) && e.amount <= 100,
  newPayee: (e) => getPath(e, 'counterparty.first_seen') === null,
};

export function computeFeature(name, ev, history) {
  const spec = FEATURES[name];
  if (!spec) return null;
  const kpath = KEY_PATHS[spec.key];
  const kv = getPath(ev, kpath);
  if (kv === null) return null; // current event has no value at the key -> missing
  const kk = tkey(kv);
  const t = ev._t;
  const lo = spec.window === null ? null : t - spec.window * 60;
  const flt = spec.filter ? FILTERS[spec.filter] : null;

  const cands = [];
  for (const h of history) {
    if (!spec.types.includes(h.type)) continue;
    const hv = getPath(h, kpath);
    if (hv === null || tkey(hv) !== kk) continue; // a past event with no key never counts
    if (lo !== null && (h._t < lo || h._t > t)) continue;
    if (flt && !flt(h)) continue;
    cands.push(h);
  }
  if (spec.inc && spec.types.includes(ev.type) && (!flt || flt(ev))) cands.push(ev);

  switch (spec.kind) {
    case 'count': return cands.length;
    case 'sum': return cands.reduce((s, h) => (isInt(h.amount) ? s + h.amount : s), 0);
    case 'max': {
      const vals = cands.filter((h) => isInt(h.amount)).map((h) => h.amount);
      return vals.length ? Math.max(...vals) : null;
    }
    case 'distinct': {
      const set = new Set();
      for (const h of cands) {
        const v = getPath(h, spec.field);
        if (v !== null) set.add(tkey(v));
      }
      return set.size;
    }
    case 'last': return cands.length ? getPath(cands[cands.length - 1], spec.field) : null;
    case 'since': return cands.length ? Math.floor((t - cands[cands.length - 1]._t) / 60) : null;
    default: return null;
  }
}
