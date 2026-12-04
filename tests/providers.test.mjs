import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import { createTranslator, translateMany } from "../scripts/lib/translate.mjs";
import { BASE_CONFIG, cleanup, readJson, run, tempProject } from "./helpers.mjs";

const CONFIG = { "i18n-cli.config.json": JSON.stringify(BASE_CONFIG, null, 2) };

function listening(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}/v1` })
    );
  });
}

function readBody(request) {
  return new Promise((resolve) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => resolve(body));
  });
}

/** Locale project whose default locale has `count` keys the target is missing. */
function outOfSyncProject(count) {
  const en = {};
  for (let index = 1; index <= count; index += 1) en[`k${index}`] = `Value ${index}`;
  return tempProject({
    ...CONFIG,
    "locales/en.json": JSON.stringify(en, null, 2),
    "locales/es.json": "{}\n"
  });
}

test("retries a 503 and caps in-flight requests at TRANSLATE_CONCURRENCY", async (t) => {
  let inflight = 0;
  let maxInflight = 0;
  let total = 0;
  const attempts = new Map();

  const { server, baseUrl } = await listening(async (request, response) => {
    const body = JSON.parse(await readBody(request));
    const text = body.messages[1].content;

    inflight += 1;
    maxInflight = Math.max(maxInflight, inflight);
    total += 1;
    attempts.set(text, (attempts.get(text) ?? 0) + 1);

    if (attempts.get(text) === 1) {
      inflight -= 1;
      response.writeHead(503).end("busy");
      return;
    }

    setTimeout(() => {
      inflight -= 1;
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(
          Object.fromEntries(Object.entries(JSON.parse(text)).map(([id, value]) => [id, `ES:${value}`]))
        ) } }] })
      );
    }, 120);
  });

  const cwd = outOfSyncProject(160);
  t.after(() => {
    server.close();
    cleanup(cwd);
  });

  const result = await run(cwd, [
    "validate", "--yes", "--base-url", baseUrl, "--model", "test-model"
  ]);

  assert.equal(result.code, 0, result.output);
  assert.equal(total, 10, "five 32-entry batches, each retried once after a 503");
  assert.ok(maxInflight > 1, `expected parallel requests, saw max ${maxInflight}`);
  assert.ok(maxInflight <= 4, `concurrency cap exceeded: ${maxInflight}`);

  const es = readJson(cwd, "locales/es.json");
  assert.equal(es.k1, "ES:Value 1");
  assert.equal(es.k160, "ES:Value 160");
  assert.doesNotMatch(result.output, /Failed to translate/);
});

test("an unreachable endpoint exits 1 and leaves locale files unchanged", async (t) => {
  const cwd = outOfSyncProject(1);
  t.after(() => cleanup(cwd));

  const result = await run(cwd, [
    "validate", "--yes", "--base-url", "http://127.0.0.1:1/v1", "--model", "test-model"
  ]);

  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /Failed to translate "k1" to es/);
  assert.match(result.output, /after 3 attempts/);
  assert.deepEqual(readJson(cwd, "locales/es.json"), {});
});

test("a custom base URL without --model fails before writing anything", async (t) => {
  const cwd = outOfSyncProject(1);
  t.after(() => cleanup(cwd));

  const result = await run(cwd, [
    "validate", "--yes", "--base-url", "http://127.0.0.1:1/v1"
  ]);

  assert.equal(result.code, 1);
  assert.match(result.output, /Set --model/);
  assert.deepEqual(readJson(cwd, "locales/es.json"), {});
});

test("a non-http base URL is rejected and credentials are never echoed", async (t) => {
  const cwd = outOfSyncProject(1);
  t.after(() => cleanup(cwd));

  const result = await run(cwd, [
    "validate", "--yes", "--base-url", "ftp://user:secret@localhost/v1", "--model", "m"
  ]);

  assert.equal(result.code, 1);
  assert.match(result.output, /Invalid OpenAI base URL/);
  assert.doesNotMatch(result.output, /secret/);
});

test("--dry-run never contacts the endpoint", async (t) => {
  let hits = 0;
  const { server, baseUrl } = await listening((request, response) => {
    hits += 1;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end("{}");
  });

  const cwd = outOfSyncProject(2);
  t.after(() => {
    server.close();
    cleanup(cwd);
  });

  const result = await run(cwd, [
    "validate", "--dry-run", "--base-url", baseUrl, "--model", "test-model"
  ]);

  assert.equal(result.code, 0, result.output);
  assert.equal(hits, 0);
  assert.deepEqual(readJson(cwd, "locales/es.json"), {});
});

test("--no-translate skips the provider entirely", async (t) => {
  let hits = 0;
  const { server, baseUrl } = await listening((request, response) => {
    hits += 1;
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end("{}");
  });

  const cwd = outOfSyncProject(2);
  t.after(() => {
    server.close();
    cleanup(cwd);
  });

  const result = await run(cwd, [
    "validate", "--yes", "--no-translate", "--base-url", baseUrl, "--model", "m"
  ]);

  assert.equal(result.code, 0, result.output);
  assert.equal(hits, 0);
  assert.deepEqual(readJson(cwd, "locales/es.json"), { k1: "", k2: "" });
});

test("OpenAI batches preserve key mapping and reject damaged placeholders per entry", async (t) => {
  const source = {
    safe: "Hello {name}, {name}, {{user}}, ${account.name}: %s %1$02d <b>Hi</b> &nbsp; &#32;",
    broken: "Broken {name}",
    ordinary: "Good morning"
  };
  let hits = 0;
  const { server, baseUrl } = await listening(async (request, response) => {
    hits += 1;
    const body = JSON.parse(await readBody(request));
    const input = JSON.parse(body.messages[1].content);
    assert.deepEqual(Object.keys(input), ["0", "1", "2"]);
    assert.doesNotMatch(JSON.stringify(input), /\{name\}|%1\$02d|<b>|&nbsp;/);
    const entries = Object.entries(input).reverse().map(([id, text]) => [
      id,
      text.startsWith("Broken") ? text.replace(/__I18N_\w+__/, "lost") : `ES:${text}`
    ]);
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(Object.fromEntries(entries)) } }] }));
  });
  const cwd = tempProject({
    ...CONFIG,
    "locales/en.json": JSON.stringify(source),
    "locales/es.json": "{}"
  });
  t.after(() => { server.close(); cleanup(cwd); });

  const result = await run(cwd, ["validate", "--yes", "--base-url", baseUrl, "--model", "test"]);

  assert.equal(result.code, 1, result.output);
  assert.equal(hits, 1);
  assert.deepEqual(readJson(cwd, "locales/es.json"), {});
  assert.match(result.output, /Failed to translate "broken".*protected placeholder/);
});

test("invalid OpenAI batch shapes fail safely without writing provider data", async (t) => {
  for (const content of ["not JSON", '[]', '{"0":"only one"}', '{"0":"ok","2":"wrong ID"}', '{"0":2,"1":"ok"}', '{"0":"ok","1":"ok","extra":"bad"}']) {
    await t.test(content, async (t) => {
      const { server, baseUrl } = await listening((request, response) => {
        request.resume();
        response.end(JSON.stringify({ choices: [{ message: { content } }] }));
      });
      const cwd = outOfSyncProject(2);
      t.after(() => { server.close(); cleanup(cwd); });
      const result = await run(cwd, ["validate", "--yes", "--base-url", baseUrl, "--model", "test"]);
      assert.equal(result.code, 1, result.output);
      assert.match(result.output, /Failed to translate "k1"/);
      assert.match(result.output, /Failed to translate "k2"/);
      assert.deepEqual(readJson(cwd, "locales/es.json"), {});
    });
  }
});

test("a malformed batch prevents all locale writes including successful batches", async (t) => {
  const { server, baseUrl } = await listening(async (request, response) => {
    const body = JSON.parse(await readBody(request));
    const input = JSON.parse(body.messages[1].content);
    const content = Object.values(input).includes("Value 1")
      ? "invalid"
      : JSON.stringify(Object.fromEntries(Object.entries(input).map(([id, text]) => [id, `ES:${text}`])));
    response.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  const cwd = tempProject({
    ...CONFIG,
    "locales/en.json": JSON.stringify({
      existing: "Hello",
      ...Object.fromEntries(Array.from({ length: 34 }, (_, i) => [`k${i + 1}`, `Value ${i + 1}`]))
    }),
    "locales/es.json": JSON.stringify({ existing: "Hola" })
  });
  t.after(() => { server.close(); cleanup(cwd); });
  const result = await run(cwd, ["validate", "--yes", "--base-url", baseUrl, "--model", "test"]);
  assert.equal(result.code, 1, result.output);
  assert.deepEqual(readJson(cwd, "locales/es.json"), { existing: "Hola" });
});

test("add:key and update:key sync keep the single-text request contract", async (t) => {
  const sent = [];
  const { server, baseUrl } = await listening(async (request, response) => {
    const body = JSON.parse(await readBody(request));
    sent.push(body.messages[1].content);
    response.end(JSON.stringify({ choices: [{ message: { content: `ES:${body.messages[1].content}` } }] }));
  });
  const cwd = tempProject({ ...CONFIG, "locales/en.json": "{}", "locales/es.json": "{}" });
  t.after(() => { server.close(); cleanup(cwd); });
  const provider = ["--yes", "--base-url", baseUrl, "--model", "test"];
  const added = await run(cwd, ["add:key", "greeting", "-v", "Hello", ...provider]);
  const updated = await run(cwd, ["update:key", "greeting", "-v", "Goodbye", "--sync", ...provider]);
  assert.equal(added.code, 0, added.output);
  assert.equal(updated.code, 0, updated.output);
  assert.deepEqual(sent, ["Hello", "Goodbye"]);
  assert.deepEqual(readJson(cwd, "locales/es.json"), { greeting: "ES:Goodbye" });
});

test("the empty-language workflow translates missing keys while cloned values remain unchanged", async (t) => {
  let hits = 0;
  const { server, baseUrl } = await listening(async (request, response) => {
    hits += 1;
    const body = JSON.parse(await readBody(request));
    const input = JSON.parse(body.messages[1].content);
    const output = Object.fromEntries(Object.entries(input).map(([id, text]) => [id, `DE:${text}`]));
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }));
  });
  const source = { title: "Hello", body: "Welcome" };
  const cwd = tempProject({
    ...CONFIG,
    "locales/en.json": JSON.stringify(source),
    "locales/es.json": JSON.stringify({ title: "Hola", body: "Bienvenido" })
  });
  t.after(() => { server.close(); cleanup(cwd); });
  const provider = ["--base-url", baseUrl, "--model", "test"];
  const added = await run(cwd, ["add:lang", "de", "--yes"]);
  const preview = await run(cwd, ["validate", "--dry-run", ...provider]);
  assert.equal(added.code, 0, added.output);
  assert.equal(preview.code, 0, preview.output);
  assert.equal(hits, 0);
  assert.deepEqual(readJson(cwd, "locales/de.json"), {});
  const filled = await run(cwd, ["validate", "--yes", ...provider]);
  assert.equal(filled.code, 0, filled.output);
  assert.equal(hits, 1);
  assert.deepEqual(readJson(cwd, "locales/de.json"), { title: "DE:Hello", body: "DE:Welcome" });
  const cloned = await run(cwd, ["add:lang", "fr", "--from", "en", "--yes"]);
  const validated = await run(cwd, ["validate", "--yes", ...provider]);
  assert.equal(cloned.code, 0, cloned.output);
  assert.equal(validated.code, 0, validated.output);
  assert.equal(hits, 1);
  assert.deepEqual(readJson(cwd, "locales/fr.json"), source);
});

test("a later locale failure aborts add, sync and validation before any catalog write", async (t) => {
  const { server, baseUrl } = await listening(async (request, response) => {
    const body = JSON.parse(await readBody(request));
    if (body.messages[0].content.includes(" to fr.")) {
      response.writeHead(400).end();
      return;
    }
    response.end(JSON.stringify({ choices: [{ message: { content: `ES:${body.messages[1].content}` } }] }));
  });
  t.after(() => server.close());
  for (const args of [["add:key", "new", "-v", "Save"], ["update:key", "greeting", "-v", "Goodbye", "--sync"], ["validate"]]) {
    await t.test(args[0], async (t) => {
      const cwd = tempProject({
        "i18n-cli.config.json": JSON.stringify({ ...BASE_CONFIG, supportedLocales: ["en", "es", "fr"] }),
        "locales/en.json": '{"greeting":"Hello","missing":"Save"}\n',
        "locales/es.json": '{ "greeting": "Hola", "extra": "Legacy" }\n',
        "locales/fr.json": '{ "greeting": "Bonjour" }\n'
      });
      t.after(() => cleanup(cwd));
      const files = ["i18n-cli.config.json", "locales/en.json", "locales/es.json", "locales/fr.json"];
      const before = files.map((file) => fs.readFileSync(`${cwd}/${file}`, "utf8"));
      const result = await run(cwd, [...args, "--yes", "--base-url", baseUrl, "--model", "test", "--report", "report.json"]);
      assert.equal(result.code, 1, result.output);
      assert.match(result.output, /No locale files were modified/);
      assert.deepEqual(files.map((file) => fs.readFileSync(`${cwd}/${file}`, "utf8")), before);
      const report = readJson(cwd, "report.json");
      assert.equal(report.status, "aborted");
      assert.equal(report.failures.length, 1);
      assert.equal(report.failures[0].locale, "fr");
      assert.doesNotMatch(JSON.stringify(report), /Goodbye|Legacy|Bonjour/);
    });
  }
});

test("provider reports cannot overwrite a locale and are checked before requests", async (t) => {
  let hits = 0;
  const { server, baseUrl } = await listening((request, response) => {
    hits += 1;
    request.resume();
    response.end("{}");
  });
  const cwd = outOfSyncProject(1);
  t.after(() => { server.close(); cleanup(cwd); });
  const result = await run(cwd, ["validate", "--yes", "--base-url", baseUrl, "--model", "test", "--report", "locales/en.json"]);
  assert.equal(result.code, 1);
  assert.equal(hits, 0);
  assert.deepEqual(readJson(cwd, "locales/en.json"), { k1: "Value 1" });
});

test("invalid report parent paths and dangling symlinks fail before locale mutations", async (t) => {
  const cwd = outOfSyncProject(1);
  t.after(() => cleanup(cwd));
  fs.symlinkSync("missing-report-target.json", `${cwd}/dangling.json`);
  for (const report of ["locales/en.json/report.json", "dangling.json"]) {
    const result = await run(cwd, ["add:key", "new", "-v", "Hello", "--yes", "--no-translate", "--report", report]);
    assert.equal(result.code, 1, result.output);
    assert.deepEqual(readJson(cwd, "locales/en.json"), { k1: "Value 1" });
    assert.deepEqual(readJson(cwd, "locales/es.json"), {});
  }
});

test("provider construction errors produce an aborted report", async (t) => {
  const cwd = outOfSyncProject(1);
  t.after(() => cleanup(cwd));
  const result = await run(cwd, ["validate", "--yes", "--base-url", "http://127.0.0.1:1/v1", "--report", "failure.json"]);
  assert.equal(result.code, 1, result.output);
  const report = readJson(cwd, "failure.json");
  assert.equal(report.status, "aborted");
  assert.equal(report.failures.length, 1);
  assert.equal(report.failures[0].key, null);
  assert.match(report.failures[0].message, /Set --model/);
  assert.deepEqual(readJson(cwd, "locales/es.json"), {});
});

test("add and sync reject empty or damaged single-string provider translations", async (t) => {
  for (const content of ["", "Hola"]) {
    const { server, baseUrl } = await listening((request, response) => {
      request.resume();
      response.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    t.after(() => server.close());
    const cwd = tempProject({ ...CONFIG, "locales/en.json": '{"greeting":"Hello"}', "locales/es.json": '{"greeting":"Hola"}' });
    t.after(() => cleanup(cwd));
    for (const args of [["add:key", "new"], ["update:key", "greeting", "--sync"]]) {
      const result = await run(cwd, [...args, "-v", "Hello {name}", "--yes", "--base-url", baseUrl, "--model", "test"]);
      assert.equal(result.code, 1, result.output);
      assert.deepEqual(readJson(cwd, "locales/en.json"), { greeting: "Hello" });
      assert.deepEqual(readJson(cwd, "locales/es.json"), { greeting: "Hola" });
    }
  }
});

test("ICU provider results are structurally checked before they can be written", async () => {
  let calls = 0;
  const translator = {
    async translate({ text }) {
      calls += 1;
      return { text: text.replace("{count,", "{changed,") };
    }
  };
  const [broken, malformed] = await translateMany(translator, [
    "{count, plural, one {One item} other {# items}}",
    "{count, plural, one {One item}}"
  ], "es", "en");
  assert.ok(broken.error);
  assert.ok(malformed.error);
  assert.equal(calls, 1, "malformed source never reaches a provider");
});

function mockGoogle(t, handler) {
  const previous = process.env.GOOGLE_API_KEY;
  process.env.GOOGLE_API_KEY = "test-only-key";
  t.after(() => {
    if (previous === undefined) delete process.env.GOOGLE_API_KEY;
    else process.env.GOOGLE_API_KEY = previous;
  });
  t.mock.method(globalThis, "fetch", handler);
  return createTranslator({ translate: true, provider: "google" });
}

test("Google Cloud batches at most 128 values and preserves response order", async (t) => {
  const sizes = [];
  const translator = mockGoogle(t, async (url, options) => {
    assert.equal(url, "https://translation.googleapis.com/language/translate/v2");
    assert.equal(options.headers["X-Goog-Api-Key"], "test-only-key");
    const body = JSON.parse(options.body);
    assert.equal(body.format, "text");
    assert.equal(body.source, "en");
    assert.equal(body.target, "es");
    sizes.push(body.q.length);
    return Response.json({ data: { translations: body.q.map((text) => ({ translatedText: `ES:${text}` })) } });
  });
  const source = Array.from({ length: 260 }, (_, index) => `Value ${index}`);
  const results = await translateMany(translator, source, "es", "en");
  assert.deepEqual(sizes, [128, 128, 4]);
  assert.deepEqual(results, source.map((text) => ({ text: `ES:${text}` })));
});

test("Google Cloud rejects missing, extra and non-string batch values", async (t) => {
  for (const translations of [[{ translatedText: "one" }], [{ translatedText: "one" }, { translatedText: 2 }], [{ translatedText: "one" }, { translatedText: "two" }, { translatedText: "extra" }]]) {
    await t.test(JSON.stringify(translations), async (t) => {
      const translator = mockGoogle(t, async () => Response.json({ data: { translations } }));
      const results = await translateMany(translator, ["Hello", "Goodbye"], "es", "en");
      assert.ok(results.every(({ error }) => /invalid translation response/.test(error.message)));
    });
  }
});

test("batch planning bounds text length, skips empty strings and isolates ICU and oversized inputs", async () => {
  const batches = [];
  const singles = [];
  const translator = {
    batchSize: 32,
    async translateBatch({ texts, targetLocale }) {
      assert.equal(targetLocale, "es");
      batches.push(texts);
      return texts.map((text) => `ES:${text}`);
    },
    async translate({ text }) {
      singles.push(text);
      return { text: `ES:${text}` };
    }
  };
  const icu = "{count, plural, one {One item} other {# items}}";
  const oversized = "x".repeat(5_001);
  const source = ["", ...Array.from({ length: 5 }, () => "x".repeat(2_000)), icu, oversized];
  const results = await translateMany(translator, source, "es", "en");
  assert.deepEqual(batches.map((texts) => texts.length), [2, 2]);
  assert.ok(batches.every((texts) => texts.join("").length <= 5_000));
  assert.deepEqual(singles, ["x".repeat(2_000), icu, oversized]);
  assert.deepEqual(results, source.map((text) => ({ text: text ? `ES:${text}` : "" })));
});

test("single-only providers keep bounded concurrency and per-key error isolation", async () => {
  let inflight = 0;
  let maxInflight = 0;
  const translator = {
    async translate({ text }) {
      inflight += 1;
      maxInflight = Math.max(maxInflight, inflight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inflight -= 1;
      if (text === "bad") throw new Error("unavailable");
      return { text: `ES:${text}` };
    }
  };
  const source = ["a", "bad", "b", "c", "d", "e"];
  const results = await translateMany(translator, source, "es", "en");
  assert.equal(maxInflight, 4);
  assert.equal(results[1].error.message, "unavailable");
  assert.equal(results[5].text, "ES:e");
});

test("unnumbered printf arguments retain their order while numbered arguments may reorder", async () => {
  const translator = {
    async translate({ text }) {
      const tokens = text.match(/__I18N_[a-f0-9]{32}_\d+__/g);
      return { text: `${tokens[1]} then ${tokens[0]}` };
    }
  };
  const [unnumbered, numbered] = await translateMany(translator, ["%s has %d items", "%1$s has %2$d items"], "es", "en");
  assert.match(unnumbered.error.message, /reordered unnumbered printf/);
  assert.equal(numbered.text, "%2$d then %1$s");
});

test("tokens copied from a sibling batch entry are rejected, not leaked into catalogs", async () => {
  const translator = {
    batchSize: 32,
    async translateBatch({ texts }) {
      const [token] = texts[0].match(/__I18N_[a-f0-9]{32}_\d+__/g);
      return [texts[0], `${texts[1]} ${token}`];
    }
  };
  const results = await translateMany(translator, ["Hi {name}", "Goodbye"], "es", "en");
  assert.equal(results[0].text, "Hi {name}");
  assert.match(results[1].error.message, /mixed protected tokens/);
});

test("HTML attribute values with angle brackets and original marker-like text are preserved", async () => {
  const source = '<span title="a > b" data-x=\'x > y\'>Hello</span> __I18N_0123456789abcdef0123456789abcdef_0__';
  const translator = {
    async translate({ text }) {
      assert.doesNotMatch(text, /a > b|x > y|0123456789abcdef0123456789abcdef/);
      return { text: text.replace("Hello", "Hola") };
    }
  };
  const [result] = await translateMany(translator, [source], "es", "en");
  assert.equal(result.text, source.replace("Hello", "Hola"));
});

test("protected text rejects duplicated or new tokens, reordered tags and empty translations", async () => {
  for (const damage of [
    (text) => text + text.match(/__I18N_\w+__/)[0],
    (text) => `${text} {unexpected}`,
    (text) => text.replace(/(__I18N_\w+__)Hi(__I18N_\w+__)/, "$2Hi$1"),
    () => ""
  ]) {
    const translator = { async translate({ text }) { return { text: damage(text) }; } };
    const [result] = await translateMany(translator, ["<b>Hi</b> {name}"], "es", "en");
    assert.ok(result.error);
  }
});
