// Dependency-free structural checks, not a semantic translation or HTML validator.
const MAX_LENGTH = 200_000;
const MAX_DEPTH = 32;
const MAX_NODES = 10_000;
const MAX_COMPARISONS = 20_000;
const MAX_DUPLICATE_ARGUMENTS = 128;
const PLURAL_CATEGORIES = new Set(["zero", "one", "two", "few", "many", "other"]);
const IDENTIFIER = /^(?:[\p{L}_][\p{L}\p{N}_.-]*|\d+)$/u;
const STYLES = {
  number: new Set(["integer", "currency", "percent"]),
  date: new Set(["short", "medium", "long", "full"]),
  time: new Set(["short", "medium", "long", "full"])
};

// Sticky tokens preserve quoted attributes; atomic printf flags prevent quadratic backtracking.
const TOKEN = /__I18N_[a-fA-F0-9]{32}_\d+__|\$\{\s*[\p{L}\p{N}_.$-]+\s*\}|\{\{[^{}]+\}\}|%(?:\([\w.-]+\)|<[\w.-]+>|[1-9]\d*\$)?(?=([-+#0 ']*))\1(?:\d+|\*(?:[1-9]\d*\$)?)?(?:\.(?:\d+|\*(?:[1-9]\d*\$)?))?(?:hh|ll|[hljztLq])?[diuoxXfFeEgGaAcspn%]|<!--[\s\S]*?-->|<!DOCTYPE\s+(?:"[^"]*"|'[^']*'|[^'"<>])*>|<\/?[A-Za-z](?:"[^"]*"|'[^']*'|[^'"<>])*>|&(?:#\d+|#x[\da-fA-F]+|[A-Za-z][A-Za-z0-9]*);/uy;
const SIMPLE_TOKEN = /\{\s*([\p{L}_][\p{L}\p{N}_.-]*|\d+)\s*\}/uy;
const HTML_START = /<(?:!--|\/?[A-Za-z]|!DOCTYPE\b)/y;
const ICU_START = /\{(?:[^{}]*,|\s*[^{}\s,]+\s+(?:plural|selectordinal|select|number|date|time|choice|spellout)\b)/y;
const MARKER = /(?:^|\s)(?:\[(?:TODO|UNTRANSLATED|TRANSLATE ME)\]|__(?:TODO|UNTRANSLATED)__|TODO\s*:)(?:\s|$)/;

function at(pattern, text, index) {
  pattern.lastIndex = index;
  return pattern.exec(text);
}

function quotedEnd(text, index) {
  let end = index + 1;
  while (end < text.length) {
    if (text[end] === "'") {
      if (text[end + 1] !== "'") return { end: end + 1, closed: true };
      end += 2;
    } else {
      end += 1;
    }
  }
  // ICU's apostrophe-friendly mode implicitly closes a quote at end of input.
  return { end, closed: false };
}

// Include malformed typed arguments so dispatch cannot bypass ICU validation.
export function hasIcuMessage(text) {
  if (typeof text !== "string") return false;
  for (let index = 0; index < text.length;) {
    const token = at(TOKEN, text, index);
    if (token) {
      index += token[0].length;
    } else if (text[index] === "'" && text[index + 1] === "'") {
      index += 2;
    } else if (at(HTML_START, text, index)) {
      // Stop here to avoid quadratic rescanning; validation rejects malformed markup.
      return false;
    } else if (text[index] === "'" && /[{}]/.test(text[index + 1] ?? "")) {
      index = quotedEnd(text, index).end;
    } else if (text[index] === "{" && at(ICU_START, text, index)) {
      return true;
    } else {
      index += 1;
    }
  }
  return false;
}

class QualityError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function reject(code = "invalid-icu") {
  throw new QualityError(code);
}

function numeric(value) {
  // Normalize equivalent selectors without floating-point rounding or overflow.
  let [integer, fraction = ""] = value.replace(/^-/, "").split(".");
  integer = integer.replace(/^0+(?=\d)/, "");
  fraction = fraction.replace(/0+$/, "");
  const magnitude = integer + (fraction ? `.${fraction}` : "");
  return value.startsWith("-") && magnitude !== "0" ? `-${magnitude}` : magnitude;
}

function emptyScope() {
  return { placeholders: [], printf: [], positional: [], html: [], entities: [], pounds: 0, args: [], text: "" };
}

class Parser {
  constructor(text, strict) {
    if (text.length > MAX_LENGTH) reject("complexity-limit");
    this.text = text;
    this.index = 0;
    this.nodes = 0;
    this.strict = strict;
  }

  tick() {
    if (++this.nodes > MAX_NODES) reject("complexity-limit");
  }

  whitespace() {
    while (/\s/.test(this.text[this.index] ?? "")) this.index += 1;
  }

  token(scope, value) {
    this.tick();
    if (value.startsWith("<")) {
      scope.html.push(value);
    } else if (value.startsWith("&")) {
      scope.entities.push(value);
    } else if (value.startsWith("%")) {
      scope.printf.push(value);
      const numbered = /^%(?:[1-9]\d*\$|\([\w.-]+\)|<[\w.-]+>)/.test(value);
      const unnumberedStar = /\*(?![1-9]\d*\$)/.test(value);
      if (value !== "%%" && (!numbered || unnumberedStar)) scope.positional.push(value);
    } else {
      scope.placeholders.push(value);
    }
  }

  literal(scope, text) {
    // ICU quoting must not bypass protection of printf, markup, or non-ICU interpolation.
    for (let index = 0; index < text.length;) {
      const token = at(TOKEN, text, index);
      if (token) {
        this.token(scope, token[0]);
        index += token[0].length;
      } else if (at(HTML_START, text, index)) {
        reject("invalid-html");
      } else {
        // Without typed ICU, apostrophes cannot exempt interpolation from protection.
        const simple = !this.strict && at(SIMPLE_TOKEN, text, index);
        if (simple) {
          this.token(scope, `{${simple[1]}}`);
          index += simple[0].length;
        } else {
          scope.text += text[index++];
        }
      }
    }
  }

  message(nested = false, depth = 0, pluralDepth = 0) {
    if (depth > MAX_DEPTH) reject("complexity-limit");
    this.tick();
    const scope = emptyScope();
    while (this.index < this.text.length) {
      const char = this.text[this.index];
      if (char === "}") {
        if (nested) {
          this.index += 1;
          return scope;
        }
        if (this.strict) reject();
      }
      const token = at(TOKEN, this.text, this.index);
      if (token) {
        this.token(scope, token[0]);
        this.index += token[0].length;
        continue;
      }
      if (at(HTML_START, this.text, this.index)) reject("invalid-html");
      if (char === "'") {
        if (this.text[this.index + 1] === "'") {
          scope.text += "'";
          this.index += 2;
          continue;
        }
        if (/[{}]/.test(this.text[this.index + 1] ?? "") ||
            (pluralDepth && this.text[this.index + 1] === "#")) {
          const { end, closed } = quotedEnd(this.text, this.index);
          this.literal(scope, this.text.slice(this.index + 1, closed ? end - 1 : end).replaceAll("''", "'"));
          this.index = end;
          continue;
        }
      }
      if (char === "{" && this.argument(scope, depth, pluralDepth)) continue;
      if (char === "#" && pluralDepth) {
        this.tick();
        scope.pounds += 1;
        this.index += 1;
        continue;
      }
      scope.text += char;
      this.index += 1;
    }
    if (nested) reject();
    return scope;
  }

  argument(scope, depth, pluralDepth) {
    const start = this.index;
    this.index += 1;
    const nameStart = this.index;
    while (this.index < this.text.length && !/[{},]/.test(this.text[this.index])) this.index += 1;
    const name = this.text.slice(nameStart, this.index).trim();
    const delimiter = this.text[this.index];
    if (delimiter === "}" && IDENTIFIER.test(name)) {
      this.token(scope, `{${name}}`);
      this.index += 1;
      return true;
    }
    if (delimiter !== ",") {
      this.index = start;
      if (this.strict) reject();
      return false;
    }
    if (!IDENTIFIER.test(name)) reject("unsupported-icu");
    this.tick();
    this.index += 1;
    const typeStart = this.index;
    while (this.index < this.text.length && !/[{},]/.test(this.text[this.index])) this.index += 1;
    const type = this.text.slice(typeStart, this.index).trim();
    const arg = { name, type, style: "", offset: "0", branches: null };
    if (Object.hasOwn(STYLES, type)) {
      if (this.text[this.index] === ",") {
        this.index += 1;
        const styleStart = this.index;
        while (this.index < this.text.length && !/[{}]/.test(this.text[this.index])) this.index += 1;
        arg.style = this.text.slice(styleStart, this.index).trim();
        if (!arg.style) reject();
        // Custom patterns need formatter-specific validation; fail closed.
        if (!STYLES[type].has(arg.style)) reject("unsupported-icu");
      }
      if (this.text[this.index] !== "}") reject();
      this.index += 1;
    } else if (["plural", "selectordinal", "select"].includes(type)) {
      if (this.text[this.index] !== ",") reject();
      this.index += 1;
      this.whitespace();
      if (type !== "select" && this.text.startsWith("offset", this.index)) {
        const offset = at(/offset\s*:\s*(\d+(?:\.\d+)?)(?=\s|})/y, this.text, this.index);
        if (!offset) reject();
        arg.offset = numeric(offset[1]);
        this.index += offset[0].length;
      }
      arg.branches = new Map();
      while (this.index < this.text.length) {
        this.whitespace();
        if (this.text[this.index] === "}") break;
        const selectorStart = this.index;
        while (this.index < this.text.length && !/[\s{},]/.test(this.text[this.index])) this.index += 1;
        let selector = this.text.slice(selectorStart, this.index);
        if (type === "select") {
          if (!IDENTIFIER.test(selector)) reject();
        } else if (/^=-?\d+(?:\.\d+)?$/.test(selector)) {
          selector = `=${numeric(selector.slice(1))}`;
        } else if (!PLURAL_CATEGORIES.has(selector)) {
          reject();
        }
        if (arg.branches.has(selector)) reject();
        this.whitespace();
        if (this.text[this.index] !== "{") reject();
        this.index += 1;
        arg.branches.set(selector, this.message(true, depth + 1, pluralDepth + (type !== "select" ? 1 : 0)));
      }
      if (this.text[this.index] !== "}" || !arg.branches.has("other")) reject();
      this.index += 1;
    } else {
      reject("unsupported-icu");
    }
    scope.args.push(arg);
    return true;
  }
}

function pluralCategories(locale, type) {
  if (typeof locale !== "string" || !locale) return null;
  try {
    // Do not silently use the machine's default language for unknown locales.
    if (!Intl.PluralRules.supportedLocalesOf([locale]).length) return null;
    return new Set(new Intl.PluralRules(locale, { type }).resolvedOptions().pluralCategories);
  } catch {
    return null;
  }
}

function visit(scope, callback) {
  callback(scope);
  for (const arg of scope.args) {
    if (arg.branches) for (const branch of arg.branches.values()) visit(branch, callback);
  }
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function bag(values) {
  return [...values].sort();
}

function tokenDifferences(source, target) {
  const codes = [];
  if (!same(bag(source.placeholders), bag(target.placeholders))) codes.push("placeholder-mismatch");
  if (!same(bag(source.printf), bag(target.printf)) || !same(source.positional, target.positional)) codes.push("printf-mismatch");
  if (!same(source.html, target.html)) codes.push("html-mismatch");
  if (!same(bag(source.entities), bag(target.entities))) codes.push("entity-mismatch");
  if (source.pounds !== target.pounds) codes.push("icu-structure");
  return codes;
}

function header(arg) {
  return JSON.stringify([arg.name, arg.type, arg.style, arg.offset]);
}

function argumentGroups(scope) {
  const groups = new Map();
  for (const arg of scope.args) {
    const key = header(arg);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(arg);
  }
  return groups;
}

function comparator(categories) {
  let comparisons = 0;
  const cache = new WeakMap();
  const spend = () => {
    if (++comparisons > MAX_COMPARISONS) reject("complexity-limit");
  };

  function scopeMatches(source, target) {
    spend();
    if (!cache.has(source)) cache.set(source, new WeakMap());
    const matches = cache.get(source);
    if (!matches.has(target)) {
      matches.set(target, !tokenDifferences(source, target).length && argumentsMatch(source, target));
    }
    return matches.get(target);
  }

  function branchesMatch(source, target) {
    spend();
    if (source.type === "select") {
      if (!same(bag([...source.branches.keys()]), bag([...target.branches.keys()]))) return false;
    } else {
      const supported = categories[source.type];
      for (const selector of source.branches.keys()) {
        if (!target.branches.has(selector) &&
            (selector.startsWith("=") || selector === "other" || !supported || supported.has(selector))) return false;
      }
      for (const selector of target.branches.keys()) {
        if (selector.startsWith("=") && !source.branches.has(selector)) return false;
      }
    }
    for (const [selector, branch] of target.branches) {
      // Added plural categories inherit fallback tokens without pooling branches.
      const original = source.branches.get(selector) ?? source.branches.get("other");
      if (!scopeMatches(original, branch)) return false;
    }
    return true;
  }

  function argumentsMatch(source, target) {
    const expected = argumentGroups(source);
    const actual = argumentGroups(target);
    if (!same(bag([...expected.keys()]), bag([...actual.keys()]))) return false;
    for (const [key, sourceArgs] of expected) {
      const targetArgs = actual.get(key);
      if (sourceArgs.length !== targetArgs.length) return false;
      if (!sourceArgs[0].branches) continue;
      if (sourceArgs.length > MAX_DUPLICATE_ARGUMENTS) reject("complexity-limit");
      // Bipartite matching preserves repeated arguments without enforcing order.
      const edges = sourceArgs.map((arg) => targetArgs.map((other) => branchesMatch(arg, other)));
      const matched = new Array(targetArgs.length).fill(-1);
      function assign(index, seen) {
        for (let candidate = 0; candidate < targetArgs.length; candidate += 1) {
          spend();
          if (!edges[index][candidate] || seen.has(candidate)) continue;
          seen.add(candidate);
          if (matched[candidate] < 0 || assign(matched[candidate], seen)) {
            matched[candidate] = index;
            return true;
          }
        }
        return false;
      }
      if (!sourceArgs.every((_, index) => assign(index, new Set()))) return false;
    }
    return true;
  }
  return argumentsMatch;
}

const MESSAGES = {
  "invalid-source": "Source must be a string.",
  "invalid-target": "Target must be a string.",
  "empty-target": "Target is empty for a nonempty source.",
  "complexity-limit": "Message exceeds the quality check's size, nesting, or comparison limit.",
  "icu-structure": "ICU argument structure or branch-local protected tokens changed.",
  "icu-plural-category": "Target uses a plural category unsupported by its locale.",
  "placeholder-mismatch": "Interpolation placeholders changed, disappeared, or were added.",
  "printf-mismatch": "Printf arguments changed, disappeared, were added, or changed positional order.",
  "html-mismatch": "HTML tokens changed, disappeared, were added, or changed order.",
  "invalid-html": "Message contains an unterminated or malformed HTML token.",
  "entity-mismatch": "HTML entities changed, disappeared, or were added.",
  "source-identical": "Target matches the source; this is a review candidate, not proof of a missing translation.",
  "untranslated-marker": "Target contains a new untranslated marker; this is a review candidate, not proof of a missing translation."
};

function localeKey(locale) {
  if (typeof locale !== "string" || !locale.trim() || locale.toLowerCase() === "auto") return null;
  try {
    return Intl.getCanonicalLocales(locale)[0];
  } catch {
    return locale.toLowerCase();
  }
}


export function translationIssues(source, target, { sourceLocale, targetLocale } = {}) {
  const issues = [];
  function add(code, severity = "error", message = MESSAGES[code]) {
    if (!issues.some((issue) => issue.code === code && issue.message === message)) {
      issues.push({ severity, code, message });
    }
  }
  if (typeof source !== "string") add("invalid-source");
  if (typeof target !== "string") add("invalid-target");
  if (issues.length) return issues;
  if (source.trim() && !target.trim()) add("empty-target");
  if (source.length > MAX_LENGTH || target.length > MAX_LENGTH) {
    add("complexity-limit");
    return issues;
  }
  const strict = hasIcuMessage(source) || hasIcuMessage(target);
  function parse(text, side) {
    try {
      return new Parser(text, strict).message();
    } catch (error) {
      if (!(error instanceof QualityError)) throw error;
      const message = error.code === "invalid-icu"
        ? `${side} contains malformed ICU syntax or is missing an other fallback.`
        : error.code === "unsupported-icu"
          ? `${side} contains unsupported ICU syntax or a custom format style.`
          : MESSAGES[error.code];
      add(error.code, "error", message);
      return null;
    }
  }
  const original = parse(source, "Source");
  const translated = parse(target, "Target");
  if (!original || !translated) return issues;
  const categories = {
    plural: pluralCategories(targetLocale, "cardinal"),
    selectordinal: pluralCategories(targetLocale, "ordinal")
  };
  visit(translated, (scope) => {
    for (const arg of scope.args) {
      const allowed = categories[arg.type];
      if (allowed && [...arg.branches.keys()].some((key) => !key.startsWith("=") && !allowed.has(key))) {
        add("icu-plural-category");
      }
    }
  });
  for (const code of tokenDifferences(original, translated)) add(code);
  try {
    if (!comparator(categories)(original, translated)) add("icu-structure");
  } catch (error) {
    if (!(error instanceof QualityError)) throw error;
    add(error.code);
  }
  let meaningful = false;
  let sourceMarker = false;
  let targetMarker = false;
  visit(original, (scope) => {
    meaningful ||= /\p{L}/u.test(scope.text);
    sourceMarker ||= MARKER.test(scope.text);
  });
  visit(translated, (scope) => { targetMarker ||= MARKER.test(scope.text); });
  const from = localeKey(sourceLocale);
  const to = localeKey(targetLocale);
  if (from && to && from !== to && meaningful && source.trim() === target.trim()) add("source-identical", "warning");
  if (targetMarker && !sourceMarker) add("untranslated-marker", "warning");
  return issues;
}
