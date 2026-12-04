import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  BASE_CONFIG,
  cleanup,
  readJson,
  run,
  tempProject,
  writeFiles
} from "./helpers.mjs";

const CONFIG = { "i18n-cli.config.json": JSON.stringify(BASE_CONFIG, null, 2) };
const LOCALES = {
  "locales/en.json": JSON.stringify({ welcome: { title: "Welcome" } }, null, 2),
  "locales/es.json": JSON.stringify({ welcome: { title: "Bienvenido" } }, null, 2)
};

function project(extra = {}) {
  return tempProject({ ...CONFIG, ...LOCALES, ...extra });
}

// ---------- argument parsing ----------

test("clustered short flags keep the value instead of storing true", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  const result = await run(cwd, [
    "add:key", "a.greeting", "-yv", "Hello there", "--no-translate"
  ]);

  assert.equal(result.code, 0, result.output);
  assert.equal(readJson(cwd, "locales/en.json").a.greeting, "Hello there");
});

test("a value flag in the middle of a cluster fails with guidance", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["add:key", "a.x", "-vy", "text", "--no-translate"]);

  assert.equal(result.code, 1);
  assert.match(result.output, /must come last when clustered/);
});

test("dash-leading values are accepted by --value", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  const result = await run(cwd, [
    "add:key", "a.count", "--value", "-5 items left", "--no-translate", "--yes"
  ]);

  assert.equal(result.code, 0, result.output);
  assert.equal(readJson(cwd, "locales/en.json").a.count, "-5 items left");
});

test("a real flag after --value is still rejected, with the = hint", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["add:key", "a.x", "--value", "--yes"]);

  assert.equal(result.code, 1);
  assert.match(result.output, /use --value=<value>/);
});

// ---------- check:translations ----------

test("one unparsable template does not discard the rest of the scan", async (t) => {
  const cwd = project({
    "src/Bad.vue": "<template lang=\"pug\">\n  p Hello there\n</template>\n",
    "src/Good.tsx": "export const A = () => <p>Hardcoded label</p>;\n"
  });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["check:translations", "--files", "src/**/*.{vue,tsx}"]);

  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /src\/Good\.tsx/);
  assert.match(result.output, /Incomplete analysis in 1 source region\(s\)/);
  assert.match(result.output, /src\/Bad\.vue:1: Unsupported Vue template language/);
});

test(
  "an unreadable file is skipped instead of aborting the scan",
  { skip: process.getuid?.() === 0 ? "root bypasses permission bits" : false },
  async (t) => {
    const cwd = project({
      "src/Locked.tsx": "export const A = () => <p>Cannot read me</p>;\n",
      "src/Good.tsx": "export const B = () => <p>Hardcoded label</p>;\n"
    });
    const locked = path.join(cwd, "src", "Locked.tsx");
    fs.chmodSync(locked, 0o000);
    t.after(() => {
      fs.chmodSync(locked, 0o644);
      cleanup(cwd);
    });

    const result = await run(cwd, ["check:translations", "--files", "src/**/*.tsx"]);

    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /src\/Good\.tsx/);
    assert.match(result.output, /Skipped 1 file\(s\)/);
    assert.match(result.output, /src\/Locked\.tsx: EACCES/);
  }
);

test("reported files carry line and snippet pointers", async (t) => {
  const cwd = project({
    "src/Page.tsx": "export const A = () => (\n  <div>\n    <p>Hardcoded label</p>\n  </div>\n);\n"
  });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["check:translations", "--files", "src/**/*.tsx"]);

  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /- src\/Page\.tsx\n\s+3: Hardcoded label \[text, high\]/);
});

test("--report does not claim success when the glob matches nothing", async (t) => {
  const cwd = project({
    "src/Page.tsx": "export const A = () => <p>Hardcoded label</p>;\n"
  });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, [
    "check:translations", "--files", "src/**/*.vue", "--report", "reports/check.json"
  ]);

  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /No supported source files found matching/);
  assert.doesNotMatch(result.output, /No untranslated text found/);
  assert.equal(readJson(cwd, "reports/check.json").scanned, 0);
});

test("generated build output is not scanned by the default glob", async (t) => {
  const cwd = project({
    ".next/static/chunk.js": "var x = '<div>Bundle text</div>';\n",
    "node_modules/dep/index.js": "var y = '<div>Dependency text</div>';\n",
    "src/Real.tsx": "export const A = () => <p>Real hardcoded text</p>;\n"
  });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["check:translations"]);

  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /src\/Real\.tsx/);
  assert.doesNotMatch(result.output, /\.next/);
  assert.doesNotMatch(result.output, /node_modules/);
});

test("--json emits machine-readable output and honours --ci", async (t) => {
  const cwd = project({
    "src/Page.tsx": "export const A = () => <p>Hardcoded label</p>;\n"
  });
  t.after(() => cleanup(cwd));

  const plain = await run(cwd, ["check:translations", "--files", "src/**/*.tsx", "--json"]);
  const payload = JSON.parse(plain.stdout);
  assert.equal(payload.scanned, 1);
  assert.equal(payload.reported, 1);
  assert.equal(payload.files[0].findings[0].line, 1);

  const ci = await run(cwd, [
    "check:translations", "--files", "src/**/*.tsx", "--json", "--ci"
  ]);
  assert.equal(ci.code, 1);
  assert.doesNotThrow(() => JSON.parse(ci.stdout));
});

test("--limit must be a positive integer", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["check:translations", "--limit", "abc"]);

  assert.equal(result.code, 1);
  assert.match(result.output, /--limit must be a positive integer/);
});

test("scanner CI fails closed on skipped files and empty scans", async (t) => {
  const cwd = project({ "src/Bad.vue": '<template lang="pug">p Hello</template>' });
  t.after(() => cleanup(cwd));
  for (const files of ["src/**/*.vue", "missing/**/*.html"]) {
    const result = await run(cwd, ["check:translations", "--files", files, "--json", "--ci"]);
    assert.equal(result.code, 1, result.output);
    assert.equal(JSON.parse(result.stdout).complete, false);
  }
});

test("explicitly matched unsupported files cannot produce a clean CI scan", async (t) => {
  const cwd = project({ "src/Clean.html": "<div></div>", "src/Missed.pug": "p Hello" });
  t.after(() => cleanup(cwd));
  const result = await run(cwd, ["check:translations", "--files", "src/**/*.{html,pug}", "--ci", "--json"]);
  assert.equal(result.code, 1, result.output);
  const report = JSON.parse(result.stdout);
  assert.equal(report.scanned, 2);
  assert.equal(report.complete, false);
  assert.equal(report.skipped[0].file, "src/Missed.pug");
});

test("JSON findings retain all matches despite the human display limit", async (t) => {
  const cwd = project({ "src/Many.html": '<p>Hello</p>\n<p>Goodbye</p>\n<p>Welcome</p>' });
  t.after(() => cleanup(cwd));
  const result = await run(cwd, ["check:translations", "--files", "src/**/*.html", "--json", "--limit", "1"]);
  const report = JSON.parse(result.stdout);
  assert.equal(report.files[0].findings.length, 3);
  assert.deepEqual(report.files[0].findings.map((finding) => finding.line), [1, 2, 3]);
});

test("quality audit detects existing empty, copied, placeholder and ICU defects without writes", async (t) => {
  const cwd = project({
    "locales/en.json": JSON.stringify({ empty: "Welcome", copied: "Good morning", token: "Hello {name}", icu: "{n, plural, one {One} other {# items}}" }),
    "locales/es.json": JSON.stringify({ empty: "", copied: "Good morning", token: "Hola", icu: "{n, plural, one {Uno}}" })
  });
  t.after(() => cleanup(cwd));
  const before = fs.readFileSync(`${cwd}/locales/es.json`, "utf8");
  const result = await run(cwd, ["check:quality", "--ci", "--json"]);
  assert.equal(result.code, 1, result.output);
  const report = JSON.parse(result.stdout);
  assert.equal(report.checked, 4);
  assert.ok(report.errors >= 3);
  assert.ok(report.warnings >= 1);
  assert.deepEqual(new Set(report.issues.map((issue) => issue.key)), new Set(["empty", "copied", "token", "icu"]));
  assert.equal(fs.readFileSync(`${cwd}/locales/es.json`, "utf8"), before);
});

test("quality audit accepts translated messages and reports without provider access", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));
  const result = await run(cwd, ["check:quality", "--ci", "--report", "reports/quality.json"]);
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(readJson(cwd, "reports/quality.json"), { checked: 1, errors: 0, warnings: 0, issues: [] });
  const repeat = await run(cwd, ["check:quality", "--report", "reports/quality.json"]);
  assert.equal(repeat.code, 1, "reports never overwrite existing files");
});

// ---------- clean:unused ----------

const UNUSED_PROJECT = {
  "src/uses.ts": "const a = t(\"used.one\");\n"
};

function unusedLocales(count) {
  const en = { used: { one: "Used" } };
  for (let index = 0; index < count; index += 1) en[`dead${index}`] = `Dead ${index}`;
  return {
    "locales/en.json": JSON.stringify(en, null, 2),
    "locales/es.json": JSON.stringify(en, null, 2)
  };
}

test("--json lists every unused key and deletes nothing", async (t) => {
  const cwd = tempProject({
    ...CONFIG,
    ...unusedLocales(30),
    ...UNUSED_PROJECT
  });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["clean:unused", "--files", "src/**/*.ts", "--json"]);

  assert.equal(result.code, 0, result.output);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.unusedKeys.length, 30);
  assert.equal(payload.unusedKeys.includes("used.one"), false);
  assert.equal(Object.keys(readJson(cwd, "locales/en.json")).length, 31);
});

test("--report writes the full list and leaves the files untouched", async (t) => {
  const cwd = tempProject({ ...CONFIG, ...unusedLocales(30), ...UNUSED_PROJECT });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, [
    "clean:unused", "--files", "src/**/*.ts", "--report", "reports/unused.json"
  ]);

  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /nothing was removed/);
  assert.equal(readJson(cwd, "reports/unused.json").unusedKeys.length, 30);
  assert.equal(Object.keys(readJson(cwd, "locales/en.json")).length, 31);
});

test("clean:unused refuses to run when the glob matches no files", async (t) => {
  const cwd = tempProject({ ...CONFIG, ...unusedLocales(30), ...UNUSED_PROJECT });
  t.after(() => cleanup(cwd));
  const before = readJson(cwd, "locales/en.json");

  const result = await run(cwd, ["clean:unused", "--files", "src/**/*.rb", "--yes"]);

  assert.equal(result.code, 1);
  assert.match(result.output, /every key would look unused/);
  assert.deepEqual(readJson(cwd, "locales/en.json"), before);
});

test("the truncated plan points at the full list", async (t) => {
  const cwd = tempProject({ ...CONFIG, ...unusedLocales(30), ...UNUSED_PROJECT });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["clean:unused", "--files", "src/**/*.ts"]);

  assert.equal(result.code, 2);
  assert.match(result.output, /\.\.\. and 10 more \(full list: --report <file> or --json\)/);
});

test("--yes applies the deletion and prunes emptied parents", async (t) => {
  const cwd = tempProject({
    ...CONFIG,
    "locales/en.json": JSON.stringify({ used: { one: "Used" }, gone: { a: "1" } }, null, 2),
    "locales/es.json": JSON.stringify({ used: { one: "Usado" }, gone: { a: "1" } }, null, 2),
    ...UNUSED_PROJECT
  });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["clean:unused", "--files", "src/**/*.ts", "--yes"]);

  assert.equal(result.code, 0, result.output);
  assert.deepEqual(readJson(cwd, "locales/en.json"), { used: { one: "Used" } });
});

// ---------- validate / key lifecycle ----------

test("validate exit codes: 2 without --yes, 1 in CI, 0 on dry run", async (t) => {
  const cwd = project({
    "locales/es.json": JSON.stringify({ legacy: { old: "uno" } }, null, 2)
  });
  t.after(() => cleanup(cwd));

  assert.equal((await run(cwd, ["validate"])).code, 2);
  assert.equal((await run(cwd, ["validate", "--ci"])).code, 1);
  assert.equal((await run(cwd, ["validate", "--ci", "--dry-run"])).code, 1);
  assert.equal((await run(cwd, ["validate", "--dry-run"])).code, 0);
});

test("validate fills missing keys and removes extra ones with empty parents pruned", async (t) => {
  const cwd = project({
    "locales/es.json": JSON.stringify({ legacy: { old: "uno" } }, null, 2)
  });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["validate", "--yes", "--no-translate"]);

  assert.equal(result.code, 0, result.output);
  assert.deepEqual(readJson(cwd, "locales/es.json"), { welcome: { title: "" } });
});

test("validate copies non-string default values verbatim instead of translating them", async (t) => {
  const cwd = project({
    "locales/en.json": JSON.stringify(
      { count: 42, flag: true, none: null, list: ["a"], greeting: "Hello" },
      null,
      2
    ),
    "locales/es.json": JSON.stringify({ count: "42", flag: "sí" }, null, 2)
  });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["validate", "--yes", "--no-translate"]);

  assert.equal(result.code, 0, result.output);
  assert.deepEqual(readJson(cwd, "locales/es.json"), {
    count: 42,
    flag: true,
    none: null,
    list: ["a"],
    greeting: ""
  });
});

test("validate distinguishes arrays and null without sending either to providers", async (t) => {
  const cwd = project({
    "locales/en.json": '{"list":["a"],"none":null}',
    "locales/es.json": '{"list":null,"none":["a"]}'
  });
  t.after(() => cleanup(cwd));
  const result = await run(cwd, ["validate", "--yes", "--no-translate"]);
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(readJson(cwd, "locales/es.json"), { list: ["a"], none: null });
});

test("add:key refuses an existing key and remove:key prunes empty parents", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  const duplicate = await run(cwd, [
    "add:key", "welcome.title", "-v", "Again", "--no-translate", "--yes"
  ]);
  assert.equal(duplicate.code, 1);
  assert.match(duplicate.output, /already exists/);

  const removed = await run(cwd, ["remove:key", "welcome.title", "--yes"]);
  assert.equal(removed.code, 0, removed.output);
  assert.deepEqual(readJson(cwd, "locales/en.json"), {});
});

test("structural conflicts are refused", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  const result = await run(cwd, [
    "add:key", "welcome.title.deeper", "-v", "x", "--no-translate", "--yes"
  ]);

  assert.equal(result.code, 1);
  assert.match(result.output, /Structural conflict/);
});

test("add:lang creates the file and keeps supportedLocales in sync", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["add:lang", "fr", "--from", "en", "--yes"]);

  assert.equal(result.code, 0, result.output);
  assert.deepEqual(readJson(cwd, "locales/fr.json"), { welcome: { title: "Welcome" } });
  assert.deepEqual(readJson(cwd, "i18n-cli.config.json").supportedLocales, [
    "en",
    "es",
    "fr"
  ]);
  assert.equal(
    readJson(cwd, "i18n-cli.config.json").localesPath,
    "./locales",
    "unrelated config fields must survive the rewrite"
  );
});

test("a locale file is written with 2-space indent, sorted keys and a trailing newline", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  await run(cwd, ["add:key", "b.second", "-v", "2", "--no-translate", "--yes"]);
  await run(cwd, ["add:key", "a.first", "-v", "1", "--no-translate", "--yes"]);

  const raw = await import("node:fs").then((fs) =>
    fs.readFileSync(`${cwd}/locales/en.json`, "utf8")
  );

  assert.ok(raw.endsWith("\n"));
  assert.match(raw, /\n  "a": \{/);
  assert.ok(raw.indexOf('"a"') < raw.indexOf('"b"'));
  assert.ok(raw.indexOf('"welcome"') > raw.indexOf('"b"'));
});

test("flat keyStyle is preserved", async (t) => {
  const cwd = tempProject({
    "i18n-cli.config.json": JSON.stringify({ ...BASE_CONFIG, keyStyle: "flat" }, null, 2),
    "locales/en.json": "{}\n",
    "locales/es.json": "{}\n"
  });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, [
    "add:key", "welcome.title", "-v", "Welcome", "--no-translate", "--yes"
  ]);

  assert.equal(result.code, 0, result.output);
  assert.deepEqual(readJson(cwd, "locales/en.json"), { "welcome.title": "Welcome" });
});

test("unknown commands and flags fail with exit 1", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  const unknownCommand = await run(cwd, ["bogus"]);
  assert.equal(unknownCommand.code, 1);
  assert.match(unknownCommand.output, /Unknown command/);

  const unknownFlag = await run(cwd, ["validate", "--nope"]);
  assert.equal(unknownFlag.code, 1);
  assert.match(unknownFlag.output, /Unknown flag/);
});

test("a missing config tells the agent how to create one", async (t) => {
  const cwd = tempProject({ "locales/en.json": "{}\n" });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["validate"]);

  assert.equal(result.code, 1);
  assert.match(result.output, /Run "init" \(or "detect"\)/);
});

test("detect suggests a config for a non-default locale directory only via init", async (t) => {
  const cwd = tempProject({ "locales/en.json": "{\"a\": \"b\"}\n", "locales/de.json": "{}\n" });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["detect"]);

  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /Suggested configuration/);
  assert.match(result.output, /"defaultLocale": "en"/);
});

test("check:translations works without a config file", async (t) => {
  const cwd = tempProject({ "src/Page.tsx": "export const A = () => <p>Hardcoded</p>;\n" });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["check:translations", "--files", "src/**/*.tsx"]);

  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /src\/Page\.tsx/);
});

test("translation expressions are not reported as hardcoded text", async (t) => {  const cwd = project();
  t.after(() => cleanup(cwd));

  writeFiles(cwd, {
    "src/Ok.tsx": [
      "export const A = () => (",
      "  <div>",
      "    <p>{t('welcome.title')}</p>",
      "    <span title={t('welcome.title')} />",
      "    <Trans>Welcome</Trans>",
      "  </div>",
      ");",
      ""
    ].join("\n")
  });

  const result = await run(cwd, ["check:translations", "--files", "src/Ok.tsx"]);

  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /No untranslated text found/);
});

// ---------- locale code validation ----------

test("script subtags and 3-letter languages are accepted", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  for (const code of [
    "zh-Hans",
    "zh-Hant",
    "sr-Latn",
    "sr-Latn-RS",
    "fil",
    "haw",
    "ceb",
    "pt-BR",
    "en-GB",
    "es-419",
    "zh"
  ]) {
    const result = await run(cwd, ["add:lang", code, "--dry-run"]);
    assert.equal(result.code, 0, `${code} should be accepted: ${result.output}`);
    assert.doesNotMatch(result.output, /Invalid locale code/);
  }
});

test("malformed locale codes are rejected", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  for (const code of ["english", "e", "toolong", "zh-Hans-CN-POSIX", "en_US", ""]) {
    const result = await run(cwd, ["add:lang", code, "--dry-run"]);
    assert.notEqual(result.code, 0, `${code} should be rejected`);
  }
});

test("unregistered subtags are rejected as typos", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  for (const code of ["xz", "zz", "qq", "zh-Xxxx", "en-QQ"]) {
    const result = await run(cwd, ["add:lang", code, "--dry-run"]);
    assert.equal(result.code, 1, `${code} should be rejected: ${result.output}`);
    assert.match(result.output, /Invalid locale code/);
  }
});

test("canonicalisable spellings are accepted and keep the spelling the user gave", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  // Intl canonicalises en-UK to en-GB and en-999 to en-ZZ; both are accepted,
  // and the file keeps the spelling that was asked for rather than the canonical.
  for (const code of ["en-UK", "en-999", "pt-br"]) {
    const result = await run(cwd, ["add:lang", code, "--dry-run"]);
    assert.equal(result.code, 0, `${code} should be accepted: ${result.output}`);
    assert.match(result.output, new RegExp(`Create .*locales/${code}\\.json`));
  }
});

test("the rejection message names the offending subtag and suggests valid forms", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["add:lang", "zh-Xxxx", "--dry-run"]);

  assert.equal(result.code, 1);
  assert.match(result.output, /script "Xxxx"/);
  assert.match(result.output, /not a registered subtag/);

  const malformed = await run(cwd, ["add:lang", "english", "--dry-run"]);
  assert.match(malformed.output, /such as en, pt-BR, zh-Hans/);
});

test("an accepted script locale is created and listed in supportedLocales", async (t) => {
  const cwd = project();
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["add:lang", "zh-Hans", "--from", "en", "--yes"]);

  assert.equal(result.code, 0, result.output);
  assert.deepEqual(readJson(cwd, "locales/zh-Hans.json"), {
    welcome: { title: "Welcome" }
  });
  assert.deepEqual(readJson(cwd, "i18n-cli.config.json").supportedLocales, [
    "en",
    "es",
    "zh-Hans"
  ]);
});

test("detect uses the same rules as add:lang", async (t) => {
  const cwd = tempProject({
    "locales/en.json": "{}\n",
    "locales/zh-Hans.json": "{}\n",
    "locales/fil.json": "{}\n",
    "locales/not-a-locale-file.json": "{}\n"
  });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["detect"]);

  assert.equal(result.code, 0, result.output);
  const suggested = JSON.parse(
    /Suggested configuration:\n\n([\s\S]*?)\n\nCreate it with:/.exec(result.output)[1]
  );
  assert.deepEqual(suggested.supportedLocales.sort(), ["en", "fil", "zh-Hans"]);

  // Every code detect suggests must be one add:lang will then accept.
  for (const code of suggested.supportedLocales) {
    if (code === suggested.defaultLocale) continue;
    const added = await run(cwd, ["add:lang", code, "--dry-run"]);
    assert.doesNotMatch(added.output, /Invalid locale code/);
  }
});

test("detect skips filenames that are not valid locale codes", async (t) => {
  const cwd = tempProject({
    "locales/en.json": "{}\n",
    "locales/xz.json": "{}\n",
    "locales/index.json": "{}\n"
  });
  t.after(() => cleanup(cwd));

  const result = await run(cwd, ["detect"]);

  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /"en"/);
  assert.doesNotMatch(result.output, /"xz"/);
  assert.doesNotMatch(result.output, /"index"/);
});
