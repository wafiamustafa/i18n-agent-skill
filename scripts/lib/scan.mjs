import path from "node:path";

export const TEXT_ATTRIBUTES = new Set([
  "title",
  "alt",
  "placeholder",
  "aria-label",
  "aria-description",
  "label"
]);

const TRANSLATION_COMPONENTS = new Set([
  "Trans",
  "FormattedMessage",
  "FormattedHTMLMessage"
]);

const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr"
]);

const CHECKABLE_EXTENSIONS = new Set([
  ".html", ".htm", ".vue", ".cshtml", ".twig",
  ".jinja", ".jinja2", ".j2", ".jsx", ".tsx", ".js", ".ts"
]);

const TEMPLATE_EXTENSIONS = {
  ".html": "twig",
  ".htm": "twig",
  ".jinja": "twig",
  ".jinja2": "twig",
  ".j2": "twig",
  ".twig": "twig",
  ".cshtml": "razor"
};

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  nbsp: "\u00a0",
  quot: '"',
  apos: "'"
};

export function supportsTranslationCheck(file) {
  const lower = file.toLowerCase();
  return (
    lower.endsWith(".blade.php") ||
    CHECKABLE_EXTENSIONS.has(path.extname(lower))
  );
}

export function hasUntranslatedText(file, content, patterns = []) {
  const lower = file.toLowerCase();
  if (lower.endsWith(".blade.php")) {
    return hasUntranslatedTemplateText("blade", content, patterns);
  }

  const extension = path.extname(lower);
  if (extension === ".vue") return hasUntranslatedHtmlText(content, patterns, true);

  const dialect = TEMPLATE_EXTENSIONS[extension];
  if (dialect) return hasUntranslatedTemplateText(dialect, content, patterns);

  return hasUntranslatedJsxText(content, patterns, extension !== ".ts");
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

// ---------- locating findings ----------

const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|#|<!--|\{#|\{\{--|@\*|--)/;

/**
 * Best-effort `path:line` pointers for a file already reported by
 * `hasUntranslatedText`. Detection stays authoritative at file level; this
 * re-runs the same detector per line so callers get somewhere to look. Lines
 * inside multi-line comments or `{% trans %}`/`@php` blocks can appear here.
 */
export function findUntranslatedLines(file, content, patterns = [], limit = 20) {
  const lower = file.toLowerCase();
  const extension = lower.endsWith(".blade.php") ? ".blade.php" : path.extname(lower);
  const findings = [];

  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length && findings.length < limit; index += 1) {
    const line = lines[index];
    if (!line.trim() || !hasWords(line) || COMMENT_LINE.test(line)) continue;

    let flagged = false;
    try {
      flagged = lineHasUntranslatedText(extension, line, patterns);
    } catch {
      flagged = false;
    }
    if (!flagged) continue;

    findings.push({ line: index + 1, text: line.trim().slice(0, 160) });
  }

  return findings;
}

function lineHasUntranslatedText(extension, line, patterns) {
  if (extension === ".blade.php") {
    return hasUntranslatedTemplateText("blade", line, patterns);
  }
  if (extension === ".vue") return hasUntranslatedHtmlText(line, patterns, false);

  const dialect = TEMPLATE_EXTENSIONS[extension];
  if (dialect) return hasUntranslatedTemplateText(dialect, line, patterns);

  return hasUntranslatedJsxText(line, patterns, extension !== ".ts");
}

// ---------- shared helpers ----------

export function hasWords(value) {
  return /\p{L}/u.test(value);
}

function decodeEntities(value) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, decimal) =>
      String.fromCodePoint(Number(decimal))
    )
    .replace(/&([a-z]+);/gi, (match, name) =>
      NAMED_ENTITIES[name.toLowerCase()] ?? match
    );
}

// Calls require runtime/data-flow analysis, so their arguments never count as
// rendered literals; only literals outside the call remain candidates.
function stripCallExpressions(expression) {
  let output = "";
  let index = 0;

  while (index < expression.length) {
    if (!/[A-Za-z_$]/.test(expression[index])) {
      output += expression[index];
      index += 1;
      continue;
    }

    let end = index + 1;
    while (end < expression.length && /[\w$]/.test(expression[end])) end += 1;
    while (expression[end] === "." || (expression[end] === "?" && expression[end + 1] === ".")) {
      const dot = expression[end] === "?" ? end + 1 : end;
      if (!/[A-Za-z_$]/.test(expression[dot + 1] ?? "")) break;
      end = dot + 2;
      while (end < expression.length && /[\w$]/.test(expression[end])) end += 1;
    }

    const start = skipWhitespaceAt(expression, end);
    if (expression[start] === "(") {
      output += "''";
      index = readBalancedGroup(expression, start, "(", ")").end;
      continue;
    }

    output += expression.slice(index, end);
    index = end;
  }

  return output;
}

// Strings used as comparison operands are conditions, not rendered output.
function stripComparisonOperands(source) {
  return source
    .replace(
      /(['"`])((?:\\.|(?!\1)[\s\S])*)\1(\s*(?<![=!<>])(?:===|!==|==|!=|<=|>=|<|>)(?![=>]))/g,
      "''$3"
    )
    .replace(
      /((?<![=!<>])(?:===|!==|==|!=|<=|>=|<|>)(?![=>]))\s*(['"`])((?:\\.|(?!\2)[\s\S])*)\2/g,
      "$1''"
    );
}

function hasLiteralExpression(expression, patterns = []) {
  if (/\|\s*(?:translate|transloco)\b/.test(expression)) return false;

  const source = applyUsagePatterns(stripCallExpressions(expression), patterns);

  for (const match of source.matchAll(/(['"`])((?:\\.|(?!\1)[\s\S])*)\1/g)) {
    if (hasWords(match[2])) return true;
  }

  return false;
}

function parseAttributes(raw) {
  const attributes = Object.create(null);
  const regex = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

  for (const match of raw.matchAll(regex)) {
    attributes[match[1]] = match[2] ?? match[3] ?? match[4] ?? "";
  }

  return attributes;
}

function translatesContent(attributes, tagName) {
  return (
    Object.hasOwn(attributes, "i18n") ||
    Object.hasOwn(attributes, "v-t") ||
    Object.hasOwn(attributes, "[translate]") ||
    Object.hasOwn(attributes, "transloco") ||
    Object.hasOwn(attributes, "[transloco]") ||
    (Object.hasOwn(attributes, "translate") &&
      !/^(?:yes|no)$/i.test(attributes.translate ?? "")) ||
    tagName === "i18n-t" ||
    TRANSLATION_COMPONENTS.has(tagName)
  );
}

// ---------- HTML / Vue ----------

export function hasUntranslatedHtmlText(html, patterns = [], templateOnly = false) {
  let source = html.replace(/{{([\s\S]*?)}}/g, (_, expression) =>
    hasLiteralExpression(expression, patterns) ? "UNTRANSLATED" : ""
  );

  source = source.replace(/<!--[\s\S]*?-->/g, "");
  source = source.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");

  if (templateOnly) {
    const template = extractVueTemplate(source);
    if (!template) return false;
    if (template.lang && template.lang.toLowerCase() !== "html") {
      throw new Error(
        `Unsupported Vue template language "${template.lang}". Only HTML templates can be checked.`
      );
    }
    source = template.inner;
  }

  const tagRegex = /<(\/?)([A-Za-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  const stack = [];
  let lastIndex = 0;
  let match;

  while ((match = tagRegex.exec(source))) {
    const [, closing, tagName, rawAttributes, selfClosing] = match;

    if (!currentTranslated(stack)) {
      const text = decodeEntities(source.slice(lastIndex, match.index));
      if (hasWords(text)) return true;
    }

    const attributes = parseAttributes(rawAttributes);
    const nodeTranslated =
      currentTranslated(stack) || translatesContent(attributes, tagName);

    if (!closing) {
      if (attributesHaveUntranslatedText(attributes, tagName, patterns)) {
        return true;
      }
    }

    if (closing) {
      stack.pop();
    } else if (!selfClosing && !VOID_ELEMENTS.has(tagName.toLowerCase())) {
      stack.push(nodeTranslated);
    }

    lastIndex = tagRegex.lastIndex;
  }

  if (!currentTranslated(stack)) {
    const tail = decodeEntities(source.slice(lastIndex));
    if (hasWords(tail)) return true;
  }

  return false;
}

function currentTranslated(stack) {
  return stack.length > 0 ? stack[stack.length - 1] : false;
}

function attributesHaveUntranslatedText(attributes, tagName, patterns) {
  const buttonInput =
    tagName.toLowerCase() === "input" &&
    /^(?:button|submit|reset)$/i.test(attributes.type ?? "");

  for (const [name, value] of Object.entries(attributes)) {
    const angularBinding = name.startsWith("[") && name.endsWith("]");
    const vueBinding = name.startsWith(":") || name.startsWith("v-bind:");
    const contentBinding = ["v-text", "v-html", "[textcontent]", "[innerhtml]"].includes(name);
    const bound = angularBinding || vueBinding || contentBinding;

    const attribute = angularBinding
      ? name.slice(1, -1).replace(/^attr\./, "")
      : vueBinding
        ? name.replace(/^(?:v-bind:|:)/, "")
        : name;

    const isTextAttribute = TEXT_ATTRIBUTES.has(attribute);
    const isButtonValue = attribute === "value" && buttonInput;

    if (!isTextAttribute && !isButtonValue && !contentBinding) continue;
    if (Object.hasOwn(attributes, `i18n-${attribute}`)) continue;

    if (bound ? hasLiteralExpression(value, patterns) : hasWords(decodeEntities(value))) {
      return true;
    }
  }

  return false;
}

function extractVueTemplate(source) {
  const opening = /<template\b([^>]*)>/i.exec(source);
  if (!opening) return null;

  const innerStart = opening.index + opening[0].length;
  const tagRegex = /<(\/?)template\b[^>]*>/gi;
  tagRegex.lastIndex = innerStart;

  let depth = 1;
  let inner;

  let match;
  while ((match = tagRegex.exec(source))) {
    if (match[1] === "/") {
      depth -= 1;
      if (depth === 0) {
        inner = source.slice(innerStart, match.index);
        break;
      }
    } else {
      depth += 1;
    }
  }

  if (inner === undefined) return null;

  const lang = /\blang\s*=\s*["']([^"']+)["']/i.exec(opening[1] ?? "");
  return { inner, lang: lang?.[1] };
}

// ---------- JSX / TSX / Angular inline templates ----------

export function hasUntranslatedJsxText(source, patterns = [], jsxEnabled = true) {
  const stripped = stripJsComments(source);

  if (angularInlineTemplateHasText(stripped, patterns)) return true;
  if (!jsxEnabled) return false;

  let markup = stripped.replace(
    /<(Trans|FormattedMessage|FormattedHTMLMessage)\b[^>]*>[\s\S]*?<\/\1\s*>/g,
    ""
  );

  for (const match of markup.matchAll(
    /\b(title|alt|placeholder|aria-label|aria-description|label)\s*=\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')/g
  )) {
    if (!insideTag(markup, match.index)) continue;
    if (hasWords(decodeEntities(match[2] ?? match[3] ?? ""))) return true;
  }

  for (const match of markup.matchAll(
    /\b(title|alt|placeholder|aria-label|aria-description|label)\s*=\s*\{([^}]*)\}/g
  )) {
    if (!insideTag(markup, match.index)) continue;
    if (hasLiteralExpression(match[2], patterns)) return true;
  }

  for (const match of markup.matchAll(/<input\b((?:[^>"']|"[^"]*"|'[^']*')*)\/?>/g)) {
    const attributes = parseAttributes(match[1]);
    if (!/^(?:button|submit|reset)$/i.test(attributes.type ?? "")) continue;
    if (hasWords(decodeEntities(attributes.value ?? ""))) return true;
  }

  for (const expression of childrenExpressions(markup)) {
    if (hasLiteralExpression(expression, patterns)) return true;
  }

  for (const match of markup.matchAll(
    /\{\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^`\\])*)`)\s*\}/g
  )) {
    const before = markup.slice(Math.max(0, match.index - 2), match.index);
    if (before.endsWith("=") || before.endsWith("${")) continue;
    if (hasWords(decodeEntities(match[1] ?? match[2] ?? match[3] ?? ""))) return true;
  }

  for (const match of markup.matchAll(/>([^<>{}]+)(?=<|\{)/g)) {
    const prefix = markup.slice(0, match.index + 1);
    if (!/<\/?[A-Za-z][^<>]*>\s*$/.test(prefix)) continue;

    const text = match[1].trim();
    if (!text) continue;
    if (/[=;(){}\[\]`]|&&|\|\||=>/.test(text)) continue;
    if (hasWords(decodeEntities(text))) return true;
  }

  return false;
}

function insideTag(markup, index) {
  return markup.lastIndexOf("<", index) > markup.lastIndexOf(">", index);
}

// JSX expression containers in children positions; values inside tags are attributes.
function childrenExpressions(markup) {
  const expressions = [];
  const tagRegex = /<(?:[^>"']|"[^"]*"|'[^']*')*>/g;
  let lastIndex = 0;
  let sawTag = false;

  const collect = (segment) => {
    let index = 0;
    while (index < segment.length) {
      if (segment[index] !== "{") {
        index += 1;
        continue;
      }
      const group = readBalancedGroup(segment, index, "{", "}");
      expressions.push(group.inner);
      index = group.end;
    }
  };

  let match;
  while ((match = tagRegex.exec(markup))) {
    if (sawTag) collect(markup.slice(lastIndex, match.index));
    sawTag = true;
    lastIndex = tagRegex.lastIndex;
  }
  if (sawTag) collect(markup.slice(lastIndex));

  return expressions;
}

function angularInlineTemplateHasText(source, patterns) {  if (!/(?:@Component\s*\(|Component\s*\()/.test(source)) return false;

  const regex =
    /template\s*:\s*(?:`([\s\S]*?)`|"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')/g;

  for (const match of source.matchAll(regex)) {
    const content = match[1] ?? match[2] ?? match[3];
    if (content && hasUntranslatedHtmlText(content, patterns, false)) return true;
  }

  return false;
}

function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/[^\n\r]*/g, "$1");
}

// ---------- Razor / Blade / Twig / Django templates ----------

const RAZOR_DIRECTIVES = new Set([
  "page", "model", "namespace", "inject", "layout", "inherits", "implements",
  "attribute", "addTagHelper", "removeTagHelper", "tagHelperPrefix", "typeparam",
  "preservewhitespace", "rendermode", "formname"
]);

const RAZOR_CONTROL = new Set([
  "if", "for", "foreach", "while", "switch", "lock", "try", "catch", "finally", "do"
]);

const TWIG_BLOCK_PAIRS = [
  ["blocktrans", "endblocktrans"],
  ["blocktranslate", "endblocktranslate"],
  ["comment", "endcomment"],
  ["verbatim", "endverbatim"],
  ["raw", "endraw"]
];

const QUOTED_STRING = /(['"`])((?:\\.|(?!\1)[\s\S])*)\1/g;

export function hasUntranslatedTemplateText(dialect, content, patterns = []) {
  const prepared =
    dialect === "razor" ? preprocessRazor(content, patterns) :
      dialect === "blade" ? preprocessBlade(content, patterns) :
        preprocessTwig(content, patterns);

  return hasUntranslatedHtmlText(prepared, patterns);
}

function applyUsagePatterns(expression, patterns) {
  let source = stripComparisonOperands(expression);
  for (const pattern of patterns) {
    const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
    source = source.replace(new RegExp(pattern.source, flags), "''");
  }
  return source;
}

function hasQuotedWords(expression) {
  for (const match of expression.matchAll(QUOTED_STRING)) {
    if (hasWords(match[2] ?? "")) return true;
  }
  return false;
}

function renderedLiteral(expression, patterns) {
  return hasQuotedWords(applyUsagePatterns(expression, patterns));
}

function skipWhitespaceAt(source, index) {
  let cursor = index;
  while (cursor < source.length && /\s/.test(source[cursor] ?? "")) cursor += 1;
  return cursor;
}

function skipQuotedString(source, index, quote) {
  let cursor = index + 1;
  while (cursor < source.length) {
    if (source[cursor] === "\\") {
      cursor += 2;
      continue;
    }
    if (source[cursor] === quote) {
      // C# verbatim strings escape quotes by doubling them.
      if (source[cursor + 1] === quote) {
        cursor += 2;
        continue;
      }
      return cursor + 1;
    }
    cursor += 1;
  }
  return source.length;
}

function readBalancedGroup(source, start, open, close) {
  let depth = 0;
  let cursor = start;

  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '"' || char === "'") {
      cursor = skipQuotedString(source, cursor, char);
      continue;
    }
    if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) {
        return { inner: source.slice(start + 1, cursor), end: cursor + 1 };
      }
    }
    cursor += 1;
  }

  return { inner: source.slice(start + 1), end: source.length };
}

function skipGroupIfPresent(source, index, open, close) {
  const start = skipWhitespaceAt(source, index);
  return source[start] === open ? readBalancedGroup(source, start, open, close).end : index;
}

function skipLineAt(source, index) {
  const newline = source.indexOf("\n", index);
  return newline === -1 ? source.length : newline;
}

function preprocessRazor(source, patterns) {
  let output = "";
  let index = 0;

  while (index < source.length) {
    const char = source[index];
    if (char !== "@") {
      output += char;
      index += 1;
      continue;
    }

    const next = source[index + 1];
    if (next === "@") {
      output += "@";
      index += 2;
      continue;
    }
    if (next === "*") {
      const end = source.indexOf("*@", index + 2);
      index = end === -1 ? source.length : end + 2;
      continue;
    }
    if (next === "{") {
      index = readBalancedGroup(source, index + 1, "{", "}").end;
      continue;
    }
    if (next === "(") {
      const group = readBalancedGroup(source, index + 1, "(", ")");
      output += renderedLiteral(group.inner, patterns) ? "UNTRANSLATED" : "";
      index = group.end;
      continue;
    }
    if (next === ":") {
      const end = skipLineAt(source, index);
      output += source.slice(index + 2, end);
      index = end;
      continue;
    }

    const identifier = /^[A-Za-z_][\w.]*/.exec(source.slice(index + 1, index + 80));
    if (!identifier) {
      output += char;
      index += 1;
      continue;
    }

    const word = identifier[0];
    let end = index + 1 + word.length;

    if (word === "code" || word === "functions") {
      const brace = skipWhitespaceAt(source, end);
      if (source[brace] === "{") {
        index = readBalancedGroup(source, brace, "{", "}").end;
        continue;
      }
    }

    end = skipGroupIfPresent(source, end, "[", "]");
    const afterParens = skipGroupIfPresent(source, end, "(", ")");
    const hadParens = afterParens !== end;
    end = afterParens;

    if (word === "using") {
      index = hadParens ? end : skipLineAt(source, end);
      continue;
    }
    if (RAZOR_DIRECTIVES.has(word)) {
      index = skipLineAt(source, end);
      continue;
    }
    if (word === "section") {
      const name = /^\s*[A-Za-z_]\w*/.exec(source.slice(end, end + 80));
      end += name ? name[0].length : 0;
      const brace = skipWhitespaceAt(source, end);
      index = source[brace] === "{" ? brace + 1 : end;
      continue;
    }
    if (word === "await") {
      end = skipWhitespaceAt(source, end);
      const expression = /^[A-Za-z_][\w.]*/.exec(source.slice(end, end + 80));
      if (expression) end += expression[0].length;
      end = skipGroupIfPresent(source, end, "(", ")");
      index = end;
      continue;
    }
    if (word === "else") {
      const keyword = skipWhitespaceAt(source, end);
      if (/^if\b/.test(source.slice(keyword, keyword + 8))) {
        end = skipGroupIfPresent(source, keyword + 2, "(", ")");
      }
      index = end;
      continue;
    }
    if (RAZOR_CONTROL.has(word)) {
      index = end;
      continue;
    }

    index = end;
  }

  return output
    .replace(/(^|[\n{}])[ \t]*case\s+[^:\n]+:/g, "$1")
    .replace(/(^|[\n{}])[ \t]*default\s*:/g, "$1")
    .replace(/\b(?:break|continue)\s*;/g, "")
    .replace(/\}\s*else\s*(?:if\s*\([^)]*\)\s*)?\{/g, "} {")
    .replace(/\belse\s*\{/g, "{");
}

function preprocessBlade(source, patterns) {
  const withoutBlocks = source
    .replace(/\{\{--[\s\S]*?--\}\}/g, "")
    .replace(/@php\b[\s\S]*?@endphp\b/gi, "")
    .replace(/@verbatim\b[\s\S]*?@endverbatim\b/gi, "");

  let output = "";
  let index = 0;

  while (index < withoutBlocks.length) {
    const char = withoutBlocks[index];
    if (char !== "@") {
      output += char;
      index += 1;
      continue;
    }

    const previous = withoutBlocks[index - 1];
    if (previous && /[\w.-]/.test(previous)) {
      output += char;
      index += 1;
      continue;
    }

    const next = withoutBlocks[index + 1];
    if (next === "@") {
      output += "@";
      index += 2;
      continue;
    }
    if (next === "{") {
      const end = withoutBlocks.indexOf("}}", index + 2);
      index = end === -1 ? withoutBlocks.length : end + 2;
      continue;
    }

    const identifier = /^[A-Za-z_]\w*/.exec(withoutBlocks.slice(index + 1, index + 64));
    if (!identifier) {
      output += char;
      index += 1;
      continue;
    }

    index = skipGroupIfPresent(withoutBlocks, index + 1 + identifier[0].length, "(", ")");
  }

  return output
    .replace(/\{!!([\s\S]*?)!!\}/g, (_, expression) => bladeEcho(expression, patterns))
    .replace(/\{\{\{([\s\S]*?)\}\}\}/g, (_, expression) => bladeEcho(expression, patterns))
    .replace(/\{\{([\s\S]*?)\}\}/g, (_, expression) => bladeEcho(expression, patterns));
}

function bladeEcho(expression, patterns) {
  const source = applyUsagePatterns(expression, patterns);
  if (/(?:^|[^\w$>])(?:__|trans|trans_choice|Lang::get|Lang::choice)\s*\(/.test(source)) return "";
  return hasQuotedWords(source) ? "UNTRANSLATED" : "";
}

function preprocessTwig(source, patterns) {
  let output = source.replace(/\{#[\s\S]*?#\}/g, "");

  // {% trans %} blocks only: the simple form carries its message inside the tag.
  output = output.replace(
    /\{%-?\s*trans\b(?!\s*['"])[^%]*?-?%\}[\s\S]*?\{%-?\s*endtrans\b[^%]*?-?%\}/g,
    ""
  );

  for (const [name, endName] of TWIG_BLOCK_PAIRS) {
    output = output.replace(
      new RegExp(
        `\\{%-?\\s*${name}\\b[^%]*?-?%\\}[\\s\\S]*?\\{%-?\\s*${endName}\\b[^%]*?-?%\\}`,
        "g"
      ),
      ""
    );
  }

  output = output.replace(/\{%-?[\s\S]*?-?%\}/g, "");

  return output.replace(/\{\{-?([\s\S]*?)-?\}\}/g, (_, expression) =>
    twigEcho(expression, patterns)
  );
}

function twigEcho(expression, patterns) {
  const source = applyUsagePatterns(expression, patterns);
  if (/\|\s*(?:trans|transchoice|translate)\b/.test(source)) return "";
  if (/(?:^|[^\w])(?:gettext|ngettext|pgettext|_)\(/.test(source)) return "";
  return hasQuotedWords(source) ? "UNTRANSLATED" : "";
}
