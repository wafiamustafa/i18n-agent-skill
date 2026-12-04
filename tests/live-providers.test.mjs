import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const CONFIRMATION = "send-synthetic-fixtures";
const MAX_HTTP_ATTEMPTS = 24; // Eight logical requests, at most three attempts each.
const CHILD_MARKER = "--i18n-live-offline-gate-child";
const gateChild = process.argv.includes(CHILD_MARKER);
const optedIn = process.env.I18N_LIVE_PROVIDER !== undefined;

function liveSettings(env) {
  const provider = env.I18N_LIVE_PROVIDER;
  if (provider !== "openai" && provider !== "google") {
    throw new Error("I18N_LIVE_PROVIDER must be exactly openai or google.");
  }
  if (env.I18N_LIVE_CONFIRM !== CONFIRMATION) {
    throw new Error("I18N_LIVE_CONFIRM must be exactly send-synthetic-fixtures.");
  }
  for (const name of ["OPENAI_BASE_URL", "I18N_CLI_ENV_FILE"]) {
    if (env[name] !== undefined) {
      throw new Error(`Unset ${name}; live tests refuse ambient destination/dotenv overrides.`);
    }
  }
  const flags = { translate: true, provider };
  if (provider === "google") {
    if (!env.GOOGLE_API_KEY?.trim()) {
      throw new Error("Google live tests require an explicit nonempty GOOGLE_API_KEY.");
    }
    if (env.I18N_LIVE_BASE_URL !== undefined || env.I18N_LIVE_MODEL !== undefined) {
      throw new Error("I18N_LIVE_BASE_URL and I18N_LIVE_MODEL are OpenAI-only options.");
    }
    return {
      flags, provider, model: "cloud-translation-v2",
      endpoint: "https://translation.googleapis.com/language/translate/v2"
    };
  }

  let baseUrl = "https://api.openai.com/v1";
  if (env.I18N_LIVE_BASE_URL !== undefined) {
    const value = env.I18N_LIVE_BASE_URL.trim().replace(/\/+$/, "");
    let url;
    try { url = new URL(value); } catch { /* Report no supplied URL values. */ }
    if (!url || !["http:", "https:"].includes(url.protocol) ||
        url.username || url.password || url.search || url.hash) {
      throw new Error("I18N_LIVE_BASE_URL must be http(s), without credentials, query or fragment.");
    }
    flags["base-url"] = value;
    baseUrl = value;
    if (!env.I18N_LIVE_MODEL?.trim()) {
      throw new Error("A custom endpoint requires I18N_LIVE_MODEL.");
    }
  } else if (!env.OPENAI_API_KEY?.trim()) {
    throw new Error("OpenAI live tests require an explicit nonempty OPENAI_API_KEY.");
  }
  if (env.OPENAI_API_KEY !== undefined && !env.OPENAI_API_KEY.trim()) {
    throw new Error("OPENAI_API_KEY must not be empty when supplied.");
  }
  const model = env.I18N_LIVE_MODEL ?? "gpt-3.5-turbo";
  // Keep model diagnostics single-line and exclude credential-bearing URLs.
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(model) || model.includes("://")) {
    throw new Error("I18N_LIVE_MODEL must be a nonempty model identifier, not a URL or credential.");
  }
  flags.model = model;
  return {
    flags, provider, model,
    endpoint: baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`
  };
}

// Lexical smoke checks do not certify meaning, fluency, or all legitimate synonyms.
const FIXTURES = [
  {
    id: "account",
    text: "Hello {name}. Welcome to your account. You can change your password here.",
    anchors: {
      es: [["cuenta"], ["contraseña", "clave"]],
      de: [["konto", "benutzerkonto"], ["passwort", "kennwort"]]
    }
  },
  {
    id: "settings",
    text: "Please save your changes, {name}. You can update your settings at any time.",
    anchors: {
      es: [["cambios", "modificaciones"], ["configuración", "configuraciones", "ajustes", "preferencias"]],
      de: [["änderungen"], ["einstellungen"]]
    }
  },
  {
    id: "deleted",
    text: "The file was deleted, {name}. You can close this window.",
    anchors: {
      es: [["archivo", "fichero"], ["ventana"]],
      de: [["datei"], ["fenster"]]
    }
  },
  {
    id: "download",
    text: "Your download is ready, {name}. Click the button to open the file.",
    anchors: {
      es: [["descarga"], ["archivo", "fichero"]],
      de: [["download", "herunterladen"], ["datei"]]
    }
  }
];
const ICU_FIXTURE = {
  id: "plural",
  text: "Hello {name}. {count, plural, one {One file is ready.} other {# files are ready.}}",
  anchors: {
    es: [["archivo", "archivos", "fichero", "ficheros"]],
    de: [["datei", "dateien"]]
  },
  icu: true
};

function normalized(text, target) {
  return text.normalize("NFKC").toLocaleLowerCase(target);
}

function assertAnchors(text, fixture, target, label) {
  const words = new Set(normalized(text, target).match(/[\p{L}\p{M}]+/gu) ?? []);
  fixture.anchors[target].forEach((alternatives, index) => {
    assert.ok(alternatives.some((word) => words.has(normalized(word, target))),
      `${label}: lexical anchor group ${index + 1} missing (smoke check only)`);
  });
}

function assertTranslation(result, fixture, target) {
  const label = `${target}/${fixture.id}`;
  // Never include a provider error object, response, credential or translation in TAP output.
  assert.ok(result && typeof result === "object" && !Object.hasOwn(result, "error"),
    `${label}: provider returned an error (details suppressed)`);
  assert.ok(typeof result.text === "string" && result.text.trim().length > 0,
    `${label}: expected nonempty translated text`);
  const text = result.text;
  assert.ok(Buffer.from(text, "utf8").toString("utf8") === text && !text.includes("\uFFFD"),
    `${label}: invalid Unicode/UTF-8 round trip`);
  assert.ok(normalized(text.trim(), target) !== normalized(fixture.text, target),
    `${label}: output is identical to English input`);
  assert.ok(!text.includes("__I18N_"), `${label}: internal protection token leaked`);

  let outside = text;
  if (fixture.icu) {
    // Deliberately only the simple two-branch fixture grammar, not a general ICU parser.
    const plural = /\{count\s*,\s*plural\s*,\s*((?:(?:one|other)\s*\{[^{}]+\}\s*){2})\}/.exec(text);
    assert.ok(Boolean(plural), `${label}: simple ICU plural structure changed`);
    const branches = [...plural[1].matchAll(/(one|other)\s*\{([^{}]+)\}/g)];
    assert.ok(branches.map(([ , selector]) => selector).sort().join(",") === "one,other",
      `${label}: ICU selectors changed`);
    for (const [, selector, body] of branches) {
      assert.ok((body.match(/#/g) ?? []).length === (selector === "other" ? 1 : 0),
        `${label}: ICU count marker changed`);
      assertAnchors(body, fixture, target, `${label}/${selector}`);
    }
    outside = text.replace(plural[0], "");
  }
  assert.ok((outside.match(/\{name\}/g) ?? []).length === 1,
    `${label}: name placeholder changed or duplicated`);
  assert.ok(!/[{}#]/.test(outside.replace("{name}", "")),
    `${label}: unexpected placeholder/ICU structure`);
  assertAnchors(text, fixture, target, label);
}

function constructIsolated(createTranslator, flags) {
  const previousCwd = process.cwd();
  const previousMode = process.env.I18N_CLI_ENV;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "i18n-live-synthetic-"));
  try {
    // Keyless custom endpoints must not discover credentials in the user's dotenv files.
    process.chdir(directory);
    process.env.I18N_CLI_ENV = "test";
    return createTranslator(flags);
  } catch {
    throw new Error("Live translator construction failed (details suppressed).");
  } finally {
    process.chdir(previousCwd);
    if (previousMode === undefined) delete process.env.I18N_CLI_ENV;
    else process.env.I18N_CLI_ENV = previousMode;
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test("live provider compatibility and lexical smoke checks", {
  skip: optedIn ? false : "opt in with I18N_LIVE_PROVIDER and exact I18N_LIVE_CONFIRM",
  timeout: 600_000
}, async (t) => {
  const settings = liveSettings(process.env);
  // Even a gate regression cannot authorize a provider import in an offline child.
  if (gateChild) {
    process.stderr.write("OFFLINE_TRIPWIRE:provider-import\n");
    throw new Error("OFFLINE_TRIPWIRE:provider-import");
  }
  const { createTranslator, translateMany } = await import("../scripts/lib/translate.mjs");
  const translator = constructIsolated(createTranslator, settings.flags);
  assert.ok(typeof translator.translateBatch === "function", "Official batch API is required");
  const originalFetch = globalThis.fetch;
  let attempts = 0;
  globalThis.fetch = (url, options = {}) => {
    if (String(url) !== settings.endpoint || t.signal.aborted) {
      throw new Error("Live request blocked: destination changed or test ended.");
    }
    if (attempts >= MAX_HTTP_ATTEMPTS) throw new Error("Live HTTP request budget exhausted.");
    attempts += 1;
    return originalFetch(url, {
      ...options,
      redirect: "error", // Never follow a redirect to an unconfirmed destination.
      // Early Node 18 lacks AbortSignal.any; retain its provider request timeout.
      signal: options.signal && typeof AbortSignal.any === "function"
        ? AbortSignal.any([options.signal, t.signal]) : options.signal ?? t.signal
    });
  };
  try {
    for (const target of ["es", "de"]) {
      await t.test(`EN -> ${target}`, async (t) => {
        t.diagnostic(`provider=${settings.provider}; model=${settings.model}; target=${target}; synthetic-only`);
        const singles = [];
        const batches = [];
        const observed = {
          ...translator,
          // Exercise two real batches without sending 33/129 fixtures or incurring that cost.
          batchSize: 2,
          translate(input) {
            singles.push(1);
            return translator.translate(input);
          },
          translateBatch(input) {
            batches.push(input.texts.length);
            return translator.translateBatch(input);
          }
        };
        async function check(fixtures) {
          let results;
          try {
            results = await translateMany(observed, fixtures.map(({ text }) => text), target, "en");
          } catch {
            throw new Error("translateMany threw unexpectedly (details suppressed).");
          }
          assert.ok(Array.isArray(results) && results.length === fixtures.length,
            "Expected one result per input, in input order");
          fixtures.forEach((fixture, index) => assertTranslation(results[index], fixture, target));
        }
        await check([FIXTURES[0]]);
        assert.deepEqual(singles, [1], "Singleton must use the single-text API");
        assert.deepEqual(batches, [], "Singleton must not use the batch API");
        await check(FIXTURES);
        assert.deepEqual(batches, [2, 2], "Four inputs must use two two-entry batches");
        await check([ICU_FIXTURE]);
        assert.deepEqual(singles, [1, 1], "ICU must use a separate single-text request");
      });
    }
  } finally {
    globalThis.fetch = originalFetch;
    t.diagnostic(`HTTP attempts=${attempts}/${MAX_HTTP_ATTEMPTS}; no project data written`);
  }
});

// The argv marker prevents recursive offline child spawning.
if (!gateChild) {
  test("live gate fails closed offline without constructing providers", async (t) => {
    const confirmed = { I18N_LIVE_CONFIRM: CONFIRMATION };
    const cases = [
      { name: "default is inert despite ambient credentials and overrides", env: {
        OPENAI_API_KEY: "synthetic-not-a-key", GOOGLE_API_KEY: "synthetic-not-a-key",
        OPENAI_BASE_URL: "https://unexpected.invalid/v1", I18N_CLI_ENV_FILE: "offline-forbidden-dotenv",
        I18N_LIVE_CONFIRM: CONFIRMATION, I18N_LIVE_BASE_URL: "https://unexpected.invalid/v1"
      }, skip: true },
      { name: "unknown provider", env: { ...confirmed, I18N_LIVE_PROVIDER: "unknown" }, error: "I18N_LIVE_PROVIDER must be exactly" },
      { name: "empty provider", env: { I18N_LIVE_PROVIDER: "" }, error: "I18N_LIVE_PROVIDER must be exactly" },
      ...[undefined, "yes", `${CONFIRMATION} `].map((confirmation) => ({
        name: `confirmation ${confirmation === undefined ? "missing" : confirmation === "yes" ? "wrong" : "not exact"}`,
        env: { I18N_LIVE_PROVIDER: "openai", ...(confirmation === undefined ? {} : { I18N_LIVE_CONFIRM: confirmation }) },
        error: "I18N_LIVE_CONFIRM must be exactly"
      })),
      ...["openai", "google"].flatMap((provider) => [undefined, " "].map((key) => ({
        name: `${provider} credential ${key === undefined ? "missing" : "blank"}`,
        env: { ...confirmed, I18N_LIVE_PROVIDER: provider,
          ...(key === undefined ? {} : { [provider === "openai" ? "OPENAI_API_KEY" : "GOOGLE_API_KEY"]: key }) },
        error: "require an explicit nonempty"
      }))),
      ...["OPENAI_BASE_URL", "I18N_CLI_ENV_FILE"].map((name) => ({
        name: `reject ambient ${name}`,
        env: { ...confirmed, I18N_LIVE_PROVIDER: "openai", [name]: "offline-forbidden-dotenv" },
        error: `Unset ${name}`
      })),
      { name: "custom endpoint requires model", env: {
        ...confirmed, I18N_LIVE_PROVIDER: "openai", I18N_LIVE_BASE_URL: "https://synthetic.invalid/v1"
      }, error: "custom endpoint requires I18N_LIVE_MODEL" },
      { name: "credential-bearing URL rejected without disclosure", env: {
        ...confirmed, I18N_LIVE_PROVIDER: "openai", I18N_LIVE_BASE_URL: "https://user:sentinel-secret@synthetic.invalid/v1"
      }, error: "without credentials, query or fragment" },
      { name: "Google cannot redirect to a custom URL", env: {
        ...confirmed, I18N_LIVE_PROVIDER: "google", GOOGLE_API_KEY: "synthetic-not-a-key",
        I18N_LIVE_BASE_URL: "https://synthetic.invalid/v1"
      }, error: "OpenAI-only options" }
    ];
    const childScript = `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      function forbidden(kind) {
        process.stderr.write("OFFLINE_TRIPWIRE:" + kind + "\\n");
        throw new Error("OFFLINE_TRIPWIRE:" + kind);
      }
      globalThis.fetch = () => forbidden("fetch");
      const originalRead = fs.readFileSync;
      fs.readFileSync = function(file, ...args) {
        if (String(file).includes(".env") || String(file).includes("offline-forbidden-dotenv")) forbidden("dotenv");
        return originalRead.call(this, file, ...args);
      };
      syncBuiltinESMExports();
      await import(${JSON.stringify(import.meta.url)});
    `;
    for (const scenario of cases) {
      await t.test(scenario.name, () => {
        const result = spawnSync(process.execPath, [
          "--test-reporter=tap", "--input-type=module", "--eval", childScript, "--", CHILD_MARKER
        ], {
          // No inherited keys, NODE_OPTIONS/preloads, dotenv selection or live opt-in.
          env: scenario.env, encoding: "utf8", timeout: 10_000, maxBuffer: 256 * 1024
        });
        const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
        assert.equal(result.error, undefined, "Offline gate child must complete");
        assert.equal(result.signal, null, "Offline gate child must not be killed");
        assert.doesNotMatch(output, /OFFLINE_TRIPWIRE|sentinel-secret|synthetic-not-a-key/);
        assert.equal(result.status, scenario.skip ? 0 : 1, output);
        if (scenario.skip) assert.match(output, /# SKIP/);
        else {
          assert.ok(output.includes(scenario.error), output);
          assert.doesNotMatch(output, /# SKIP/);
        }
      });
    }
  });
}
