import test from "node:test";
import assert from "node:assert/strict";
import { hasIcuMessage, translationIssues } from "../scripts/lib/quality.mjs";

const ES = { sourceLocale: "en", targetLocale: "es" };
const errors = (source, target, options) => translationIssues(source, target, options).filter((issue) => issue.severity === "error");
function valid(source, target, options = ES) {
  assert.deepEqual(errors(source, target, options), []);
}
function invalid(source, target, code, options = ES) {
  const issues = errors(source, target, options);
  assert.ok(issues.length, "expected a structural error");
  if (code) assert.ok(issues.some((issue) => issue.code === code), JSON.stringify(issues));
}
const plural = "{count, plural, one {# file for {name}} other {# files for {name}}}";
const pluralEs = "{count, plural, one {# archivo de {name}} other {# archivos de {name}}}";

test("plain text, whitespace, punctuation, contractions and interpolation stay usable", () => {
  valid("Hello", "Hola");
  valid("", "");
  valid("  ", "");
  valid("123...", "123...");
  valid("Don't click {name}", "N'appuyez pas sur {name}");
  valid("{{first}} ${last} {user.name}", "{user.name} ${last} {{first}}");
  valid("Hello { name }", "Hola {name}");
  valid("A { to start and a } to finish", "Una { al inicio y } al final");
  valid("It's John's turn", "C'est le tour de Jean");
  valid("Use #1", "Usa el número 1");
});

test("nonstring provider results are errors without coercion or secret leakage", () => {
  const malicious = { toString() { throw new Error("must not coerce"); }, token: "private-provider-secret" };
  for (const value of [undefined, null, 123, true, [], ["Hola"], {}, { text: "Hola" }, malicious, Symbol("secret"), 1n]) {
    const issues = translationIssues("private-source-secret", value, ES);
    assert.deepEqual(issues, [{ severity: "error", code: "invalid-target", message: "Target must be a string." }]);
  }
  for (const source of [null, 42, {}, ["source"]]) invalid(source, "Hola", "invalid-source");
  invalid("Text", "", "empty-target");
  invalid("Text", " \n\t", "empty-target");
  invalid("", {}, "invalid-target");
});

test("placeholder identity, syntax and multiplicity are protected", () => {
  for (const placeholder of ["{name}", "{{name}}", "${name}", "{user.name}", "{0}", "{{ name, format }}", "${ 名字 }", "${$name}"]) {
    invalid(`Hello ${placeholder}`, "Hola", "placeholder-mismatch");
    invalid(`Hello ${placeholder}`, `Hola ${placeholder} ${placeholder}`, "placeholder-mismatch");
    invalid("Hello", `Hola ${placeholder}`, "placeholder-mismatch");
  }
  invalid("{first} {last}", "{first} {first}", "placeholder-mismatch");
  invalid("{name}", "{{name}}", "placeholder-mismatch");
  invalid("${name}", "${other}", "placeholder-mismatch");
  invalid("${名字}", "{名字}", "placeholder-mismatch");
  invalid("${ name }", "{ name }", "placeholder-mismatch");
  invalid("{{name}}", "{{name}", "placeholder-mismatch");
  invalid("Hello {name}", "Hola {name", "placeholder-mismatch");
  invalid("Hello", "Hola __I18N_0123456789abcdef0123456789abcdef_1__", "placeholder-mismatch");
  valid("The '{name}' entry", "La entrada '{name}'");
  invalid("The '{name}' entry", "La entrada '{other}'", "placeholder-mismatch");
  invalid("'{name}'", "nada", "placeholder-mismatch");
});

test("printf numbered/named arguments may reorder; positional arguments may not", () => {
  valid("%1$s: %2$04d %%", "%2$04d %% : %1$s");
  valid("%(name)s: %(count)d", "%(count)d : %(name)s");
  valid("%<name>s: %<count>d", "%<count>d : %<name>s");
  valid("%1$*2$.*3$f %4$s", "%4$s %1$*2$.*3$f");
  valid("%s %lld %.2f %zu", "%s et %lld et %.2f et %zu");
  invalid("%s %d", "%d %s", "printf-mismatch");
  invalid("%1$*s %2$*d", "%2$*d %1$*s", "printf-mismatch");
  invalid("%*.*f %s", "%s %*.*f", "printf-mismatch");
  invalid("%1$s %2$d", "%1$s %2$s", "printf-mismatch");
  invalid("%1$s", "%1$s %1$s", "printf-mismatch");
  invalid("%s", "", "printf-mismatch");
  invalid("100%%", "100%", "printf-mismatch");
  invalid("Plain", "Texto %s", "printf-mismatch");
});

test("HTML tokens and attributes remain exact and ordered; entities preserve counts", () => {
  valid('<a href="/x?q={q}" title="Don\'t > panic"><b>Hello</b></a> &amp; &#35;',
    '<a href="/x?q={q}" title="Don\'t > panic"><b>Hola</b></a> &#35; &amp;');
  valid("<!-- note -->Hello<br/>", "<!-- note -->Hola<br/>");
  for (const target of ["Hola", "<i>Hola</i>", "</b>Hola<b>", "<b>Hola</b><br>", '<b title="x">Hola</b>']) {
    invalid("<b>Hello</b>", target, "html-mismatch");
  }
  invalid('<a href="https://safe.example">Open</a>', '<a href="javascript:bad()">Abrir</a>', "html-mismatch");
  invalid("&amp; &#xA0; &nbsp;", "&amp; &#160; &nbsp;", "entity-mismatch");
  invalid("&amp;", "&amp;&amp;", "entity-mismatch");
  invalid("Hello", "Hola &copy;", "entity-mismatch");
  for (const malformed of ["<b", "<a href=\"oops>", "<!-- unfinished", "<b <i>text</i>"]) {
    invalid("Hello", malformed, "invalid-html");
    invalid(malformed, "Hola", "invalid-html");
  }
});

test("hasIcuMessage is a conservative typed-argument dispatch hint", () => {
  for (const text of [plural, "{d, date}", "{n, number, integer}", "{n, choice, 0#none|1#one}", "{n,plural", "{,plural,other{x}}", "{n, unknown}"]) {
    assert.equal(hasIcuMessage(text), true);
  }
  for (const text of [undefined, null, {}, "", "Don't", "{name}", "{{name}}", "${name}", "{{name, format}}", "'{n, plural, other {literal}}'", '<a title="{n,plural,other{x}}">Text</a>']) {
    assert.equal(hasIcuMessage(text), false);
  }
  assert.equal(hasIcuMessage("''{n,number}"), true, "doubled apostrophe does not open a quote");
  assert.equal(hasIcuMessage("'# {n,number}'"), true, "pound does not open a quote outside plural");
  assert.equal(hasIcuMessage("{n\n, number}"), true);
  invalid("{n\n,number}", "{n\n,number}}", "invalid-icu");
});

test("valid nested plural, select and ordinal messages can translate and reorder", () => {
  valid(plural, pluralEs);
  const source = "{gender, select, female {{count, plural, =0 {No files} one {# file for {name}} other {# files for {name}}}} male {His {name}} other {Their {name}}} {rank, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}";
  const target = "{rank, selectordinal, other {n.º #}} {gender, select, other {De {name}} male {De él {name}} female {{count, plural, other {# archivos de {name}} one {# archivo de {name}} =0 {Sin archivos}}}}";
  valid(source, target);
  valid("{n, number} on {d, date, short} at {t, time, long}", "{t, time, long} el {d,date,short}: {n,number}");
  valid("{n,plural,offset:1 =0 {None} =1 {You} one {You and # other} other {You and # others}}",
    "{n,plural,offset:1 other {Tú y # más} one {Tú y # más} =1 {Tú} =0 {Nadie}}");
});

test("argument variables, types, styles, duplication and removal are structural errors", () => {
  for (const [source, target] of [
    [plural, pluralEs.replace("count,", "total,")],
    [plural, pluralEs.replace("plural,", "selectordinal,")],
    ["{n, number}", "{n, date}"],
    ["{n, number, integer}", "{n, number, currency}"],
    ["{d,date,short}", "{d,date,long}"],
    ["{t,time,short}", "{t,time}"],
    ["{n,number}", "{n}"],
    ["{n,number}", "{n,number} {n,number}"],
    [plural, `${pluralEs} ${pluralEs}`],
    [plural, "Texto"],
    ["Text", pluralEs]
  ]) invalid(source, target, "icu-structure");
  valid("{n,number} {n,number} {d,date}", "{d,date} {n,number} {n,number}");
});

test("format styles are supported explicitly rather than accepting arbitrary grammar", () => {
  for (const [type, styles] of Object.entries({ number: ["integer", "currency", "percent"], date: ["short", "medium", "long", "full"], time: ["short", "medium", "long", "full"] })) {
    for (const style of styles) valid(`Value {x,${type},${style}}`, `Valor {x, ${type}, ${style}}`);
  }
  for (const value of ["{n,choice,0#none|1#one}", "{n,spellout}", "{n,number,::currency/USD}", "{d,date,yyyy-MM-dd}", "{n,number,unknown}", "{bad name,number}"]) {
    invalid(value, value, "unsupported-icu");
  }
  invalid("{n,number}", "{n,number,}", "invalid-icu");
});

test("malformed ICU is rejected in either source or target", () => {
  const malformed = [
    "{n,plural,one {One}}",
    "{n,select,a {A}}",
    "{n,selectordinal,one {First}}",
    "{n,plural,other {Many}",
    "{n,plural,other {Many}}}",
    "{n,plural,other Many}",
    "{n,plural,other {Many} other {Again}}",
    "{n,plural,=0 {None} =00 {Again} other {Many}}",
    "{n,plural,banana {Bad} other {Many}}",
    "{n,plural}",
    "{n,plural,}",
    "{n plural other {Many}}",
    "{n number}",
    "{n,number",
    "{n,plural,offset:-1 other {Many}}",
    "{n,plural,offset:one other {Many}}",
    "{n,plural,other {Many} offset:1 one {One}}",
    "{n,select,offset:1 other {Many}}",
    "{n,select,other {{m,plural,one {One}}}}",
    "{n,plural,other {Use {broken}}"
  ];
  for (const value of malformed) {
    invalid(plural, value, "invalid-icu");
    invalid(value, plural, "invalid-icu");
    invalid(value, value, "invalid-icu");
  }
});

test("offsets and explicit numeric selectors cannot be added, removed or changed", () => {
  const source = "{n,plural,offset:1 =0 {None} =1 {Only you} one {# guest} other {# guests}}";
  for (const target of [source.replace("offset:1", "offset:2"), source.replace("offset:1 ", ""), source.replace("=0 {None} ", ""), source.replace("=0", "=2"), source.replace("one {", "=3 {Three} one {")]) {
    invalid(source, target, "icu-structure");
  }
  valid("{n,plural,=0 {Zero} other {#}}", "{n,plural,offset:0 =00.0 {Cero} other {#}}");
  valid("{n,plural,offset:1.5 =-1.5 {Special} other {#}}", "{n,plural,offset:01.50 =-01.50 {Especial} other {#}}");
  invalid("{n,plural,=9007199254740992 {A} other {B}}", "{n,plural,=9007199254740993 {A} other {B}}", "icu-structure");
});

test("select labels, including prototype-like labels, must remain exact", () => {
  const source = "{gender,select,female {She} male {He} other {They}}";
  for (const target of [source.replace("female", "woman"), source.replace("male {He} ", ""), source.replace("other {", "new {New} other {")]) {
    invalid(source, target, "icu-structure");
  }
  valid("{x,select,__proto__ {A} constructor {B} other {C}}", "{x,select,constructor {BB} other {CC} __proto__ {AA}}");
});

test("extra locale-specific plural categories inherit protected other-branch structure", () => {
  valid(plural, "{count,plural,one {# файл для {name}} few {# файла для {name}} many {# файлов для {name}} other {# файла для {name}}}", { sourceLocale: "en", targetLocale: "ru" });
  valid(plural, "{count,plural,zero {# {name}} one {# {name}} two {# {name}} few {# {name}} many {# {name}} other {# {name}}}", { targetLocale: "ar" });
  invalid(plural, "{count,plural,one {# {name}} few {# {other}} many {# {name}} other {# {name}}}", "icu-structure", { targetLocale: "ru" });
  invalid(plural, "{count,plural,one {# {name}} few {# {name}} other {# {name}}}", "icu-plural-category", { targetLocale: "en" });
  invalid(plural, pluralEs.replace("other {", "two {# {name}} other {"), "icu-plural-category", { targetLocale: "es" });
});

test("source plural categories may be dropped only when unsupported by the target locale", () => {
  valid(plural, "{count,plural,other {{name}のファイル#件}}", { sourceLocale: "en", targetLocale: "ja" });
  valid("{n,selectordinal,one {#st} two {#nd} few {#rd} other {#th}}", "{n,selectordinal,one {#er} other {#e}}", { sourceLocale: "en", targetLocale: "fr" });
  invalid(plural, "{count,plural,other {# fichiers de {name}}}", "icu-structure", { targetLocale: "fr" });
  invalid(plural, plural, "icu-plural-category", { targetLocale: "ja" });
  for (const locale of [undefined, "not_a_locale", "zz", "", 123, {}]) {
    invalid(plural, "{count,plural,other {# {name}}}", "icu-structure", { targetLocale: locale });
    valid(plural, pluralEs, { targetLocale: locale });
  }
  // Unknown locales still cannot invent non-CLDR category labels.
  invalid(plural, pluralEs.replace("one", "single"), "invalid-icu", { targetLocale: "zz" });
});

test("cardinal and ordinal category validation use different Intl rules", () => {
  valid("{n,selectordinal,other {#th}}", "{n,selectordinal,one {#st} two {#nd} few {#rd} other {#th}}", { targetLocale: "en" });
  invalid("{n,plural,other {#}}", "{n,plural,two {#} other {#}}", "icu-plural-category", { targetLocale: "en" });
  invalid("{n,select,other {{m,plural,other {#}}}}", "{n,select,other {{m,plural,two {#} other {#}}}}", "icu-plural-category", { targetLocale: "en" });
});

test("protected tokens remain in the same branch, not merely in a global bag", () => {
  for (const [first, second] of [["{first}", "{second}"], ["{{first}}", "${second}"], ["%s", "%d"], ["<b>A</b>", "<i>B</i>"], ["&amp;", "&nbsp;"], ["#", "none"]]) {
    const source = `{n,plural,one {${first}} other {${second}}}`;
    invalid(source, `{n,plural,one {${second}} other {${first}}}`, "icu-structure");
  }
  invalid("{n,plural,other {<b>Hello</b> %s %d}}", "{n,plural,other {</b>Hola<b> %s %d}}", "icu-structure");
  invalid("{n,plural,other {%s %d}}", "{n,plural,other {%d %s}}", "icu-structure");
  valid("{n,plural,other {{a} {b} %1$s %2$d}}", "{n,plural,other {%2$d {b} %1$s {a}}}");
  invalid("{n,plural,other {{x,number}}}", "{x,number} {n,plural,other {}}", "icu-structure");
});

test("nested select inherits plural pound semantics, while nested plural has its own structure", () => {
  const source = "{n,plural,other {{g,select,a {# {x}} other {# {y}}} {m,plural,other {# {z}}}}}";
  valid(source, "{n,plural,other {{m,plural,other {{z} #}} {g,select,other {{y} #} a {{x} #}}}}");
  invalid(source, source.replace("a {# {x}}", "a {{x}}"), "icu-structure");
  invalid(source, source.replace("{m,plural", "{q,plural"), "icu-structure");
});

test("repeated complex arguments use one-to-one matching rather than losing duplicates", () => {
  const a = "{n,plural,other {{a}}}";
  const b = "{n,plural,other {{b}}}";
  valid(`${a} ${b}`, `${b} ${a}`);
  invalid(`${a} ${b}`, `${a} ${a}`, "icu-structure");
  invalid(`${a} ${a}`, a, "icu-structure");
  // A broad source fallback can match either target, but the second source
  // specifically needs the target that still has a one branch.
  const broad = "{n,plural,other {{b}}}";
  const specific = "{n,plural,one {{b}} other {{b}}}";
  valid(`${broad} ${specific}`, `${specific} ${broad}`, { targetLocale: "en" });
});

test("ICU apostrophe-friendly escaping and doubled apostrophes are parsed correctly", () => {
  valid("Don't: {n,plural,one {'#' # '{ignored}' {real}} other {It''s # {real}}}",
    "N'oubliez pas : {n,plural,other {C'est # {real}} one {'#' # '{literal}' {real}}}");
  valid("'{fake,plural,other {literal}}' {n,number}", "'{faux,plural,other {texte}}' {n,number}");
  valid("''{n,number} '{'literal'}'", "'{ 'texte'}' {n,number} ''");
  invalid("{n,plural,other {'#' #}}", "{n,plural,other {'#'}}", "icu-structure");
  invalid("{n,plural,other {'{name}'}}", "{n,plural,other {{name}}}", "icu-structure");
  valid("{n,number} '{literal", "{n,number} '{texte");
  valid("{n,number} '{literal''", "{n,number} '{texte''");
  invalid("{n,plural,other {'{literal}}", "{n,plural,other {text}}", "invalid-icu");
  valid("{n,plural,other {'{literal}' %s <b>Hello</b> &amp; ${name}}}",
    "{n,plural,other {'{texte}' %s <b>Hola</b> &amp; ${name}}}");
  invalid("{n,plural,other {'{%s}'}}", "{n,plural,other {'{%d}'}}", "icu-structure");
});

test("identical meaningful text is only a warning review candidate", () => {
  for (const text of ["Hello", "OK", "東京", "Hi {name}", "<b>Welcome</b>", plural]) {
    const issues = translationIssues(text, text, ES);
    assert.ok(issues.some((issue) => issue.code === "source-identical" && issue.severity === "warning"));
    assert.match(issues.find((issue) => issue.code === "source-identical").message, /review candidate, not proof/);
  }
  for (const text of ["", "123", "...!?", "{name}", "'{name}'", "{{name}}", "${name}", "%1$s %2$d", "<br>", "&nbsp;", "__I18N_0123456789abcdef0123456789abcdef_0__", "{n,number}", "{n,plural,one {#} other {#}}", "{g,select,female {{name}} other {{name}}}"]) {
    assert.deepEqual(translationIssues(text, text, ES), []);
  }
  for (const options of [{}, { sourceLocale: "en" }, { targetLocale: "es" }, { sourceLocale: "en", targetLocale: "en" }, { sourceLocale: "EN-us", targetLocale: "en-US" }, { sourceLocale: "auto", targetLocale: "es" }]) {
    assert.deepEqual(translationIssues("Hello", "Hello", options), []);
  }
});

test("explicit new untranslated markers are warning candidates, not ordinary TODO-like words", () => {
  for (const target of ["[TODO]", "[UNTRANSLATED] Hello", "__UNTRANSLATED__", "TODO: translate this", "[TRANSLATE ME]"]) {
    const issues = translationIssues("Hello", target, ES);
    assert.ok(issues.some((issue) => issue.code === "untranslated-marker" && issue.severity === "warning"));
  }
  for (const target of ["Todo está bien", "TODO", "A todo list", "Todo"]) {
    assert.deepEqual(translationIssues("Hello", target, ES), []);
  }
  assert.deepEqual(translationIssues("[TODO] Hello", "[TODO] Hola", ES), []);
  const nested = translationIssues("{n,plural,other {Text}}", "{n,plural,other {[TODO]}}", ES);
  assert.ok(nested.some((issue) => issue.code === "untranslated-marker"));
});

test("diagnostics never echo values, argument names, HTML attributes or invalid styles", () => {
  const secret = "private-source-token-123456789";
  for (const [source, target] of [
    [secret, { secret }],
    [`{${secret}}`, "Gone"],
    [`<a href="${secret}">Open</a>`, "Gone"],
    [`{x,number,${secret}}`, secret],
    [`{${secret},plural,other {A}}`, "{x,plural,one {B}}"],
    [secret, secret],
    ["Hello", `[TODO] ${secret}`]
  ]) {
    const issues = translationIssues(source, target, ES);
    assert.ok(issues.length);
    assert.ok(!JSON.stringify(issues).includes(secret));
    for (const issue of issues) {
      assert.deepEqual(Object.keys(issue).sort(), ["code", "message", "severity"]);
      assert.ok(["error", "warning"].includes(issue.severity));
      assert.equal(typeof issue.code, "string");
      assert.equal(typeof issue.message, "string");
      assert.ok(issue.message.length < 200);
    }
  }
});

test("pathological nesting, input size and duplicate matching fail with a bounded error", () => {
  let deep = "text";
  for (let index = 0; index < 100; index += 1) deep = `{n,select,other {${deep}}}`;
  invalid(deep, deep, "complexity-limit");
  invalid("x".repeat(200_001), "Hola", "complexity-limit");
  invalid("Hello", "x".repeat(200_001), "complexity-limit");
  const tooManyTokens = "{x}".repeat(10_001);
  invalid(tooManyTokens, tooManyTokens, "complexity-limit");
  const repeated = "{n,select,other {x}}".repeat(129);
  invalid(repeated, repeated, "complexity-limit");
});

test("adversarial near-token strings do not trigger unbounded regex backtracking", () => {
  const nearPrintf = `%${"0".repeat(100_000)}!`;
  valid(nearPrintf, nearPrintf);
  invalid("Hello", "<a".repeat(20_000), "invalid-html");
  invalid("Hello", "<!--".repeat(10_000), "invalid-html");
});

test("deterministic malformed-input smoke test does not throw or leak text", () => {
  let seed = 123456;
  const parts = ["{", "}", "'", "''", "#", "offset:", "other", "plural", ",", "<b>", "%s", "${x}", "private-secret", " "];
  for (let sample = 0; sample < 300; sample += 1) {
    let value = "";
    for (let index = 0; index < 15; index += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      value += parts[seed % parts.length];
    }
    const issues = translationIssues(plural, value, ES);
    assert.ok(Array.isArray(issues));
    assert.ok(!JSON.stringify(issues).includes("private-secret"));
  }
});
