// One comparison leaf of a spoken rule -> { fact, op, value }.
//
// Input is lower-cased text where the outer parser already replaced:
//   qsN  quoted value N (exact original text in ctx.quotes)
//   lsN  value list N  (ctx.lists[N] = { op, items })
//   prN  parenthesised text N (ctx.parens)
//   kout / ktrmfs / klogtr  the kind lists "transfers, MFS cash-outs, card
//        payments or bill payments" / "transfers or MFS cash-outs" / "logins or transfers"
//   or_more, or_less, ...   "X or more" style boundaries
//   is_missing             "is missing or null"
//
// Facts are found by meaning: for history features we extract the dimensions
// the desk must say (what is measured, which event kinds, shared key, window,
// whether this event counts, filters) and look the combination up in the
// official registry. A combination the table does not define (e.g. a window
// it does not list) compiles to an "undefined.*" fact, which reads missing,
// as Rule Language §1.6 item 5 requires.
import { AGE_BANDS, ENTRY_MODES, RAILS, SEGMENTS, VERDICTS } from '../constants/index.js';
import { FEATURES, OUT } from './keywordRegistry.js';
import { CompileError } from './compileError.js';

const fail = (m) => { throw new CompileError(m); };

const TYPE_WORDS = [
  [/^(?:an? )?mfs cash[- ]?outs?$|^(?:an? )?cash[- ]?outs?$/, 'MFS_CASHOUT'],
  [/^(?:an? )?card payments?$/, 'CARD_TXN'],
  [/^(?:an? )?bill payments?$/, 'BILL_PAY'],
  [/^(?:an? )?transfers?$/, 'TRANSFER'],
  [/^(?:an? )?log ?ins?$/, 'LOGIN'],
  [/^(?:an? )?sim swaps?$/, 'SIM_SWAP'],
  [/^(?:an? )?device changes?$/, 'DEVICE_CHANGE'],
  [/^(?:an? )?password resets?$/, 'PASSWORD_RESET'],
  [/^(?:an? )?beneficiary adds?$/, 'BENEFICIARY_ADD'],
  [/^(?:an? )?salary credits?$/, 'SALARY_CREDIT'],
  [/^(?:an? )?incoming remittances?$/, 'REMITTANCE_IN'],
  [/^(?:an? )?analyst verdicts?$/, 'ANALYST_VERDICT'],
];
const ENUM_WORDS = [
  'npsb', 'beftn', 'rtgs', 'internal', 'student', 'salaried', 'business', 'elderly', 'expat_family',
  'expat family', 'general', '18-25', '26-35', '36-45', '46-59', '60\\+', 'online', 'pos', 'fraud', 'legit',
  '(?:an? )?mfs cash[- ]?outs?', '(?:an? )?card payments?', '(?:an? )?bill payments?', '(?:an? )?transfers?',
  '(?:an? )?log ?ins?', '(?:an? )?sim swaps?', '(?:an? )?device changes?', '(?:an? )?password resets?',
  '(?:an? )?beneficiary adds?', '(?:an? )?salary credits?', '(?:an? )?incoming remittances?',
  ...[...RAILS, ...SEGMENTS, ...ENTRY_MODES, ...VERDICTS].map((x) => x.toLowerCase()),
];
export const LIST_ITEM_RE = `qs\\d+|the number -?\\d+|the string qs\\d+|-?\\d+|true|false|null|${ENUM_WORDS.join('|')}`;

// ------------------------------------------------------------ values ------
function enumFor(fact, word) {
  const w = word.replace(/^the (?:number|string) /, '').trim();
  const up = w.toUpperCase().replace(/ /g, '_');
  if (fact === 'event.rail' && RAILS.includes(up)) return up;
  if (fact === 'event.customer.segment' && SEGMENTS.includes(up)) return up;
  if (fact === 'event.customer.age_band' && AGE_BANDS.includes(w)) return w;
  if (fact === 'event.entry_mode' && ENTRY_MODES.includes(up)) return up;
  if (fact === 'event.verdict' && VERDICTS.includes(up)) return up;
  if (fact === 'event.type') {
    for (const [re, t] of TYPE_WORDS) if (re.test(w)) return t;
  }
  return undefined;
}

function toValue(tok, fact, ctx) {
  let m;
  if ((m = /^the string qs(\d+)$/.exec(tok))) return ctx.quotes[+m[1]];
  if ((m = /^qs(\d+)$/.exec(tok))) return ctx.quotes[+m[1]];
  if ((m = /^(?:the number )?(-?\d+)$/.exec(tok))) return Number(m[1]);
  if (tok === 'true') return true;
  if (tok === 'false') return false;
  if (tok === 'null') return null;
  const e = enumFor(fact, tok);
  if (e !== undefined) return e;
  fail(`cannot read value "${tok}" for ${fact}`);
  return undefined;
}

// --------------------------------------------------------- dimensions -----
function kindsOf(t) {
  const kinds = new Set();
  if (/\bkout\b|outgoing payments?|outgoing (?:transactions|money movements)/.test(t)) OUT.forEach((k) => kinds.add(k));
  if (/\bktrmfs\b/.test(t)) { kinds.add('TRANSFER'); kinds.add('MFS_CASHOUT'); }
  if (/\bklogtr\b/.test(t)) { kinds.add('TRANSFER'); kinds.add('LOGIN'); }
  if (kinds.size) return kinds;
  if (/\bcard (?:payments?|transactions?|charges?|purchases?)\b|\bpayments? (?:with|on|using) (?:the|this|that) (?:same )?card\b|\bcharges? on (?:the|this) card\b/.test(t)) kinds.add('CARD_TXN');
  if (/\bbill payments?\b|\bbills? paid\b|\bpaid (?:a )?bills?\b/.test(t)) kinds.add('BILL_PAY');
  if (/\bcash[- ]?outs?\b|\bcashed out\b|\bmfs\b/.test(t)) kinds.add('MFS_CASHOUT');
  if (/\btransfers?\b|\btransferred\b/.test(t)) kinds.add('TRANSFER');
  if (/\blog ?ins?\b|\blogged in\b|\blog-?ins?\b|\bsign(?:ed)? ?ins?\b/.test(t)) kinds.add('LOGIN');
  if (/\bsim\b/.test(t)) kinds.add('SIM_SWAP');
  if (/\bdevice changes?\b|\bchanged (?:their |the |his |her )?devices?\b|\bmoved (?:the|their) account to a new device\b|\bswitched devices?\b|\bnew device\b/.test(t)) kinds.add('DEVICE_CHANGE');
  if (/\bpassword\b/.test(t)) kinds.add('PASSWORD_RESET');
  return kinds;
}

function keyOf(t) {
  if (/\b(?:same|this|that|the) device\b|\bdevice'?s?\b.*\bused\b/.test(t)) return 'device';
  if (/\b(?:same|this|that|the) card\b/.test(t)) return 'card';
  if (/\bpayee|recipient|receiving account|beneficiary account\b/.test(t)) return 'payee';
  if (/\b(?:same|this|that|the|their|customer's) account\b|\bfrom the account\b/.test(t)) return 'account';
  if (/\bcustomer\b|\bthey\b|\btheir\b/.test(t)) return 'customer';
  return null;
}

const INC_RE = /\binclud(?:ing|es|e) (?:this|the current)(?: one| event| payment| transaction| transfer| cash[- ]?out)?\b|\b(?:this|the current) (?:one|event|payment|transaction|transfer|cash[- ]?out|card payment) (?:also )?(?:counts?|included|is counted|is included)\b|\bcounting (?:this|the current) one\b|\bplus (?:this|the current) one\b|\balong with (?:this|the current) one\b|\bthis one included\b|\bas well as this one\b/;
const WINDOW_RE = /\b(?:in|during|over|across|within)? ?the (?:last |past |previous |preceding )?(\d+) minutes?(?: window)?(?: (?:before|prior to|leading up to|preceding|up to) (?:this|the current|it|now)(?: one| event| payment| transaction| transfer| card payment| cash[- ]?out| login| bill payment)?)?\b|\bin the (?:last|past|previous) (\d+) minutes?\b/;

function featureDims(t) {
  const d = { kinds: kindsOf(t), key: keyOf(t), window: null, inc: INC_RE.test(t), filter: null, field: null, kind: null };
  const w = WINDOW_RE.exec(t);
  if (w) d.window = Number(w[1] || w[2]);
  if (/\b(?:failed|unsuccessful|did not succeed|didn't succeed|wrong password)\b|\bfailed to log ?in\b/.test(t)) d.filter = 'failed';
  else if (/\bsuccessful(?:ly)?\b|\bsucceeded\b/.test(t)) d.filter = 'success';
  else if (/\b10000\b/.test(t) && d.kinds.has('TRANSFER') && d.kinds.has('MFS_CASHOUT')) d.filter = 'big10000';
  else if (/\b100\b/.test(t) && d.kinds.has('CARD_TXN') && d.kinds.size === 1 && /(?:at most|no more than|or_less|small)/.test(t)) d.filter = 'small100';
  else if (/never paid|new payees?|not paid before|first[- ]time payees?|payees? (?:it|they|the customer) had never paid/.test(t) && d.kinds.has('TRANSFER')) d.filter = 'newPayee';

  if (/\bminutes?\b.*\b(?:ago|since|passed)\b|\b(?:ago|since)\b.*\bminutes?\b|how long/.test(t) && !w) d.kind = 'since';
  else if (/\b(?:largest|biggest|highest|maximum|max|single largest|single biggest)\b/.test(t)) d.kind = 'max';
  else if (/\b(?:different|distinct|separate|unique)\b/.test(t)) d.kind = 'distinct';
  else if (/\b(?:total|sum|combined|added up|altogether|in all|summed)\b/.test(t)) d.kind = 'sum';
  else if (/\b(?:latest|last|most recent|previous|newest)\b/.test(t) && /\b(?:memo|note|method|device id|new device)\b/.test(t)) d.kind = 'last';
  else if (w || /\bnumber of\b|\btimes\b|\bhow many\b|\bcount\b/.test(t)) d.kind = 'count';

  if (d.kind === 'distinct') {
    if (/\bagents?\b/.test(t)) { d.field = 'agent_id'; d.kinds = new Set(['MFS_CASHOUT']); }
    else if (/\bdevices?\b/.test(t) && !/\b(?:same|this|that) device\b/.test(t)) d.field = 'device_id';
    else if (/\b(?:customers|people|persons|users|customer ids)\b/.test(t)) d.field = 'customer.id';
    else if (/\b(?:accounts|senders|sending accounts|payers|paying accounts|source accounts)\b/.test(t)) d.field = 'account_id';
    if (d.field === 'account_id') d.key = 'payee';
    if (d.field === 'device_id') d.kinds = new Set(['LOGIN']);
  }
  if (d.kind === 'last') {
    if (/\bmemo|note\b/.test(t)) d.field = 'memo';
    else if (/\bmethod\b|\bhow\b.*\breset\b/.test(t)) { d.field = 'method'; d.kinds = new Set(['PASSWORD_RESET']); }
    else if (/\bdevice\b/.test(t)) { d.field = 'new_device_id'; d.kinds = new Set(['DEVICE_CHANGE']); }
  }
  if (d.kind === 'since' && d.kinds.has('LOGIN') && !d.filter) d.filter = 'success';
  // MFS cash-outs are said per account or per customer; card features are per card.
  return d;
}

const setEq = (a, b) => a.size === b.length && b.every((x) => a.has(x));

function matchFeature(d) {
  if (!d.kind || d.kinds.size === 0) return null;
  let cands = Object.entries(FEATURES).filter(([, f]) => f.kind === d.kind
    && setEq(d.kinds, f.types)
    && (f.filter || null) === (d.filter || null)
    && (f.window === null || f.window === d.window)
    && (d.field === null || f.field === null || f.field === d.field));
  if (d.kind !== 'since' && d.kind !== 'last') cands = cands.filter(([, f]) => f.window === d.window);
  if (cands.length > 1 && d.key) {
    const byKey = cands.filter(([, f]) => f.key === d.key);
    if (byKey.length) cands = byKey;
  }
  if (cands.length > 1) {
    const byInc = cands.filter(([, f]) => f.inc === d.inc);
    if (byInc.length) cands = byInc;
  }
  if (cands.length === 1) return cands[0][0];
  if (cands.length === 0) {
    // A history measure the table does not define (other window, other kind): reads missing.
    return `undefined.${d.kind}_${[...d.kinds].sort().join('_').toLowerCase()}_${d.window ?? 'nowindow'}m`;
  }
  fail(`ambiguous feature: ${cands.map((c) => c[0]).join(', ')}`);
  return null;
}

// ----------------------------------------------------------- facts --------
const EVENT_FIELD_RULES = [
  [/\bage band\b|\baged\b|\bage group\b/, 'event.customer.age_band'],
  [/\bsegment\b/, 'event.customer.segment'],
  [/\baccount (?:was )?opened\b|\baccount age\b|\baccount is \S+ days old\b|\bdays since (?:the|their) account was opened\b|\baccount has been open\b/, 'event.customer.account_age_days'],
  [/\blast active\b|\binactive\b|\bdays since (?:the customer|they) (?:was|were) last active\b|\blast activity\b/, 'event.customer.last_active_days'],
  [/\baverage monthly\b|\bmonthly average\b/, 'event.customer.avg_monthly_out'],
  [/\b(?:usual|home) (?:city|district|place|area|geo)\b/, 'event.customer.home_geo'],
  [/\bcustomer(?:'s)? (?:id|identifier)\b|\bthe customer is qs/, 'event.customer.id'],
  [/\bmerchant'?s? (?:category|kind)\b|\bwhat the merchant sells\b|\bmerchant sells\b|\bmerchant category\b/, 'event.merchant.category'],
  [/\bmerchant'?s? country\b|\bmerchant is (?:based|located)\b|\bcountry of the merchant\b|\bmerchant country\b/, 'event.merchant.country'],
  [/\bmerchant\b/, 'event.merchant.id'],
  [/\bentry mode\b|\bhow the card was used\b/, 'event.entry_mode'],
  [/\bkind of bill\b|\bbill(?:er)? (?:category|kind|type)\b|\btype of bill\b/, 'event.biller_category'],
  [/\bsource country\b|\bremittance (?:came|comes|is) from\b|\bcountry (?:the )?remittance\b|\bwhere the remittance\b/, 'event.source_country'],
  [/\bwho paid the salary\b|\bsalary (?:source|payer)\b|\bsalary (?:was|is) paid by\b|\bemployer\b/, 'event.source'],
  [/\bpayee'?s? bank\b|\bbank of the payee\b|\bpayee banks with\b/, 'event.counterparty.bank'],
  [/\bpayee'?s? name\b|\bname of the payee\b|\bpayee is (?:called|named)\b/, 'event.counterparty.name'],
  [/\bpayee'?s? account\b|\bpayee account\b|\baccount of the payee\b|\bthe payee is qs/, 'event.counterparty.account_id'],
  [/\bfirst[- ]seen date\b|\bdate (?:the customer|they) first paid\b/, 'event.counterparty.first_seen'],
  [/\bbeneficiary'?s? bank\b/, 'event.beneficiary.bank'],
  [/\bbeneficiary'?s? name\b/, 'event.beneficiary.name'],
  [/\bbeneficiary'?s? account\b|\baccount (?:added|saved) as (?:a )?(?:beneficiary|payee)\b/, 'event.beneficiary.account_id'],
  [/\bagent\b/, 'event.agent_id'],
  [/\bcard (?:id|used|number)\b|\bthe card is qs/, 'event.card_id'],
  [/\bold device\b|\bdevice before the change\b/, 'event.old_device_id'],
  [/\bnew device\b|\bdevice after the change\b/, 'event.new_device_id'],
  [/\bdevice\b/, 'event.device_id'],
  [/\brail\b/, 'event.rail'],
  [/\bmemo\b|\bnote\b/, 'event.memo'],
  [/\b(?:reset )?method\b|\bhow the password was reset\b/, 'event.method'],
  [/\bverdict\b/, 'event.verdict'],
  [/\breferenced seq\b|\bref(?:erence)? seq\b/, 'event.ref_seq'],
  [/\b(?:place|city|district|location|geo)\b|\bmade (?:in|from)\b|\bhappened in\b/, 'event.geo'],
  [/\bevent type\b|\btype of (?:the )?event\b|\bkind of event\b/, 'event.type'],
  [/\bamount\b|\btaka\b/, 'event.amount'],
  [/\baccount\b/, 'event.account_id'],
];

function builtinFact(t) {
  if (/\bbeneficiar|\badded (?:this|the) payee\b|\bsaved (?:this|the) payee\b/.test(t) && /\bminutes?\b/.test(t)) return 'counterparty.mins_since_beneficiary_add';
  if (/\bfirst paid\b|\bfirst (?:sent money|payment) to\b/.test(t) && /\bdays?\b/.test(t)) return 'counterparty.first_seen_days';
  if (/\bconfirmed\b/.test(t) && /\bfraud/.test(t)) return 'counterparty.confirmed_fraud';
  if (/\bpercent|%|percentage\b/.test(t) && /\bmonthly\b|\baverage\b/.test(t)) return 'txn.amount_pct_of_monthly_avg';
  if (/\bbalance\b|\bcould still spend\b|\bavailable\b/.test(t)) return 'account.balance';
  if (/\bhour\b|\bo'?clock\b/.test(t)) return 'txn.hour';
  return null;
}

function identifyFact(t) {
  const b = builtinFact(t);
  if (b) return b;
  const d = featureDims(t);
  if (d.kind && d.kinds.size) {
    // "the amount is ..." on a transfer is an event field, not a feature:
    // a feature needs a measure word or a window.
    const f = matchFeature(d);
    if (f) return f;
  }
  for (const [re, fact] of EVENT_FIELD_RULES) if (re.test(t)) return fact;
  return null;
}

// -------------------------------------------------------- comparators -----
const UNIT = '(?:\\s+(?:taka|tk|minutes?|mins?|times|days?|percent|%|hours?|payments?|transfers?|logins?|cash[- ]?outs?|attempts?))?(?:\\s+ago)?';
const NUM = '(the number -?\\d+|-?\\d+)';
const CMP = [
  [new RegExp(`${NUM}${UNIT}\\s+or_(?:more|greater|higher|above|later)\\b`), 'gte'],
  [new RegExp(`${NUM}${UNIT}\\s+or_(?:less|fewer|lower|below|earlier)\\b`), 'lte'],
  [new RegExp(`\\bat least ${NUM}`), 'gte'],
  [new RegExp(`\\b(?:no more than|not more than|at most) ${NUM}`), 'lte'],
  [new RegExp(`\\bmore than ${NUM}`), 'gt'],
  [new RegExp(`\\b(?:less|fewer) than ${NUM}`), 'lt'],
];
const NEQ_RE = /\b(?:is not equal to|is something other than|does not equal|is different from|differs from)\s+(the string qs\d+|the number -?\d+|qs\d+|-?\d+|true|false|null|[a-z0-9_+\- ]+?)\s*$/;
const EQ_RE = /\b(?:is equal to|equals|is exactly|is|was|are|were|equal to)\s+(the string qs\d+|the number -?\d+|qs\d+|-?\d+|true|false|null)\b/;

function stripFilters(t) {
  // fixed thresholds that are part of a feature's definition, not the comparison
  let s = t;
  if (/\bktrmfs\b/.test(s) || (/\btransfers?\b/.test(s) && /\bcash[- ]?outs?\b/.test(s))) {
    s = s.replace(/\b(?:each |that are |which are )?(?:of|with an amount of|whose amount (?:is|was)|worth|for|amounting to)?\s*(?:at least )?10000(?: taka)?(?: or_more)?(?: each)?\b/, ' ');
  }
  if (/\bcard\b/.test(s)) {
    s = s.replace(/\b(?:each |that are |which are )?(?:of|with an amount of|whose amount (?:is|was)|worth|for)?\s*(?:at most |no more than )100(?: taka)?(?: each)?\b|\b(?:of|whose amount (?:is|was)|worth|for)\s+100(?: taka)? or_less(?: each)?\b/, ' ');
  }
  return s;
}

export function parseLeaf(raw, ctx) {
  const parenFree = raw.replace(/\bpr\d+\b/g, ' ');
  const full = raw.replace(/\bpr(\d+)\b/g, (_, n) => ` ${ctx.parens[+n]} `).replace(/\s+/g, ' ').trim();

  // ---- lists: in / not_in / contains_any
  const lm = /\bls(\d+)\b/.exec(raw);
  if (lm) {
    const L = ctx.lists[+lm[1]];
    const subject = full.replace(/\bls\d+\b/, ' ');
    const fact = identifyFact(subject) || implicitSubjectFact(subject) || undef(subject);
    return { fact, op: L.op, value: L.items.map((it) => toValue(it, fact, ctx)) };
  }
  if (/\bis_missing\b/.test(raw)) {
    const subject = full.replace(/\bis_missing\b/, ' ');
    return { fact: identifyFact(subject) || undef(subject), op: 'is_missing', value: null };
  }

  // ---- neq
  const nm = NEQ_RE.exec(parenFree);
  if (nm) {
    const subject = full.replace(NEQ_RE, ' ');
    const fact = identifyFact(subject) || undef(subject);
    return { fact, op: 'neq', value: toValue(nm[1].trim(), fact, ctx) };
  }

  // ---- implicit / enum leaves (must precede numeric: "aged 60 or more" is "60+")
  const imp = implicitLeaf(full, ctx);
  if (imp) return imp;

  // ---- numeric comparisons (window phrase and fixed filters removed first)
  const winFree = stripFilters(parenFree.replace(WINDOW_RE, ' '));
  for (const [re, op] of CMP) {
    const m = re.exec(winFree);
    if (m) {
      const fact = identifyFact(full) || undef(full);
      return { fact, op, value: toValue(m[1], fact, ctx) };
    }
  }

  // ---- equality
  const em = EQ_RE.exec(winFree);
  if (em) {
    const fact = identifyFact(full.replace(EQ_RE, ' ')) || undef(full);
    return { fact, op: 'eq', value: toValue(em[1], fact, ctx) };
  }
  // "the rail is rtgs" / "the segment is elderly" (unquoted published enum)
  const en = /\b(?:is|was|equals|is equal to)\s+([a-z0-9_+\- ]+?)\s*$/.exec(winFree);
  if (en) {
    const fact = identifyFact(full.replace(en[0], ' '));
    if (fact) {
      const v = enumFor(fact, en[1]);
      if (v !== undefined) return { fact, op: 'eq', value: v };
    }
  }
  fail(`cannot read condition: "${raw}"`);
  return null;
}

function undef(t) {
  const slug = t.replace(/\b(?:qs|ls|pr)\d+\b/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
  return `undefined.${slug || 'fact'}`;
}

function implicitSubjectFact(t) {
  if (/\b(?:it|this|the event|this event|the payment)\b.*\b(?:is|was)\b/.test(t) || /\bevent type\b/.test(t)) return 'event.type';
  return null;
}

/** Leaves said without an explicit comparator: booleans and plain-word enums. */
function implicitLeaf(t, ctx) {
  const neg = /\bnot\b|\bisn't\b|\bwasn't\b/.test(t);
  // explicit "is true/false" handled by EQ_RE; here only implicit forms
  if (/\b(?:is|equals|is equal to) (?:true|false|null)\b/.test(t)) return null;
  if (/\bnever (?:paid|sent money to|transferred to)\b|\bnew payee\b|\bnot paid (?:them|this payee|that payee|the payee)? ?before\b|\bfirst[- ]time payee\b/.test(t)
    && !/\b(?:days?|minutes?)\b/.test(t)) {
    return { fact: 'counterparty.is_new', op: 'eq', value: true };
  }
  if (/\b(?:has|have|had) (?:already )?paid (?:this payee |that payee |the payee |them )?before\b|\bknown payee\b|\bexisting payee\b/.test(t)
    && !/\b(?:days?|minutes?)\b/.test(t)) {
    return { fact: 'counterparty.is_new', op: 'eq', value: false };
  }
  if (/\bconfirmed\b/.test(t) && /\bfraud/.test(t) && !/\b\d+\b/.test(t)) {
    return { fact: 'counterparty.confirmed_fraud', op: 'eq', value: !neg };
  }
  if (/\b(?:home|usual) (?:city|district|place|area)\b/.test(t) && !/\bqs\d+\b/.test(t)) {
    const away = /\baway from\b|\boutside\b|\bnot (?:in|from|at)\b|\bother than\b/.test(t);
    return { fact: 'txn.geo_is_home', op: 'eq', value: !away };
  }
  let m;
  if ((m = /\baged (\d+) or_more\b|\baged (\d+)\+/.exec(t))) {
    const v = `${m[1] || m[2]}+`;
    if (AGE_BANDS.includes(v)) return { fact: 'event.customer.age_band', op: 'eq', value: v };
  }
  if ((m = /\baged (\d+) ?(?:to|-) ?(\d+)\b/.exec(t))) {
    const v = `${m[1]}-${m[2]}`;
    if (AGE_BANDS.includes(v)) return { fact: 'event.customer.age_band', op: 'eq', value: v };
  }
  if ((m = /\b(?:sent|made|goes|going|paid|moved|done) (?:by|via|over|through|on|using) (npsb|beftn|rtgs|internal)\b|\b(?:an? )?(npsb|beftn|rtgs|internal) transfer\b|\brail is (npsb|beftn|rtgs|internal)\b/.exec(t))) {
    return { fact: 'event.rail', op: 'eq', value: (m[1] || m[2] || m[3]).toUpperCase() };
  }
  if ((m = /\b(elderly|student|salaried|business|expat[_ ]family|general)(?:-segment)? customers?\b|\bcustomer is (?:an? )?(elderly|student|salaried|business|expat[_ ]family|general)\b|\bthe customer is in the (elderly|student|salaried|business|expat[_ ]family|general) segment\b/.exec(t))) {
    return { fact: 'event.customer.segment', op: 'eq', value: (m[1] || m[2] || m[3]).toUpperCase().replace(' ', '_') };
  }
  if (/\b(?:made |used |paid |done )?online\b/.test(t) && /\bcard\b|\bpayment\b|\bonline\b/.test(t) && !/\bqs\d+\b/.test(t) && !/\b\d+\b/.test(t)) {
    return { fact: 'event.entry_mode', op: 'eq', value: 'ONLINE' };
  }
  if (/\bpoint of sale\b|\bin person\b|\bin-store\b|\bat a pos\b/.test(t) && !/\b\d+\b/.test(t)) {
    return { fact: 'event.entry_mode', op: 'eq', value: 'POS' };
  }
  if ((m = /\b(?:it is|it's|this is|the event is|the payment is|this event is|the money event is) (an? (?:mfs cash[- ]?out|cash[- ]?out|card payment|bill payment|transfer|login|sim swap|device change|password reset|beneficiary add|salary credit|incoming remittance))\s*$/.exec(t))) {
    return { fact: 'event.type', op: 'eq', value: enumFor('event.type', m[1]) };
  }
  if (/\bfailed\b|\bunsuccessful\b/.test(t) && /\blog ?in\b/.test(t) && !/\b\d+\b/.test(t)) {
    return { fact: 'event.success', op: 'eq', value: false };
  }
  return null;
}
