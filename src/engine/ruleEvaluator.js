// Condition semantics (Rule Language §1.3-§1.4). Strict JSON typing, no
// loose equality anywhere. Every leaf is exactly true or false.

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const jsonType = (v) => {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v; // 'number' | 'string' | 'boolean' | 'object'
};
const sameType = (a, b) => jsonType(a) === jsonType(b);
const scalarEq = (a, b) => sameType(a, b) && (typeof a !== 'object' || a === null) && a === b;
const norm = (s) => s.normalize('NFC').toLowerCase();

export function evalLeaf(op, fact, value) {
  if (op === 'is_missing') return fact === null || fact === undefined;
  if (fact === null || fact === undefined) return false; // includes neq / not_in
  switch (op) {
    case 'eq': return scalarEq(fact, value);
    case 'neq': return value !== null && value !== undefined && sameType(fact, value) && fact !== value;
    case 'gt': return isNum(fact) && isNum(value) && fact > value;
    case 'gte': return isNum(fact) && isNum(value) && fact >= value;
    case 'lt': return isNum(fact) && isNum(value) && fact < value;
    case 'lte': return isNum(fact) && isNum(value) && fact <= value;
    case 'in': return Array.isArray(value) && value.some((v) => scalarEq(fact, v));
    case 'not_in': return Array.isArray(value) && !value.some((v) => scalarEq(fact, v));
    case 'contains_any': {
      if (typeof fact !== 'string' || !Array.isArray(value)) return false;
      const f = norm(fact);
      return value.some((v) => typeof v === 'string' && f.includes(norm(v)));
    }
    default: return false;
  }
}

export function evaluate(cond, facts) {
  if (cond.all) return cond.all.every((c) => evaluate(c, facts));
  if (cond.any) return cond.any.some((c) => evaluate(c, facts));
  if (cond.not) return !evaluate(cond.not, facts);
  return evalLeaf(cond.op, facts.get(cond.fact), cond.value);
}

/** Every fact name a condition reads, in first-seen order. */
export function factsRead(cond, out = []) {
  if (cond.all) cond.all.forEach((c) => factsRead(c, out));
  else if (cond.any) cond.any.forEach((c) => factsRead(c, out));
  else if (cond.not) factsRead(cond.not, out);
  else if (!out.includes(cond.fact)) out.push(cond.fact);
  return out;
}
