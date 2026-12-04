import path from "node:path";

export const TEXT_ATTRIBUTES = new Set([
  "title", "alt", "placeholder", "aria-label", "aria-description", "label"
]);
const TRANSLATION_COMPONENTS = new Set(["Trans", "FormattedMessage", "FormattedHTMLMessage"]);
const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"
]);
const CHECKABLE_EXTENSIONS = new Set([
  ".html", ".htm", ".vue", ".cshtml", ".twig", ".jinja", ".jinja2", ".j2", ".jsx", ".tsx", ".js", ".ts"
]);
const TEMPLATE_EXTENSIONS = new Set([".html", ".htm", ".twig", ".jinja", ".jinja2", ".j2"]);
const NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", nbsp: "\u00a0", quot: '"', apos: "'" };
// Common letter entities must remain words; punctuation entities need no table.
for (const [names, start] of [
  ["Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml", 192],
  ["alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega", 945]
]) names.split(" ").forEach((name, index) => { NAMED_ENTITIES[name] = String.fromCodePoint(start + index); });
for (const name of "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega".split(" ")) {
  NAMED_ENTITIES[name[0].toUpperCase() + name.slice(1)] = NAMED_ENTITIES[name].toUpperCase();
}
const SYMBOL_ENTITIES = new Set(("copy reg trade hellip middot bull ndash mdash laquo raquo lsaquo rsaquo lsquo rsquo ldquo rdquo sbquo bdquo " +
  "ensp emsp thinsp hairsp zwnj zwj lrm rlm shy tab newline cent pound curren yen euro sect para deg plusmn sup1 sup2 sup3 micro frac14 frac12 frac34 " +
  "times divide minus lowast radic infin ne le ge asymp equiv not empty sum prod int permil prime primeprime lang rang larr uarr rarr darr harr crarr " +
  "lceil rceil lfloor rfloor loz spades clubs hearts diams colon semi sol bsol num dollar percnt ast equals excl quest commat period comma vert").split(" "));
const blank = (text) => text.replace(/[^\r\n]/g, " ");

export function supportsTranslationCheck(file) {
  return file.toLowerCase().endsWith(".blade.php") || CHECKABLE_EXTENSIONS.has(path.extname(file.toLowerCase()));
}

export function collectUsedKeys(content, patterns) {
  const keys = new Set();
  for (const regex of patterns) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(content))) {
      const key = match.groups?.key ?? match[1];
      if (key) keys.add(key);
      if (match[0] === "") regex.lastIndex += 1;
    }
  }
  return keys;
}

export function hasWords(value) { return /\p{L}/u.test(value); }

export function scanTranslationSource(file, content, patterns = []) {
  const scanner = new Scanner(content, patterns);
  const lower = file.toLowerCase();
  const extension = path.extname(lower);
  if (!supportsTranslationCheck(file)) {
    scanner.limit(0, `Unsupported source extension: ${extension || "(none)"}`);
  } else if (lower.endsWith(".blade.php") || extension === ".cshtml" || TEMPLATE_EXTENSIONS.has(extension)) {
    scanner.prepare(lower.endsWith(".blade.php") ? "blade" : extension === ".cshtml" ? "razor" : "twig");
    scanner.markup(0, content.length);
  } else if (extension === ".vue") {
    scanner.prepare("vue");
    scanner.markup(0, content.length, { vue: true });
  } else {
    const tokens = scanner.lex(0, content.length, { jsx: extension !== ".ts" }).tokens;
    scanner.angular(tokens);
  }
  return scanner.result();
}

export function hasUntranslatedText(file, content, patterns = []) {
  return scanTranslationSource(file, content, patterns).findings.length > 0;
}

// Compatibility: the old line helper returns unique source-line snippets.
export function findUntranslatedLines(file, content, patterns = [], limit = 20) {
  const lines = content.split(/\r?\n/);
  const seen = new Set();
  return scanTranslationSource(file, content, patterns).findings.filter(({ line }) => {
    if (seen.has(line)) return false;
    seen.add(line);
    return true;
  }).slice(0, limit).map(({ line }) => ({ line, text: lines[line - 1].trim().slice(0, 160) }));
}

export function hasUntranslatedHtmlText(content, patterns = [], templateOnly = false) {
  return hasUntranslatedText(templateOnly ? "source.vue" : "source.html", content, patterns);
}
export function hasUntranslatedJsxText(content, patterns = [], jsxEnabled = true) {
  return hasUntranslatedText(jsxEnabled ? "source.jsx" : "source.ts", content, patterns);
}
export function hasUntranslatedTemplateText(dialect, content, patterns = []) {
  return hasUntranslatedText(`source.${dialect === "blade" ? "blade.php" : dialect === "razor" ? "cshtml" : "twig"}`, content, patterns);
}

function decodeEntities(value) {
  return value.replace(/&#(x[0-9a-f]+|\d+);/gi, (match, number) => {
    const code = number[0].toLowerCase() === "x" ? parseInt(number.slice(1), 16) : Number(number);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "\ufffd";
  }).replace(/&([a-z][\da-z]+);/gi, (match, name) => NAMED_ENTITIES[name] ?? NAMED_ENTITIES[name.toLowerCase()] ?? match);
}
function wordText(text) {
  // Filter before decoding: &amp;copy; renders letters, while &copy; is a symbol.
  return hasWords(decodeEntities(text.replace(/&([a-z][\da-z]+);/gi,
    (match, name) => Object.hasOwn(NAMED_ENTITIES, name) || Object.hasOwn(NAMED_ENTITIES, name.toLowerCase()) ? match : "")));
}
function decodeJs(text) {
  return text.replace(/\\(?:u\{([0-9a-f]+)\}|u([0-9a-f]{4})|x([0-9a-f]{2})|(\r?\n)|(.))/gi,
    (_, wide, unicode, hex, newline, char) => {
      if (newline) return "";
      if (wide || unicode || hex) {
        const value = parseInt(wide || unicode || hex, 16);
        return value <= 0x10ffff ? String.fromCodePoint(value) : "\ufffd";
      }
      return ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v", 0: "\0" })[char] ?? char;
    });
}
function whitespace(source, index, end = source.length) {
  while (index < end && /\s/.test(source[index])) index++;
  return index;
}
function translatesContent(attrs, name) {
  const names = new Map(attrs.map((attr) => [attr.name, attr]));
  return ["i18n", "v-t", "[translate]", "transloco", "[transloco]"].some((key) => names.has(key)) ||
    (names.has("translate") && !/^(yes|no)$/i.test(names.get("translate").value)) ||
    name === "i18n-t" || TRANSLATION_COMPONENTS.has(name);
}

class Scanner {
  constructor(source, patterns) {
    this.source = source;
    this.view = source;
    this.patterns = patterns;
    this.found = [];
    this.limited = [];
    this.holes = [];
    this.translatedRanges = [];
    this.lineStarts = [0];
    for (let i = 0; i < source.length; i++) if (source[i] === "\n") this.lineStarts.push(i + 1);
  }
  position(offset) {
    let lo = 0, hi = this.lineStarts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.lineStarts[mid] <= offset) lo = mid; else hi = mid;
    }
    return { line: lo + 1, column: offset - this.lineStarts[lo] + 1 };
  }
  limit(offset, reason) { this.limited.push({ offset, reason }); }
  add(start, end, kind, js = false) {
    const raw = this.source.slice(start, end);
    const text = js ? decodeJs(raw) : decodeEntities(raw);
    if (!(js ? hasWords(text) : wordText(raw))) return;
    this.found.push({ offset: start + (raw.match(/^\s*/)?.[0].length ?? 0), text: text.trim(), kind,
      confidence: this.dialect && this.dialect !== "vue" ? "heuristic" : "high" });
  }
  result() {
    const unique = (items, key) => [...new Map(items.map((item) => [key(item), item])).values()];
    return {
      findings: unique(this.found.sort((a, b) => a.offset - b.offset), (item) => `${item.offset}:${item.kind}:${item.text}`)
        .map(({ offset, ...finding }) => ({ ...this.position(offset), ...finding })),
      limitations: unique(this.limited.sort((a, b) => a.offset - b.offset), (item) => `${this.position(item.offset).line}:${item.reason}`)
        .map(({ offset, reason }) => ({ line: this.position(offset).line, reason }))
    };
  }

  lex(start, end, options = {}, close = "") {
    const source = options.source ?? this.source;
    const tokens = [];
    let i = start;
    const push = (type, value, from, to, extra = {}) => tokens.push({ type, value, start: from, end: to, ...extra });
    while (i < end) {
      const c = source[i];
      if (/\s/.test(c)) { i++; continue; }
      if (close && c === close) return { tokens, end: i + 1, closed: true };
      if (source.startsWith("//", i)) {
        const newline = source.indexOf("\n", i + 2); i = newline < 0 ? end : newline; continue;
      }
      if (source.startsWith("/*", i)) {
        const stop = source.indexOf("*/", i + 2);
        if (stop < 0 || stop >= end) { this.limit(i, "Unclosed JavaScript comment"); i = end; }
        else i = stop + 2;
        continue;
      }
      if (c === "'" || c === '"' || c === "`") {
        const token = this.string(i, end, options);
        tokens.push(token); i = token.end; continue;
      }
      const previous = tokens.at(-1);
      const prefix = !previous || previous.statement || (previous.type === "op" && !["++", "--", ".", "?."].includes(previous.value)) ||
        (previous.type === "id" && ["return", "yield", "case", "throw", "else"].includes(previous.value));
      if (c === "/" && prefix) {
        const from = i++;
        let characterClass = false, closed = false;
        while (i < end && !/[\r\n]/.test(source[i])) {
          if (source[i] === "\\") { i += 2; continue; }
          if (source[i] === "[") characterClass = true;
          if (source[i] === "]") characterClass = false;
          if (source[i++] === "/" && !characterClass) { closed = true; break; }
        }
        if (!closed) this.limit(from, "Unclosed regular expression");
        while (i < end && /[a-z]/i.test(source[i])) i++;
        push("regex", "", from, i); continue;
      }
      if (c === "<" && options.jsx && prefix && /^(?:<>|<[A-Za-z][\w.:-]*(?=[\s/>]|$))/.test(source.slice(i))) {
        // TS generic arrows are not JSX elements.
        const generic = /^<[\w\s,=]+>\s*\([^)]*\)\s*=>/.exec(source.slice(i));
        if (!generic) {
          const stop = this.markup(i, end, { jsx: true, one: true, translated: options.translated, source });
          push("jsx", "", i, stop); i = Math.max(i + 1, stop); continue;
        }
      }
      if ("([{".includes(c)) {
        const closing = { "(": ")", "[": "]", "{": "}" }[c];
        const group = this.lex(i + 1, end, options, closing);
        if (!group.closed) this.limit(i, `Unclosed ${c} expression`);
        const statement = (c === "(" && previous?.type === "id" && ["if", "while", "for", "with", "switch", "catch"].includes(previous.value)) ||
          (c === "{" && (previous?.statement || previous?.value === "else" || previous?.value === "try"));
        push("group", c, i, group.end, { tokens: group.tokens, statement }); i = group.end; continue;
      }
      if (")]}".includes(c)) {
        this.limit(i, `Unexpected ${c} delimiter`); i++; continue;
      }
      if (/[A-Za-z_$\p{L}]/u.test(c)) {
        const from = i++;
        while (i < end && /[\w$\p{L}]/u.test(source[i])) i++;
        push("id", source.slice(from, i), from, i); continue;
      }
      if (/\d/.test(c)) {
        const from = i++;
        while (i < end && /[\w.]/.test(source[i])) i++;
        push("number", source.slice(from, i), from, i); continue;
      }
      const op = /^(?:===|!==|=>|==|!=|<=|>=|&&|\|\||\?\?|\?\.|\+\+|--|\*\*|::|\.\.\.)/.exec(source.slice(i))?.[0] ?? c;
      push("op", op, i, i + op.length); i += op.length;
    }
    return { tokens, end, closed: !close };
  }
  string(start, end, options) {
    const source = options.source ?? this.source;
    const quote = source[start], parts = [], expressions = [];
    let i = start + 1, part = i;
    while (i < end) {
      if (source[i] === "\\") { i += 2; continue; }
      if (source[i] === quote) {
        parts.push([part, i]);
        return { type: "string", value: quote, start, end: i + 1, parts, expressions };
      }
      if (quote === "`" && source.startsWith("${", i)) {
        parts.push([part, i]);
        const group = this.lex(i + 2, end, options, "}");
        if (!group.closed) this.limit(i, "Unclosed template literal interpolation");
        expressions.push(group.tokens); i = group.end; part = i; continue;
      }
      i++;
    }
    this.limit(start, "Unclosed string literal");
    parts.push([part, end]);
    return { type: "string", value: quote, start, end, parts, expressions };
  }
  expression(start, end, kind = "expression", translated = false, source = this.source, tokens) {
    if (translated) return;
    tokens ??= this.lex(start, end, { jsx: !this.dialect, source }).tokens;
    const ignored = [];
    for (const pattern of this.patterns) {
      const regex = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
      let match;
      while ((match = regex.exec(source.slice(start, end)))) {
        if (match[0].length) ignored.push([start + match.index, start + match.index + match[0].length]);
        else regex.lastIndex++;
      }
    }
    const filter = (items) => items.flatMap((token) => {
      if (ignored.some(([a, b]) => a <= token.start && b >= token.end)) return [];
      if (token.tokens) return [{ ...token, tokens: filter(token.tokens) }];
      if (token.expressions) return [{ ...token, expressions: token.expressions.map(filter) }];
      return [token];
    });
    // Reuse tokens to avoid exponential JSX rescans and lost translation context.
    this.render(ignored.length ? filter(tokens) : tokens, kind);
  }
  render(tokens, kind, array = false) {
    if (!tokens.length) return;
    if (tokens.length === 1) {
      const token = tokens[0];
      if (token.type === "string") {
        for (const [start, end] of token.parts) this.add(start, end, kind, true);
        for (const expression of token.expressions) this.render(expression, kind);
      } else if (token.type === "group" && ["(", "["].includes(token.value)) this.render(token.tokens, kind, token.value === "[");
      return;
    }
    const op = (token, values) => token.type === "op" && values.includes(token.value);
    const comma = tokens.findIndex((token) => op(token, [","]));
    if (comma >= 0) {
      if (array) this.render(tokens.slice(0, comma), kind);
      this.render(tokens.slice(comma + 1), kind, array); return;
    }
    if (this.dialect === "twig") {
      const condition = tokens.findIndex((token) => token.type === "id" && token.value === "if");
      if (condition >= 0) {
        const otherwise = tokens.findIndex((token, index) => index > condition && token.type === "id" && token.value === "else");
        this.render(tokens.slice(0, condition), kind);
        if (otherwise >= 0) this.render(tokens.slice(otherwise + 1), kind);
        return;
      }
    }
    if (this.dialect === "razor" && tokens.some((token, i) => ["$", "@"].includes(token.value) && tokens[i + 1]?.type === "string")) {
      this.limit(tokens[0].start, "Razor interpolated/verbatim string output is not analyzed"); return;
    }
    // Ternary conditions and comparison operands are not rendered literals.
    const question = tokens.findIndex((token) => op(token, ["?"]));
    if (question >= 0) {
      let depth = 0;
      for (let i = question + 1; i < tokens.length; i++) {
        if (op(tokens[i], ["?"])) depth++;
        if (op(tokens[i], [":"])) {
          if (depth) depth--;
          else { this.render(tokens.slice(question + 1, i), kind); this.render(tokens.slice(i + 1), kind); return; }
        }
      }
      this.limit(tokens[question].start, "Incomplete conditional expression"); return;
    }
    for (const operators of [["||", "??"], ["&&"]]) {
      const index = tokens.findIndex((token) => op(token, operators));
      if (index >= 0) {
        if (tokens[index].value !== "&&") this.render(tokens.slice(0, index), kind);
        this.render(tokens.slice(index + 1), kind); return;
      }
    }
    if (tokens.some((token) => op(token, ["===", "!==", "==", "!=", "<", ">", "<=", ">="])) ||
      tokens.some((token) => token.type === "id" && ["in", "instanceof", "is"].includes(token.value))) return;
    for (const operator of ["+", "~", ...(this.dialect === "blade" ? ["."] : [])]) {
      const index = tokens.findIndex((token) => op(token, [operator]));
      if (index >= 0) { this.render(tokens.slice(0, index), kind); this.render(tokens.slice(index + 1), kind); return; }
    }
    const pipe = tokens.findIndex((token) => op(token, ["|"]));
    if (pipe >= 0) {
      const filters = tokens.filter((token, i) => i > 0 && op(tokens[i - 1], ["|"]) && token.type === "id");
      if (filters.some((token) => ["trans", "transchoice", "translate", "transloco"].includes(token.value))) return;
      this.render(tokens.slice(0, pipe), kind);
      // Filters can synthesize text; don't interpret their arbitrary arguments as output.
      if (tokens.slice(pipe + 1).some((token) => token.type === "group")) this.limit(tokens[pipe].start, "Template filter arguments require runtime analysis");
      return;
    }
  }

  tag(start, end, source, jsx) {
    let i = start + 1;
    const closing = source[i] === "/";
    if (closing) i++;
    if (jsx && source[i] === ">") return { start, end: i + 1, name: "", closing, attrs: [], self: false };
    const match = /^[A-Za-z][\w:.-]*/.exec(source.slice(i));
    if (!match) return null;
    const name = match[0], attrs = [];
    i += name.length;
    while (i < end) {
      i = whitespace(source, i, end);
      if (source[i] === ">" || source.startsWith("/>", i)) return { start, end: i + (source[i] === "/" ? 2 : 1), name, closing, attrs, self: source[i] === "/" };
      if (jsx && source[i] === "{") {
        const group = this.lex(i + 1, end, { source, jsx: true }, "}");
        if (!group.closed) this.limit(i, "Unclosed JSX spread attribute");
        i = group.end; continue;
      }
      const key = /^[^\s=<>/"'`]+/.exec(source.slice(i));
      if (!key) { this.limit(start, `Malformed <${name}> tag`); return { start, end: i, name, attrs, closing, self: true }; }
      const attr = { name: jsx ? key[0] : key[0].toLowerCase(), start: i, value: "", from: i, to: i, bound: false };
      i = whitespace(source, i + key[0].length, end);
      if (source[i] === "=") {
        const valueStart = i + 1, nonSpace = whitespace(source, valueStart, end);
        const leadingHole = this.holes.find((hole) => hole.start >= valueStart && hole.start < nonSpace);
        i = leadingHole?.start ?? nonSpace;
        if (source[i] === "'" || source[i] === '"') {
          const quote = source[i++]; attr.from = i;
          while (i < end && source[i] !== quote) i++;
          attr.to = i;
          if (i === end) this.limit(attr.start, `Unclosed ${attr.name} attribute`); else i++;
        } else if (jsx && source[i] === "{") {
          attr.bound = true; attr.from = i + 1;
          const group = this.lex(i + 1, end, { source, jsx: true }, "}");
          if (!group.closed) this.limit(i, "Unclosed JSX attribute expression");
          attr.tokens = group.tokens; attr.to = group.closed ? group.end - 1 : group.end; i = group.end;
        } else {
          attr.from = i;
          if (jsx) this.limit(i, `Unquoted JSX ${attr.name} attribute`);
          while (i < end) {
            const hole = this.holes.find((item) => item.start === i);
            if (hole) { i = hole.end; continue; }
            if (/[\s>]/.test(source[i]) || source.startsWith("/>", i)) break;
            if (/[<"'=`]/.test(source[i])) this.limit(i, `Malformed unquoted ${attr.name} attribute`);
            i++;
          }
          attr.to = i;
          if (i === attr.from) this.limit(attr.start, `Missing ${attr.name} attribute value`);
        }
        attr.value = source.slice(attr.from, attr.to);
      }
      attrs.push(attr);
    }
    this.limit(start, `Unclosed <${name}> tag`);
    return { start, end, name, attrs, closing, self: true };
  }
  attributes(tag, translated, source) {
    const attrs = new Map(tag.attrs.map((attr) => [attr.name, attr]));
    const type = attrs.get("type") ?? attrs.get(":type") ?? attrs.get("v-bind:type") ?? attrs.get("[type]");
    const typeValue = type?.bound || (type && type.name !== "type")
      ? type.value.trim().match(/^(['"])([^'"]*)\1$/)?.[2] : type?.value;
    const button = tag.name.toLowerCase() === "input" && /^(button|submit|reset)$/i.test(typeValue ?? "");
    for (const attr of tag.attrs) {
      const angular = attr.name.startsWith("[") && attr.name.endsWith("]");
      const vue = /^(?:v-bind:|:)/.test(attr.name);
      const name = angular ? attr.name.slice(1, -1).replace(/^attr\./, "") : attr.name.replace(/^(?:v-bind:|:)/, "");
      const content = ["v-text", "v-html", "[textcontent]", "[innerhtml]"].includes(attr.name);
      if (!(TEXT_ATTRIBUTES.has(name) || (name === "value" && button) || content)) continue;
      if (attrs.has(`i18n-${name}`) || (content && translated)) continue;
      if (attr.bound || angular || vue || content) this.expression(attr.from, attr.to, "attribute", false, source, attr.tokens);
      else this.text(attr.from, attr.to, "attribute", false, source);
    }
  }
  text(start, end, kind, translated, source = this.view) {
    if (translated || end <= start) return;
    const segment = (from, to) => {
      let cursor = from;
      for (const hole of this.holes) {
        if (hole.start < from || hole.start >= to) continue;
        this.staticText(cursor, hole.start, kind, source);
        this.expression(hole.from, hole.to, kind === "attribute" ? kind : "expression");
        cursor = hole.end;
      }
      this.staticText(cursor, to, kind, source);
    };
    let cursor = start;
    for (const range of kind === "attribute" ? [] : this.translatedRanges) {
      if (range.end <= cursor || range.start >= end) continue;
      segment(cursor, Math.max(cursor, range.start));
      cursor = Math.min(end, range.end);
    }
    segment(cursor, end);
  }
  staticText(start, end, kind, source) {
    // Masks retain original newlines, but masked directives aren't findings.
    const segment = source.slice(start, end);
    for (const match of segment.matchAll(/&([a-z][\da-z]+);/gi)) {
      const name = match[1];
      if (!Object.hasOwn(NAMED_ENTITIES, name) && !Object.hasOwn(NAMED_ENTITIES, name.toLowerCase()) && !SYMBOL_ENTITIES.has(name.toLowerCase())) {
        this.limit(start + match.index, `Unsupported named entity ${match[0]} requires decoding`);
      }
    }
    for (const match of segment.matchAll(/[^\r\n]+/g)) {
      if (!wordText(match[0])) continue;
      const trimmed = match[0].trim();
      const from = start + match.index + match[0].indexOf(trimmed);
      this.add(from, from + trimmed.length, kind);
    }
  }
  markup(start, end, options = {}) {
    const source = options.source ?? this.view, stack = [];
    const active = () => !options.vue || stack.some((node) => node.active);
    const translated = () => stack.at(-1)?.translated ?? !!options.translated;
    let i = start, textStart = i;
    const flush = () => { if (active()) this.text(textStart, i, "text", translated(), source); };
    while (i < end) {
      if (source.startsWith("<!--", i)) {
        flush(); const stop = source.indexOf("-->", i + 4);
        if (stop < 0 || stop >= end) { this.limit(i, "Unclosed HTML comment"); i = end; }
        else i = stop + 3;
        textStart = i; continue;
      }
      if (options.jsx && source[i] === "{") {
        flush();
        const group = this.lex(i + 1, end, { source, jsx: true, translated: translated() }, "}");
        if (!group.closed) this.limit(i, "Unclosed JSX child expression");
        this.expression(i + 1, group.closed ? group.end - 1 : group.end, "expression", translated(), source, group.tokens);
        i = group.end; textStart = i; continue;
      }
      if (source[i] !== "<") { i++; continue; }
      if (/^<!DOCTYPE\b/i.test(source.slice(i))) {
        flush(); let stop = i + 2, quote = "";
        while (stop < end) {
          const char = source[stop];
          if (quote) { if (char === quote) quote = ""; }
          else if (char === '"' || char === "'") quote = char;
          else if (char === ">") break;
          stop++;
        }
        if (stop === end) this.limit(i, "Unclosed doctype");
        i = Math.min(end, stop + 1); textStart = i; continue;
      }
      const tag = this.tag(i, end, source, options.jsx);
      if (!tag) {
        if (/^<[/!?A-Za-z]/.test(source.slice(i))) this.limit(i, "Unsupported or malformed markup");
        i++; continue;
      }
      flush();
      const name = options.jsx ? tag.name : tag.name.toLowerCase();
      if (tag.closing) {
        if (tag.attrs.length || tag.self) this.limit(i, `Malformed closing </${name}> tag`);
        const match = stack.findLastIndex((node) => node.name === name);
        if (match < 0) this.limit(i, `Unexpected closing </${name}> tag`);
        else {
          for (const node of stack.slice(match + 1)) this.limit(node.start, `Unclosed <${node.name}> before </${name}>`);
          stack.length = match;
        }
      } else {
        const isActive = active() || (options.vue && stack.length === 0 && name === "template");
        const contentTranslated = translated() || translatesContent(tag.attrs, tag.name);
        if (isActive) this.attributes(tag, contentTranslated, source);
        const lang = tag.attrs.find((attr) => attr.name === "lang")?.value;
        const external = options.vue && stack.length === 0 && name === "template" && tag.attrs.some((attr) => attr.name === "src");
        const unsupportedLang = options.vue && stack.length === 0 && name === "template" && lang && lang.toLowerCase() !== "html";
        if (external) this.limit(i, "External Vue template src cannot be analyzed in this file");
        if (unsupportedLang) this.limit(i, `Unsupported Vue template language "${lang}". Only HTML templates can be checked.`);
        const raw = ["script", "style"].includes(name) || unsupportedLang ||
          (options.vue && stack.length === 0 && name !== "template");
        if (raw && !tag.self) {
          const close = new RegExp(`</${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*>`, "gi");
          close.lastIndex = tag.end;
          const match = close.exec(source);
          if (!match || match.index >= end) { this.limit(i, `Unclosed <${name}> element`); i = end; }
          else i = close.lastIndex;
          textStart = i;
          if (options.one && !stack.length) return i;
          continue;
        }
        if (!tag.self && (options.jsx || !VOID_ELEMENTS.has(name))) stack.push({ name, start: i, translated: contentTranslated, active: isActive });
      }
      i = Math.max(tag.end, i + 1); textStart = i;
      if (options.one && !stack.length) return i;
    }
    flush();
    for (const node of stack) this.limit(node.start, `Unclosed <${node.name || "fragment"}> element`);
    return i;
  }

  angular(tokens) {
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.type === "id" && token.value === "Component" && tokens[i + 1]?.value === "(") {
        const object = tokens[i + 1].tokens.find((item) => item.type === "group" && item.value === "{");
        const props = object?.tokens ?? [];
        for (let p = 0; p < props.length; p++) {
          const prop = props[p];
          const name = prop.type === "string" ? this.source.slice(prop.start + 1, prop.end - 1) : prop.value;
          if (name !== "template" || props[p + 1]?.value !== ":") continue;
          const value = props[p + 2], next = props[p + 3];
          if (value?.type !== "string" || (next && next.value !== ",")) {
            this.limit(prop.start, "Dynamic Angular inline template cannot be statically analyzed"); continue;
          }
          if (value.expressions.length) this.limit(value.start, "JavaScript interpolation in Angular inline template is not fully analyzed");
          const from = value.start + 1, to = value.end - 1;
          // Preserve source offsets; report escapes that need runtime decoding.
          let view = this.source;
          const edits = value.parts.slice(1).map((part, index) => [value.parts[index][1], part[0]]);
          for (const match of view.slice(from, to).matchAll(/\\(?:\r?\n|.)/g)) {
            const offset = from + match.index;
            if (/^\\['"`\\]$/.test(match[0])) edits.push([offset, offset + 1]);
            else if (/^\\[nrt]$/.test(match[0])) edits.push([offset, offset + 2]);
            else this.limit(offset, "Escaped Angular template character requires runtime decoding");
          }
          for (const [a, b] of edits.reverse()) view = view.slice(0, a) + blank(view.slice(a, b)) + view.slice(b);
          const child = new Scanner(this.source, this.patterns);
          child.view = view; child.prepare("vue", from, to);
          child.markup(from, to);
          this.found.push(...child.found); this.limited.push(...child.limited);
        }
      }
      if (token.tokens) this.angular(token.tokens);
    }
  }

  // Mask syntax to preserve offsets; evaluate holes only in rendered positions.
  prepare(dialect, start = 0, end = this.source.length) {
    this.dialect = dialect;
    const source = this.view, masks = [], blocks = [];
    const mask = (a, b) => masks.push([a, b]);
    const delimited = (at, opening, closing, quoted = true) => {
      let i = at + opening.length;
      const nesting = [], expression = opening.startsWith("{{") || opening === "{!!";
      while (i < end) {
        if (!nesting.length && source.startsWith(closing, i)) return i + closing.length;
        if (expression && "([{".includes(source[i])) {
          nesting.push({ "(": ")", "[": "]", "{": "}" }[source[i]]);
        } else if (expression && source[i] === nesting.at(-1)) nesting.pop();
        if (quoted && (source[i] === "'" || source[i] === '"' || source[i] === "`")) {
          const quote = source[i++];
          while (i < end && source[i] !== quote) { if (source[i] === "\\") i++; i++; }
        }
        i++;
      }
      this.limit(at, `Unclosed ${opening} template construct`); return end;
    };
    const groupEnd = (at) => {
      const group = this.lex(at + 1, end, { source }, { "(": ")", "[": "]", "{": "}" }[source[at]]);
      if (!group.closed) this.limit(at, `Unclosed ${source[at]} template expression`);
      return group.end;
    };
    const hole = (at, stop, from, to) => { mask(at, stop); this.holes.push({ start: at, end: stop, from, to }); };
    let i = start;
    while (i < end) {
      if (source.startsWith("<!--", i)) { i = delimited(i, "<!--", "-->", false); continue; }
      // Don't interpret server/Vue delimiters in raw script/style contents.
      if (/^<(?:script|style)\b/i.test(source.slice(i))) {
        const tag = this.tag(i, end, source, false);
        if (tag && !tag.self) {
          const close = new RegExp(`</${tag.name}\\s*>`, "gi"); close.lastIndex = tag.end;
          const found = close.exec(source); i = found ? close.lastIndex : end; continue;
        }
      }
      const comment = dialect === "blade" ? ["{{--", "--}}"] : dialect === "razor" ? ["@*", "*@"] : dialect === "twig" ? ["{#", "#}"] : null;
      if (comment && source.startsWith(comment[0], i)) {
        const stop = delimited(i, ...comment, false); mask(i, stop); i = stop; continue;
      }
      if (dialect !== "razor" && (source.startsWith("{{", i) || (dialect === "blade" && source.startsWith("{!!", i)))) {
        const open = source.startsWith("{!!", i) ? "{!!" : source.startsWith("{{{", i) && dialect === "blade" ? "{{{" : "{{";
        const close = open === "{!!" ? "!!}" : open === "{{{" ? "}}}" : "}}";
        const stop = delimited(i, open, close);
        let from = i + open.length, to = source.slice(stop - close.length, stop) === close ? stop - close.length : stop;
        if (dialect === "twig" && source[from] === "-") from++;
        if (dialect === "twig" && source[to - 1] === "-") to--;
        hole(i, stop, from, to);
        i = stop; continue;
      }
      if (dialect === "twig" && source.startsWith("{%", i)) {
        const stop = delimited(i, "{%", "%}");
        const body = source.slice(i + 2, stop - 2).replace(/^-|-$|^\s+|\s+$/g, "").trim();
        const word = /^\w+/.exec(body)?.[0] ?? "";
        const blockEnd = { trans: "endtrans", blocktrans: "endblocktrans", blocktranslate: "endblocktranslate", comment: "endcomment", raw: "endraw", verbatim: "endverbatim" }[word];
        if (blockEnd && !(word === "trans" && /^trans\s+['"]/.test(body))) {
          const closing = new RegExp(`\\{%[-]?\\s*${blockEnd}\\b[\\s\\S]*?%\\}`, "g"); closing.lastIndex = stop;
          const match = closing.exec(source);
          if (!match) this.limit(i, `Unclosed ${word} template block`);
          if (["raw", "verbatim"].includes(word)) this.limit(i, `${word} template block is not analyzed`);
          const blockStop = match ? closing.lastIndex : end;
          if (["trans", "blocktrans", "blocktranslate"].includes(word)) {
            mask(i, stop);
            this.translatedRanges.push({ start: stop, end: match?.index ?? end });
            if (match) mask(match.index, blockStop);
            i = stop;
          } else { mask(i, blockStop); i = blockStop; }
          continue;
        }
        if (["if", "for", "block", "with", "autoescape", "filter", "apply", "macro", "embed", "capture"].includes(word)) {
          blocks.push({ word, start: i });
          if (["filter", "apply", "macro", "capture"].includes(word)) this.limit(i, `${word} template block uses unsupported output semantics`);
        } else if (word.startsWith("end") && !["endtrans", "endblocktrans", "endblocktranslate"].includes(word)) {
          const node = blocks.pop();
          if (!node || `end${node.word}` !== word) this.limit(i, `Unmatched ${word} template directive`);
        } else if (!TWIG_DIRECTIVES.has(word)) this.limit(i, `Unsupported template directive: ${word || "(empty)"}`);
        mask(i, stop); i = stop; continue;
      }
      if (source.startsWith("<?", i)) {
        const stop = delimited(i, "<?", "?>");
        this.limit(i, "Embedded processing/PHP block is not analyzed"); mask(i, stop); i = stop; continue;
      }
      if ((dialect === "blade" || dialect === "razor") && source[i] === "@" && !/[\w.-]/.test(source[i - 1] ?? "")) {
        const at = i;
        if (source[i + 1] === "@") { mask(i, i + 1); i += 2; continue; }
        if (dialect === "razor" && source[i + 1] === "*") { i = delimited(i, "@*", "*@", false); mask(at, i); continue; }
        if (dialect === "razor" && source[i + 1] === ":") { mask(i, i + 2); i += 2; continue; }
        if (dialect === "razor" && ["(", "{"].includes(source[i + 1])) {
          i = groupEnd(i + 1);
          if (source[at + 1] === "(") hole(at, i, at + 2, i - 1);
          else {
            if (/<[A-Za-z]|\b(?:Write|WriteLiteral)\s*\(/.test(source.slice(at, i))) this.limit(at, "Razor code block containing output is not analyzed");
            mask(at, i);
          }
          continue;
        }
        if (dialect === "blade" && source.startsWith("@{{", i)) {
          i = delimited(i + 1, "{{", "}}"); mask(at, i);
          this.limit(at, "Escaped Blade interpolation requires its client-template grammar"); continue;
        }
        const match = /^[A-Za-z_][\w.]*/.exec(source.slice(i + 1));
        if (!match) { i++; continue; }
        const word = match[0]; i += word.length + 1;
        if (dialect === "blade" && ["php", "verbatim"].includes(word) && source[whitespace(source, i)] !== "(") {
          const stop = new RegExp(`@end${word}\\b`, "g"); stop.lastIndex = i;
          const found = stop.exec(source);
          if (!found) this.limit(at, `Unclosed @${word} block`);
          if (word === "verbatim") this.limit(at, "Blade verbatim block is not analyzed");
          i = found ? stop.lastIndex : end; mask(at, i); continue;
        }
        if (dialect === "razor" && (RAZOR_DIRECTIVES.has(word) || (word === "using" && source[whitespace(source, i)] !== "("))) {
          const newline = source.indexOf("\n", i); i = newline < 0 ? end : newline; mask(at, i); continue;
        }
        if (dialect === "razor" && ["code", "functions"].includes(word)) {
          i = whitespace(source, i); if (source[i] === "{") i = groupEnd(i);
          mask(at, i); continue;
        }
        if (dialect === "razor" && word === "section") {
          i = whitespace(source, i); i += /^\w+/.exec(source.slice(i))?.[0].length ?? 0;
          mask(at, i); continue;
        }
        if (dialect === "razor" && word === "await") {
          i = whitespace(source, i); i += /^[\w.]+/.exec(source.slice(i))?.[0].length ?? 0;
        }
        if (dialect === "razor" && word === "else") {
          const next = whitespace(source, i);
          if (/^if\b/.test(source.slice(next))) i = next + 2;
        }
        while (true) {
          const next = whitespace(source, i);
          if (source[next] === "(" || source[next] === "[") i = groupEnd(next);
          else if (source[i] === "." && /^[A-Za-z_]\w*/.test(source.slice(i + 1))) i += 1 + /^[A-Za-z_]\w*/.exec(source.slice(i + 1))[0].length;
          else break;
        }
        if (dialect === "blade") {
          const opening = BLADE_BLOCKS.has(word);
          if (opening) blocks.push({ word, start: at });
          else if (word.startsWith("end") && BLADE_BLOCKS.has(word.slice(3))) {
            const node = blocks.pop();
            if (!node || `end${node.word}` !== word) this.limit(at, `Unmatched @${word} directive`);
          }
          if (!BLADE_DIRECTIVES.has(word) && !(word.startsWith("end") && BLADE_DIRECTIVES.has(word.slice(3)))) this.limit(at, `Unsupported Blade directive: @${word}`);
        }
        if (dialect === "razor" && /^(?:Html\.(?:Raw|Partial|PartialAsync)|Write|WriteLiteral)$/.test(word)) {
          this.limit(at, `Razor @${word} output requires runtime analysis`);
        }
        if (dialect === "razor" && !RAZOR_CONTROL.has(word)) hole(at, i, at + 1, i);
        else mask(at, i);
        continue;
      }
      i++;
    }
    for (const block of blocks) this.limit(block.start, `Unclosed ${block.word} template block`);
    // Apply even overlapping masks without removing any source characters.
    const chars = source.split("");
    for (const [from, to] of masks) for (let j = from; j < to; j++) if (!/[\r\n]/.test(chars[j])) chars[j] = " ";
    this.view = chars.join("");
    if (dialect === "razor") {
      this.view = this.view.replace(/(^|[\n{}])[ \t]*(?:case\s+[^:\n]+:|default\s*:)|\b(?:break|continue)\s*;|\belse\s*(?:if\s*\([^)]*\)\s*)?(?=\{)/g, blank);
    }
  }
}

const TWIG_DIRECTIVES = new Set([
  "trans", "translate", "endtrans", "endblocktrans", "endblocktranslate", "load", "extends", "include", "import", "from", "set", "url", "static", "csrf_token",
  "else", "elif", "elseif", "empty", "plural", "pluralize", "do", "use", "flush", "debug", "now", "cycle", "firstof", "widthratio"
]);
const BLADE_BLOCKS = new Set([
  "if", "unless", "isset", "auth", "guest", "can", "cannot", "canany", "env", "production",
  "foreach", "forelse", "for", "while", "switch", "error", "once"
]);
const BLADE_DIRECTIVES = new Set([
  "if", "elseif", "else", "unless", "isset", "empty", "auth", "guest", "can", "cannot", "canany", "env", "production",
  "foreach", "forelse", "for", "while", "switch", "case", "default", "break", "continue", "php", "lang", "choice",
  "extends", "section", "yield", "show", "parent", "include", "includeIf", "includeWhen", "includeUnless", "includeFirst",
  "each", "component", "slot", "props", "aware", "inject", "push", "pushOnce", "prepend", "stack", "once",
  "csrf", "method", "error", "class", "style", "checked", "selected", "disabled", "readonly", "required", "json", "js", "vite"
]);
const RAZOR_CONTROL = new Set(["if", "else", "for", "foreach", "while", "switch", "lock", "try", "catch", "finally", "do", "using"]);
const RAZOR_DIRECTIVES = new Set([
  "page", "model", "namespace", "inject", "layout", "inherits", "implements", "attribute", "addTagHelper",
  "removeTagHelper", "tagHelperPrefix", "typeparam", "preservewhitespace", "rendermode", "formname"
]);
