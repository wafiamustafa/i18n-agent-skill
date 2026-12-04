import test from "node:test";
import assert from "node:assert/strict";
import {
  scanTranslationSource, hasUntranslatedText, findUntranslatedLines,
  hasUntranslatedHtmlText, hasUntranslatedJsxText, hasUntranslatedTemplateText,
  supportsTranslationCheck, collectUsedKeys
} from "../scripts/lib/scan.mjs";

function scan(file, source, expected, patterns = []) {
  const result = scanTranslationSource(file, source, patterns);
  assert.deepEqual(result.limitations, [], JSON.stringify(result));
  assert.deepEqual(result.findings.map((finding) => finding.text), expected, JSON.stringify(result));
  for (const finding of result.findings) {
    assert.ok(finding.line >= 1 && finding.column >= 1);
    assert.ok(["text", "attribute", "expression"].includes(finding.kind));
    assert.ok(["high", "heuristic"].includes(finding.confidence));
  }
  return result;
}

// Golden fixtures exercise every supported extension, without generated files.
const golden = [
  ["html", `<!doctype html>\n<!-- Hidden words\n<p>Not rendered</p> -->\n<script>const html = '<p>Not rendered</p>';</script>\n<style>.x::after { content: 'not UI here'; }</style>\n<div i18n><b>Translated</b><img alt="Picture"></div>\n<input type="submit" value="Send">\n<p>Hello &amp; welcome</p>`, ["Picture", "Send", "Hello & welcome"]],
  ["htm", `<main><span translate>message.key</span><p title='Greater > less <'>Hello</p></main>`, ["Greater > less <", "Hello"]],
  ["vue", `<script setup>const example = '<template><p>Fake</p></template>';</script>\n<template>\n  <template v-if="ok"><p>{{ ok ? 'Hello' : $t('bye') }}</p></template>\n  <i18n-t keypath="welcome"><b>Localized child</b><img alt="Photo"></i18n-t>\n  <p v-t="'key'" title="Tooltip">Translated</p>\n</template>\n<style>.x { content: 'Ignored'; }</style>\n<i18n>{"en":{"message":"Ignored"}}</i18n>`, ["Hello", "Photo", "Tooltip"]],
  ["jsx", `const example = '<p>Fake</p>';\n// <p>Fake</p>\n/* <p>Fake</p> */\nexport const Page = () => <><p>Hello</p>{ok && 'Continue'}<Trans><span>Translated</span><img alt="Photo" /></Trans></>;`, ["Hello", "Continue", "Photo"]],
  ["tsx", `type Props = { title: string };\nexport const Page = ({title}: Props) => <section title={title}><span>{title === "a" ? "First" : "Second"}</span><input type="button" value="Save" /></section>;`, ["First", "Second", "Save"]],
  ["js", `const notUI = "<h1>Ignore</h1>"; export const Page = () => <p>{'Rendered'}</p>;`, ["Rendered"]],
  ["ts", `const text = '<p>Ignore</p>';\n@Component({template: \`\n  <div i18n>Translated</div>\n  <p>{{ ok ? 'Inline' : label }}</p>\n\`})\nclass Page {}`, ["Inline"]],
  ["blade.php", `{{-- Hidden\n<p>Hidden</p> --}}\n@php\n  $text = 'Code';\n@endphp\n@if ($ok)\n<p title="Tooltip">{{ __('key') }} {{ $ok ? 'Yes' : 'No' }}</p>\n{!! trans('key') !!}\n@lang('key')\n@endif`, ["Tooltip", "Yes", "No"]],
  ["cshtml", `@page\n@model App.PageModel\n@* Hidden\n<p>Hidden</p> *@\n@{ var code = "Not UI"; }\n@if (Model.Ready) {\n<p>@Localizer["key"] @("Hello")</p>\n} else {\n<p>Fallback</p>\n}`, ["Hello", "Fallback"]],
  ["twig", `{# Hidden\n<p>Hidden</p> #}\n{% trans %}Translated\n<p>Translated</p>{% endtrans %}\n{% if ready %}<p>{{ 'Welcome'|trans }} {{ 'Hello' }}</p>{% endif %}`, ["Hello"]],
  ["jinja", `{% if ready %}<p>{{ gettext('key') }}{{ 'Hello' }}</p>{% endif %}`, ["Hello"]],
  ["jinja2", `{% block content %}<p>{{ _('key') }}</p><p>Hello</p>{% endblock %}`, ["Hello"]],
  ["j2", `{% load i18n %}{% blocktranslate %}Translated{% endblocktranslate %}<p>{{ 'Hello' }}</p>`, ["Hello"]]
];
for (const [extension, source, expected] of golden) {
  test(`golden ${extension} fixture`, () => scan(`Page.${extension}`, source, expected));
}

const negatives = [
  ["html", `<section i18n><span>First<br>Second</span><em>Third</em></section><input type="text" value="Not a label"><p i18n-title title="Translated">{{ label }}</p>`],
  ["htm", `<p translate="no">&hellip; &nbsp; &#x2026; &#160; 123 &lt; &gt;</p>`],
  ["vue", `<script>const s = '<p>Not UI</p>'; const t = { template: '<p>Not UI</p>' };</script><template><p :title="title">{{ state === 'active' }}</p><p v-text="label"/><template v-if="ok"><span>{{ $t('hello') }}</span></template></template>`],
  ["jsx", `const data = { title: 'Not UI', placeholder: "Not UI" }; const s = "<p>Not UI</p>"; const t = \`<b>Not UI</b>\`; const re = /<p>Not UI<\\/p>/; // <div>Not UI</div>\nconst X = () => <><p>{name}{t('hello')}{state === 'active'}{'ready' !== state}</p><FormattedMessage id="key">Localized</FormattedMessage></>;`],
  ["tsx", `const generic = <T,>(x: T) => x; const result = a < b && b > c; const X = () => <p>{(state === 'a') && label}{(state > 'b') || t('key')}{lookup({ key: 'not output' })}</p>;`],
  ["js", `const ComponentExample = 'Component({template: "<p>Not UI</p>"})'; const config = { template: '<p>Not Angular</p>' }; const object = { title: 'Not a JSX attr' };`],
  ["ts", `const example = '<b>Ignore</b>'; @Component({template: '<p i18n-title title="Translated">{{ label }}</p>'}) class X {}`],
  ["blade.php", `@php $s = 'Not UI'; @endphp @if ($x === 'condition')<p>{{ __('key') }}{!! trans_choice('key', 2) !!}{{ $name }}</p>@endif`],
  ["cshtml", `@model App.Model\n@using App.Helpers\n@code { public string Text = "Not UI"; }\n<p>@Localizer["key"] @(localize("key")) @Model.Name</p>`],
  ["twig", `{% trans 'key' %}{% if name == 'condition' %}<p>{{ name }}{{ _('key') }}{{ 'key'|trans }}</p>{% endif %}`],
  ["jinja", `{# Not UI #}<p>{{ gettext('key') }}{{ name }}</p>`],
  ["jinja2", `{% for item in items %}<p>{{ item.name }}</p>{% endfor %}`],
  ["j2", `{% comment %}<p>Ignore</p>{% endcomment %}{% blocktrans %}Localized{% endblocktrans %}`]
];
for (const [extension, source] of negatives) {
  test(`negative ${extension} fixture`, () => scan(`Page.${extension}`, source, []));
}

test("multiline attributes and nested translation wrappers keep independent attributes", () => {
  const source = `<div i18n>\n  <span><b>Translated</b></span>\n  <input\n    placeholder="Enter > your name"\n    i18n-title title="Translated"\n  >\n</div>\n<p>Outside</p>`;
  const result = scan("page.html", source, ["Enter > your name", "Outside"]);
  assert.deepEqual(result.findings.map(({ line, column }) => [line, column]), [[4, 18], [8, 4]]);
  scan("page.tsx", `<Trans title="Wrapper title"><Trans><b>Translated</b></Trans><span title={'Child title'}>{ready && <b>Localized</b>}</span></Trans>`, ["Wrapper title", "Child title"]);
});

test("JSX delimiters, fragments, nested groups and callback markup", () => {
  scan("page.jsx", `const X = () => <>{ok && <b>One</b>}{ok ? <i>Two</i> : <i>Three</i>}<p>{condition({nested: {x: 'ignore'}}) ? ('Four') : 'Five'}</p>{items.map(x => <p>Six</p>)}</>;`, ["One", "Two", "Three", "Four", "Five", "Six"]);
  scan("page.jsx", `const X = () => <><p>{/* A comment with } <p>Not UI</p> */ 'Hello'}</p><p>{/a{2}[}]/.test(x) ? 'Match' : 'Other'}</p></>;`, ["Hello", "Match", "Other"]);
});

test("rendered expressions distinguish conditions, arguments, keys and values", () => {
  scan("page.jsx", `const X = () => <p>{((value) === ('not UI'))}{value < 'not UI'}{value >= 'not UI'}{!('not UI')}{typeof 'not UI'}{({ label: 'not UI' }).label}{get('not UI')}{ready && ('Yes')}{label || 'Fallback'}{label ?? 'Missing'}{ready ? 'One' : other ? 'Two' : 'Three'}{'Prefix ' + name}</p>;`, ["Yes", "Fallback", "Missing", "One", "Two", "Three", "Prefix"]);
});

test("escapes, template literal chunks and regexes never expose source markup", () => {
  scan("page.jsx", String.raw`const re = /[<>/]{2}abc/gi; const s = "\"<p>Fake</p>"; const X = () => <p>{"It\"s real"}{'It\'s real'}{` + '`Hello ${name}, ${ready ? "friend" : "guest"}`' + String.raw`}{'\u0048\x69'}</p>;`, ['It"s real', "It's real", "Hello", "friend", "guest", "Hi"]);
});

test("custom patterns are honored without mutating their state or suppressing neighbors", () => {
  const pattern = /messages\[['"](?<key>[^'"]+)['"]\]/g;
  pattern.lastIndex = 8;
  scan("page.jsx", `<p>{messages['home']}{ready ? messages['yes'] : 'Untranslated'}</p>`, ["Untranslated"], [pattern]);
  scan("page.html", `<p>{{ 'Custom key' }}</p><p>{{ 'Visible' }}</p>`, ["Visible"], [/'Custom key'/g]);
  assert.equal(pattern.lastIndex, 8);
  assert.deepEqual([...collectUsedKeys("messages['one'] messages['two']", [pattern])], ["one", "two"]);
});

test("Vue binding literals, nested templates and original source offsets", () => {
  const source = `<script>\nconst text = '<template>Not UI</template>';\n</script>\n<template>\n  <template v-if="ok">\n    <div :title="ready ? 'First' : t('key')" v-text="'Body'"></div>\n  </template>\n</template>`;
  const result = scan("Page.vue", source, ["First", "Body"]);
  assert.deepEqual(result.findings.map(({ line }) => line), [6, 6]);
  scan("Page.vue", `<template><p v-t="'key'" v-text="'Translated'" :title="'Untranslated'"/></template>`, ["Untranslated"]);
});

test("Angular only scans actual Component metadata and preserves inline offsets", () => {
  const source = `// Component({template: '<p>Ignored</p>'})\nconst fake = {template: '<p>Ignored</p>'};\n@Component({\n template: \`\n <p i18n>Localized</p>\n <input [placeholder]="ready ? 'Prompt' : label">\n <p>{{ 'key' | translate }}</p>\n <p>Hello</p>\n \`\n}) class Page {}`;
  const result = scan("page.ts", source, ["Prompt", "Hello"]);
  assert.deepEqual(result.findings.map(({ line }) => line), [6, 8]);
  scan("page.ts", String.raw`@Component({template: "<p title=\"Tooltip\">Hello</p>"}) class Page {}`, ["Tooltip", "Hello"]);
});

test("server masking retains CRLF lines, columns and all rendered literals", () => {
  for (const [file, prefix, body] of [
    ["page.blade.php", "{{-- Hidden\r\nHidden --}}\r\n@php\r\n$x = 'Not UI';\r\n@endphp\r\n", "{{ __('key') . 'Visible' }}"],
    ["page.twig", "{# Hidden\r\nHidden #}\r\n{% trans %}\r\nTranslated\r\n{% endtrans %}\r\n", "{{ 'Visible' }}"],
    ["page.cshtml", "@* Hidden\r\nHidden *@\r\n@{\r\nvar x = \"Not UI\";\r\n}\r\n", '@("Visible")']
  ]) {
    const source = `${prefix}<p title="Tooltip">${body}</p>`;
    const result = scan(file, source, ["Tooltip", "Visible"]);
    for (const finding of result.findings) {
      assert.equal(finding.line, 6);
      assert.equal(source.split("\r\n")[5].slice(finding.column - 1, finding.column - 1 + finding.text.length), finding.text);
    }
  }
});

test("server delimiters inside quoted expressions do not end the expression", () => {
  scan("page.twig", `<p>{{ ready ? 'a }} b' : 'Other' }}</p>`, ["a }} b", "Other"]);
  scan("page.blade.php", `<p>{!! ready ? 'a !!} b' : 'Other' !!}</p>`, ["a !!} b", "Other"]);
  scan("page.cshtml", `<p>@(ready ? "a ) b" : "Other")</p>`, ["a ) b", "Other"]);
});

test("entities do not fabricate words or tags, and invalid entities cannot crash", () => {
  scan("page.html", `<p>&lt;b&gt;Hello&lt;/b&gt;</p><p>&hellip;&copy;&#x110000;&#999999999999;</p><p>&#72;&#x69;</p>`, ["<b>Hello</b>", "Hi"]);
  scan("page.jsx", `<p title="&quot;Hello&quot;">&amp; &nbsp; &#x2026;</p>`, ['"Hello"']);
});

test("all findings are returned; legacy wrappers only cap their presentation", () => {
  const source = Array.from({ length: 35 }, (_, i) => `<p>Label ${i}</p>`).join("\n");
  const result = scanTranslationSource("page.html", source);
  assert.equal(result.findings.length, 35);
  assert.equal(hasUntranslatedText("page.html", source), true);
  assert.equal(findUntranslatedLines("page.html", source).length, 20);
  assert.equal(findUntranslatedLines("page.html", source, [], 2).length, 2);
  assert.deepEqual(findUntranslatedLines("page.html", source, [], 1), [{ line: 1, text: "<p>Label 0</p>" }]);
  assert.equal(hasUntranslatedHtmlText("<p>Hello</p>"), true);
  assert.equal(hasUntranslatedJsxText("const s = '<p>Not UI</p>';"), false);
  assert.equal(hasUntranslatedTemplateText("blade", "<p>{{ 'Hello' }}</p>"), true);
});

test("legacy pointers retain whole-file comment and translation context", () => {
  const source = `<div i18n>\n<p>Translated</p>\n</div>\n<!--\n<p>Comment</p>\n-->\n<p>Hello</p>`;
  assert.deepEqual(findUntranslatedLines("page.html", source), [{ line: 7, text: "<p>Hello</p>" }]);
});

const limited = [
  ["html", "<p>Hello", /Unclosed <p>/],
  ["html", '<p title="Hello>', /Unclosed title attribute/],
  ["html", "<div i18n><span>Translated</div><p>Hello</p>", /Unclosed <span>/],
  ["html", "<!-- Hidden", /Unclosed/],
  ["html", "<script>const x = 1", /Unclosed <script>/],
  ["vue", "<template>\n<p>Hello</p>", /Unclosed <template>/],
  ["vue", '<template lang="pug">p Hello</template>', /Unsupported Vue template language/],
  ["vue", '<template src="./template.html"/>', /External Vue/],
  ["jsx", "const X = () => <p>{'Hello'", /Unclosed/],
  ["jsx", "const X = () => <><p>Hello</p>", /Unclosed <fragment>/],
  ["ts", "@Component({template: getTemplate()}) class Page {}", /Dynamic Angular/],
  ["twig", "{% trans %}Hello", /Unclosed trans/],
  ["twig", "{% if ready %}<p>Hello</p>", /Unclosed if/],
  ["twig", "{% custom_output 'Hello' %}", /Unsupported template directive/],
  ["twig", "{% raw %}<p>Hello</p>{% endraw %}", /raw template block/],
  ["twig", "{% apply upper %}<p>Hello</p>{% endapply %}", /unsupported output semantics/],
  ["blade.php", "@php\n$x = 1;", /Unclosed @php/],
  ["blade.php", "@custom('Hello')", /Unsupported Blade directive/],
  ["cshtml", '@{ <p>Hello</p> }', /Razor code block containing output/],
  ["cshtml", '@(ready ? "Hello"', /Unclosed/],
  ["html", "<?php echo 'Hello'; ?>", /Embedded processing/],
  ["html", "<p>&Aopf;</p>", /Unsupported named entity/],
  ["txt", "Hello", /Unsupported source extension/]
];
for (const [extension, source, reason] of limited) {
  test(`limitation ${extension}: ${source.slice(0, 45)}`, () => {
    const result = scanTranslationSource(`Page.${extension}`, source);
    assert.ok(result.limitations.some((item) => reason.test(item.reason)), JSON.stringify(result));
    assert.ok(result.limitations.every((item) => Number.isInteger(item.line) && item.line > 0));
  });
}

test("malformed translated wrappers do not swallow later independent findings", () => {
  const result = scanTranslationSource("page.html", '<div i18n><span>Translated</div><p title="Tooltip">Hello</p>');
  assert.deepEqual(result.findings.map(({ text }) => text), ["Tooltip", "Hello"]);
  assert.equal(result.limitations.length, 1);
});

test("nested JSX branches are visited once rather than rescanned exponentially", () => {
  let source = "<span>Leaf</span>";
  for (let i = 0; i < 22; i++) source = `<div>{ready && ${source}}</div>`;
  const result = scan("page.jsx", `const Page = () => ${source}`, ["Leaf"]);
  assert.equal(result.findings.length, 1);
});

test("regex statements and string-bearing comparisons do not fabricate JSX", () => {
  scan("page.jsx", String.raw`if (ready) /<p>Not UI<\/p>/.test(value); if (ready) {} /<p>Not UI<\/p>/.test(value); const X = () => <p>{name > "a" ? 'Visible' : null}</p>;`, ["Visible"]);
  scan("page.jsx", `<p>{('Not rendered', 'Rendered')}{['One', 'Two']}</p>`, ["Rendered", "One", "Two"]);
});

test("template expression nesting and whitespace controls preserve findings", () => {
  scan("page.twig", `<p>{{- 'Trimmed' -}}{{ 'Yes' if state == 'not UI' else 'No' }}</p>`, ["Trimmed", "Yes", "No"]);
  scan("page.vue", `<template><p>{{ fn({a:{b:'not UI'}}) ? 'Yes' : 'No' }}</p></template>`, ["Yes", "No"]);
});

test("translated server blocks exempt content, not unrelated attributes", () => {
  scan("page.twig", `<div>Before {% trans %}<b title="Tooltip">Translated</b>{{ 'Translated literal' }}{% endtrans %} After</div>`, ["Before", "Tooltip", "After"]);
});

test("escaped entities are decoded once and common letter entities remain text", () => {
  scan("page.html", '<p>&amp;copy;</p><p>&eacute;&#65;</p><p>&alpha;</p>', ["&copy;", "éA", "α"]);
  scan("page.jsx", `<p>{'&copy;'}</p>`, ["&copy;"]);
  scan("page.html", '<!DOCTYPE html PUBLIC "identifier > still declaration"><p>Hello</p>', ["Hello"]);
});

test("truncated JSX and concrete unsupported server output cannot appear clean", () => {
  for (const [file, source, reason] of [
    ["page.jsx", "const X = () => <div", /Unclosed/],
    ["page.blade.php", "@if ($ready)<p>Hello</p>", /Unclosed if/],
    ["page.cshtml", '@($"Hello {name}")', /interpolated/],
    ["page.cshtml", '@Html.Raw("Hello")', /runtime analysis/]
  ]) {
    const result = scanTranslationSource(file, source);
    assert.ok(result.limitations.some((item) => reason.test(item.reason)), JSON.stringify(result));
  }
});

test("unquoted server attributes keep expression holes and coordinates", () => {
  const result = scan("page.twig", `<input title={{ 'Title' }} placeholder=Hi{{ name }}>`, ["Title", "Hi"]);
  assert.deepEqual(result.findings.map(({ column }) => column), [18, 40]);
  scan("page.cshtml", `<input title=@Localizer["key"]><p>@if (ready) {<b>@Model.Title</b>} @else if (other) {<b>Hello</b>}</p>`, ["Hello"]);
});

test("constant bound button types are checked without guessing dynamic types", () => {
  scan("page.jsx", `<><input type={'submit'} value={'Send'} /><input type={submit} value="Not known UI" /></>`, ["Send"]);
  scan("page.vue", `<template><input :type="'button'" :value="'Save'"></template>`, ["Save"]);
});

test("Angular dynamic interpolation is a limitation, not a hardcoded identifier", () => {
  const result = scanTranslationSource("page.ts", '@Component({template: `<p>${user.name}</p><p>Hello</p>`}) class Page {}');
  assert.deepEqual(result.findings.map(({ text }) => text), ["Hello"]);
  assert.ok(result.limitations.some(({ reason }) => /JavaScript interpolation/.test(reason)));
});

test("malformed attributes are reported instead of silently accepted", () => {
  for (const [file, source] of [["page.jsx", '<p title=Hello/>'], ["page.html", '<p title=foo<bar></p>'], ["page.html", '<p></p extra>']]) {
    assert.ok(scanTranslationSource(file, source).limitations.length > 0);
  }
});

test("limitations use original lines after multiline preprocessing", () => {
  const result = scanTranslationSource("page.blade.php", "{{--\nHidden\n--}}\n@php\n$x = 'Not UI';\n@endphp\n@custom('Hello')");
  assert.deepEqual(result.limitations, [{ line: 7, reason: "Unsupported Blade directive: @custom" }]);
});

test("supported extensions remain stable and case insensitive", () => {
  for (const [extension] of golden) assert.equal(supportsTranslationCheck(`Page.${extension.toUpperCase()}`), true);
  for (const extension of ["json", "md", "css", "php", "svelte"]) assert.equal(supportsTranslationCheck(`Page.${extension}`), false);
});
