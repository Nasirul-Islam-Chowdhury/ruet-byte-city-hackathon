// Deterministic parser for the desk's spoken rules (Rule Language §1.7).
//
// Pipeline for one rule text:
//   1. protect quoted values ("...") as placeholders, exactly as written
//   2. extract the outcome: decision, reason, freeze, stop  (fixed vocabulary)
//   3. cut the condition out of what is left ("if ... ," / "when ...")
//   4. protect phrases whose words would confuse grouping: parentheses,
//      "transfers, MFS cash-outs, card payments or bill payments",
//      "X or more", "is missing or null", value lists, empty groups
//   5. recursive-descent over "both/either/all of these/any one of these/
//      it is not the case that" into all/any/not
//   6. each leaf -> {fact, op, value} via leafParser.js
// Anything the parser cannot read throws CompileError -> 422 COMPILATION_FAILED.
import { parseLeaf, LIST_ITEM_RE } from './leafParser.js';

import { CompileError } from './compileError.js';

export { CompileError };
const fail = (msg) => { throw new CompileError(msg); };

const REASONS = [
  [/\bas an? account takeover\b/, 'ACCOUNT_TAKEOVER'],
  [/\bas (?:an? )?mule activity\b/, 'MULE_ACTIVITY'],
  [/\bas an? social engineering scam\b/, 'SOCIAL_ENGINEERING_SCAM'],
  [/\bas (?:an? )?card testing\b/, 'CARD_TESTING'],
  [/\bas an? dormant reactivation\b/, 'DORMANT_REACTIVATION'],
  [/\bwith no fraud reason\b/, 'NONE'],
];
const STOP_RE = /\b(?:do not|don't|dont|never) (?:check|evaluate|look at) (?:any )?(?:further|more|other|later|remaining) rules\b/;
const CONT_RE = /\bkeep(?:s)? checking(?: the rest(?: of the rules)?| the remaining rules| further rules)?\b/;
const FREEZE_RE = /\bfreeze (?:the|their|this|that) account\b/;
const DECISION_RE = /\b(approve|hold|decline)\b(?: (?:it|the event|the payment|the transaction|this one|this payment|this event))?(?: for (?:the )?analysts?(?: to (?:review|look at|check))?(?: review)?)?/;

/** Returns { when, then: {decision, reason, freeze}, stop } */
export function parseRuleText(text) {
  if (typeof text !== 'string' || !text.trim()) fail('empty text');
  // 1. quoted values
  const quotes = [];
  let s = text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  s = s.replace(/"([^"]*)"/g, (_, q) => { quotes.push(q); return ` qs${quotes.length - 1} `; });
  if (s.includes('"')) fail('unbalanced quotes');
  s = s.toLowerCase().replace(/\s+/g, ' ').trim();

  // 2. outcome
  const decisions = [...s.matchAll(/\b(approve|hold|decline)\b/g)].map((m) => m[1]);
  if (decisions.length === 0) fail('no decision');
  if (new Set(decisions).size > 1) fail('more than one decision');
  const decision = decisions[0].toUpperCase();

  const reasonHits = REASONS.filter(([re]) => re.test(s));
  if (reasonHits.length !== 1) fail(`expected exactly one reason, found ${reasonHits.length}`);
  const [reasonRe, reason] = reasonHits[0];
  const freeze = FREEZE_RE.test(s);
  const hasStop = STOP_RE.test(s);
  const hasCont = CONT_RE.test(s);
  if (hasStop === hasCont) fail('stop/continue not said exactly once');
  if (freeze && decision !== 'DECLINE') fail('freeze on a non-DECLINE rule');

  // 3. remove outcome words and cut out the condition
  s = s.replace(STOP_RE, ' ').replace(CONT_RE, ' ').replace(FREEZE_RE, ' ')
    .replace(reasonRe, ' ').replace(DECISION_RE, ' ');
  s = s.replace(/\b(?:once|if|when|as soon as|after) (?:that|this|it|the rule) (?:matches|has matched|applies)\b/g, ' ')
    .replace(/\bin that case\b/g, ' ')
    .replace(/\s+/g, ' ');
  let cond = extractCondition(s);
  if (!cond) fail('no condition');

  // 4-5. structure
  const ctx = { quotes, lists: [], parens: [] };
  cond = protect(cond, ctx);
  const tokens = tokenize(cond);
  const p = new Parser(tokens, ctx);
  const when = p.parseSequence(new Set(['.', ';']));
  if (p.peek() !== undefined) fail(`unparsed tail: ${tokens.slice(p.i).join(' ')}`);
  return { when, then: { decision, reason, freeze }, stop: hasStop };
}

function extractCondition(s) {
  // the condition follows the first "if" / "when" / "whenever" / "in case"
  const m = /(?:^|[\s,.;:])(if|when|whenever|in case|provided that)\b/.exec(s);
  let c = m ? s.slice(m.index + m[0].length) : s;
  // trim leading/trailing junk
  for (let prev = null; prev !== c;) {
    prev = c;
    c = c.trim()
      .replace(/^(?:[,.;:]|and|then|also)\s*/, '')
      .replace(/\s*(?:[,.;:]|and|then|also|it)$/, '');
  }
  // a trailing " , then , and ." chain between condition and removed outcome
  c = c.replace(/(?:\s*[,.;]\s*(?:then|and)?)+\s*$/, '').replace(/\s*\bthen\b\s*[,.]*\s*$/, '');
  return c.trim();
}

// ---------------------------------------------------------------- protect ---
const KIND_LISTS = [
  [/\b(?:an? )?transfers?,? (?:an? )?(?:mfs )?cash[- ]?outs?,? (?:an? )?card payments?,? (?:or|and) (?:an? )?bill payments?\b/g, ' kout '],
  [/\b(?:an? )?transfers? (?:or|and) (?:an? )?(?:mfs )?cash[- ]?outs?\b/g, ' ktrmfs '],
  [/\b(?:an? )?(?:mfs )?cash[- ]?outs? (?:or|and) (?:an? )?transfers?\b/g, ' ktrmfs '],
  [/\b(?:an? )?log ?ins? (?:or|and) (?:an? )?transfers?\b/g, ' klogtr '],
  [/\b(?:an? )?transfers? (?:or|and) (?:an? )?log ?ins?\b/g, ' klogtr '],
];

function protect(s, ctx) {
  // parentheses (inner text kept for the leaf parser)
  s = s.replace(/\(([^()]*)\)/g, (_, inner) => { ctx.parens.push(inner); return ` pr${ctx.parens.length - 1} `; });
  s = s.replace(/\bboth ends of the window (?:are )?included\b/g, ' ');
  // ", this one included," is part of the feature phrase, not a list separator
  s = s.replace(/,\s*((?:with )?this one included|including this one|including the current one|counting this one|plus this one)\s*,/g, " $1 ");
  for (const [re, tok] of KIND_LISTS) s = s.replace(re, tok);
  s = s.replace(/\bis (?:missing or null|null or missing)\b/g, ' is_missing ');
  s = s.replace(/\bor (more|less|fewer|greater|higher|lower|above|below|later|earlier)\b/g, ' or_$1 ');
  // empty groups
  s = s.replace(/\b(?:all|every one) of an empty (?:list|group|set) of conditions(?: (?:are|is) (?:met|true))?,? which is always true\b/g, ' truegrp ');
  s = s.replace(/\b(?:any|at least one|one) of an empty (?:list|group|set) of conditions(?: (?:are|is) (?:met|true))?,? which is never true\b/g, ' falsegrp ');
  // value lists
  s = s.replace(/\b(is not one of|is none of|none of|is one of|one of|contains? any of)(?: (?:these|the following|the values|these values))?(,? ignoring case)?:? an empty list(?: of values)?(?:,? which is (?:never|always) true)?/g,
    (_, intro) => pushList(ctx, intro, []));
  const listRe = new RegExp(
    `\\b(is not one of|is none of|none of|is one of|one of|contains? any of)(?: (?:these|the following|the values|these values))?(,? ignoring case)?:?\\s+(${LIST_ITEM_RE})((?:\\s*,\\s*(?:(?:or|and)\\s+)?(?:${LIST_ITEM_RE})|\\s+(?:or|and)\\s+(?:${LIST_ITEM_RE}))*)(,? ignoring case)?`, 'g');
  s = s.replace(listRe, (all, intro, _ic, first, rest) => {
    const items = [first, ...(rest.match(new RegExp(`(?:${LIST_ITEM_RE})`, 'g')) || [])]
      .filter((x) => !/^(?:or|and)$/.test(x));
    return pushList(ctx, intro, items);
  });
  s = s.replace(/\b(?:it is|it's|it isn't|it is not) not the case that\b|\bit is not the case that\b|\bit's not the case that\b|\bit isn't the case that\b/g, ' notcase ');
  // group intros (after lists, so "any of these, ignoring case" is gone)
  s = s.replace(/\b(?:all of these|all of the following|all (?:the )?(?:\w+ )?of these|both of these|(?:all )?(?:two|three|four|five|six|\d+) (?:things|conditions)(?: (?:come together|are true|all hold|hold|happen|are met|together))?|every one of these)\s*:/g, ' allof : ');
  s = s.replace(/\b(?:any one of these|any of these|at least one of these|any one of the following|any of the following|one of these(?: \w+)? (?:things|conditions))(?: (?:is true|holds|happens|is met))?\s*:/g, ' anyof : ');
  s = s.replace(/\bon top of (?:both of )?(?:those|that|these|this)\b,?/g, ' ');
  s = s.replace(/\b(?:in addition|additionally|as well)\b,?/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

function pushList(ctx, intro, items) {
  const op = /contain/.test(intro) ? 'contains_any' : /none|not/.test(intro) ? 'not_in' : 'in';
  ctx.lists.push({ op, items });
  return ` ls${ctx.lists.length - 1} `;
}

function tokenize(s) {
  return s.replace(/([,;:])/g, ' $1 ').replace(/\.(\s|$)/g, ' . ').split(/\s+/).filter(Boolean);
}

// ----------------------------------------------------------------- parser ---
class Parser {
  constructor(tokens, ctx) { this.t = tokens; this.i = 0; this.ctx = ctx; }

  peek(k = 0) { return this.t[this.i + k]; }

  next() { return this.t[this.i++]; }

  /** items joined by , / and / or (/ . ;) until a token in `end` or EOF. */
  parseSequence(end) {
    const stops = new Set([',', 'and', 'or', ';', '.', ...end]);
    const items = [this.parseUnit(stops)];
    const joins = [];
    for (;;) {
      const save = this.i;
      let join = null;
      while (this.peek() === ',' || this.peek() === ';' || this.peek() === '.') { this.next(); join = join || 'and'; }
      if (this.peek() === 'and' || this.peek() === 'or') join = this.next();
      if (!join || this.peek() === undefined || end.has(this.peek())) { this.i = save; break; }
      joins.push(join);
      items.push(this.parseUnit(stops));
    }
    // consume trailing punctuation
    while (this.peek() === '.' || this.peek() === ',' || this.peek() === ';') this.next();
    if (items.length === 1) return items[0];
    const kinds = new Set(joins);
    if (kinds.size > 1) fail('bare mix of "and" and "or" without grouping words');
    return joins[0] === 'or' ? { any: items } : { all: items };
  }

  parseUnit(stops) {
    const tok = this.peek();
    if (tok === undefined) fail('unexpected end of condition');
    if (tok === 'notcase') { this.next(); return { not: this.parseUnit(stops) }; }
    if (tok === 'truegrp') { this.next(); return { all: [] }; }
    if (tok === 'falsegrp') { this.next(); return { any: [] }; }
    if (tok === 'both') {
      this.next();
      const a = this.parseUnit(new Set([',', 'and', ';', '.']));
      if (this.peek() === ',') this.next();
      if (this.next() !== 'and') fail('"both" without "and"');
      return { all: [a, this.parseUnit(stops)] };
    }
    if (tok === 'either') {
      this.next();
      const items = [this.parseUnit(new Set([',', 'or', ';', '.']))];
      for (;;) {
        const save = this.i;
        if (this.peek() === ',') this.next();
        if (this.peek() !== 'or') { this.i = save; break; }
        this.next();
        items.push(this.parseUnit(new Set([...stops, 'or'])));
      }
      if (items.length < 2) fail('"either" without "or"');
      return { any: items };
    }
    if (tok === 'allof' || tok === 'anyof') {
      this.next();
      if (this.peek() === ':') this.next();
      const items = [];
      const inner = new Set([',', 'and', 'or', ';', '.']);
      items.push(this.parseUnit(inner));
      for (;;) {
        const save = this.i;
        let sep = false;
        if (this.peek() === ',') { this.next(); sep = true; }
        if (this.peek() === 'and' || this.peek() === 'or') { this.next(); sep = true; }
        if (!sep || this.peek() === undefined || this.peek() === '.' || this.peek() === ';') { this.i = save; break; }
        items.push(this.parseUnit(inner));
      }
      return tok === 'allof' ? { all: items } : { any: items };
    }
    // leaf: everything up to the next stop token
    const words = [];
    while (this.peek() !== undefined && !stops.has(this.peek())) words.push(this.next());
    if (!words.length) fail(`empty condition near token ${this.peek()}`);
    return parseLeaf(words.join(' '), this.ctx);
  }
}
