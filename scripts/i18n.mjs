#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  CONFIG_FILE_NAME,
  DEFAULT_TRANSLATION_FILES,
  DEFAULT_USAGE_PATTERNS,
  ConfirmationRequired,
  FileManager,
  configPath,
  fail,
  flattenObject,
  globFiles,
  loadConfig,
  normalizeConfig,
  parseArgs,
  parsePositiveInt,
  removeEmptyObjects,
  unflattenObject,
  validateNoStructuralConflict
} from "./lib/core.mjs";
import {
  TRANSLATE_CONCURRENCY,
  createTranslator,
  mapWithConcurrency,
  providerLabel,
  translateMany
} from "./lib/translate.mjs";
import {
  collectUsedKeys,
  scanTranslationSource,
  supportsTranslationCheck
} from "./lib/scan.mjs";
import { translationIssues } from "./lib/quality.mjs";

const SCRIPT = process.argv[1] ?? "i18n.mjs";
const UPSTREAM_BASELINE = "i18n-ai-cli 1.0.14 (source 337f3882b09d2069f2e41606f43775fce990aa2d)";

// BCP-47 shape: language (2-3 letters), optional script (4 letters), optional
// region (2 letters or 3 digits) — covers en, pt-BR, zh-Hans, sr-Latn-RS, fil.
const LOCALE_TAG = /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|[0-9]{3}))?$/i;

const LOCALE_NAMES = {
  language: new Intl.DisplayNames(["en"], { type: "language" }),
  script: new Intl.DisplayNames(["en"], { type: "script" }),
  region: new Intl.DisplayNames(["en"], { type: "region" })
};

// A small-ICU Node build cannot tell a registered subtag from a typo and would
// reject valid locales, so only the structural check applies there.
const ICU_HAS_NAMES = LOCALE_NAMES.language.of("de") === "German";

const COMMANDS = {
  init,
  detect,
  config: showConfig,
  "add:lang": addLang,
  "remove:lang": removeLang,
  "add:key": addKey,
  "update:key": updateKey,
  "remove:key": removeKey,
  validate,
  "clean:unused": cleanUnused,
  "check:translations": checkTranslations,
  "check:quality": checkQuality
};

const MIN_NODE_MAJOR = 18;
const MAX_LISTED_FILES = 100;
const DEFAULT_FINDINGS_PER_FILE = 5;

// The toolbelt needs global fetch for provider calls; older runtimes must not fail mid-write.
function checkRuntime() {
  const major = Number(process.versions.node.split(".")[0]);

  if (major >= MIN_NODE_MAJOR && typeof globalThis.fetch === "function") return;

  fail(
    `Node ${MIN_NODE_MAJOR} or newer with global fetch is required (running v${process.versions.node}).\n` +
      "Upgrade Node, or — if you are an AI agent that cannot run Node 18+ — follow the " +
      '"Without Node" fallback in SKILL.md and edit the locale JSON files directly.'
  );
}

async function main() {
  const { command, positionals, flags } = parseArgs(process.argv.slice(2));

  if (flags.help || command === "" || command === "help") {
    printHelp();
    return;
  }

  checkRuntime();

  const handler = COMMANDS[command];
  if (!handler) {
    fail(`Unknown command "${command}". Run "help" for the command list.`);
  }

  await handler(positionals, flags);
}

try {
  await main();
} catch (error) {
  if (error instanceof ConfirmationRequired) {
    console.error(`\nConfirmation required: ${error.message}`);
    process.exitCode = 2;
  } else {
    console.error(`\nError: ${error.message}`);
    process.exitCode = 1;
  }
}

// ---------- shared helpers ----------

function canApply(flags) {
  if (flags["dry-run"]) {
    console.log("\n[dry-run] No files were modified.");
    return false;
  }
  if (flags.yes) return true;
  if (flags.ci) {
    throw new ConfirmationRequired(
      "CI mode: changes are required. Re-run with --yes to apply."
    );
  }
  throw new ConfirmationRequired(
    "Review the plan above, then re-run with --yes to apply."
  );
}

/** DisplayNames echoes an unregistered subtag back; a registered one gets a name. */
function isRegisteredSubtag(kind, subtag) {
  if (!ICU_HAS_NAMES) return true;
  const name = LOCALE_NAMES[kind].of(subtag);
  return typeof name === "string" && name.toLowerCase() !== subtag.toLowerCase();
}

function validateLocaleCode(code) {
  const tag = String(code).trim();

  if (!LOCALE_TAG.test(tag)) {
    fail(
      `Invalid locale code: "${code}". Expected a BCP-47 tag such as en, pt-BR, ` +
        "zh-Hans, sr-Latn-RS, or fil."
    );
  }

  const { language, script, region } = new Intl.Locale(tag);
  const unregistered = [
    isRegisteredSubtag("language", language) ? null : `language "${language}"`,
    script && !isRegisteredSubtag("script", script) ? `script "${script}"` : null,
    region && !isRegisteredSubtag("region", region) ? `region "${region}"` : null
  ].filter(Boolean);

  if (unregistered.length > 0) {
    fail(
      `Invalid locale code: "${code}" — ${unregistered.join(", ")} ` +
        "is not a registered subtag (typo?)."
    );
  }

  return tag;
}

/** Shares validateLocaleCode, so detect never suggests what add:lang would refuse. */
function isLocaleCode(code) {
  try {
    validateLocaleCode(code);
    return true;
  } catch {
    return false;
  }
}

function rebuild(config, flat, { prune = false } = {}) {
  if (config.keyStyle !== "nested") return flat;
  const nested = unflattenObject(flat);
  return prune ? removeEmptyObjects(nested) : nested;
}

function reviewTranslations(command, flags, results) {
  for (const result of results) {
    if (result.error) {
      console.error(`Failed to translate "${result.key}" to ${result.locale}: ${result.error.message}`);
    }
    for (const issue of result.warnings ?? []) {
      console.error(`Review "${result.key}" in ${result.locale}: ${issue.message}`);
    }
  }
  const failures = results.filter((result) => result.error);
  if (failures.length === 0) return;
  translationReport(command, flags, results, "aborted");
  fail(`${failures.length} translation(s) failed. No locale files were modified; fix the provider or message and retry.`);
}

function translationReport(command, flags, results, status) {
  if (flags.report === undefined) return;
  writeReport(flags.report, {
    command,
    status,
    failures: results.filter((result) => result.error).map(({ locale, key, error }) => ({
      locale, key, message: error.message
    })),
    warnings: results.flatMap(({ locale, key, warnings = [] }) =>
      warnings.map((issue) => ({ locale, key, ...issue }))
    )
  });
}

function checkReportPath(flags, config) {
  if (flags.report === undefined) return;
  const destination = path.resolve(flags.report);
  let parent = path.dirname(destination);
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  if (!fs.statSync(parent).isDirectory()) fail("Report parent path must be a directory.");
  fs.accessSync(parent, fs.constants.W_OK);
  const canonical = path.resolve(fs.realpathSync(parent), path.relative(parent, destination));
  const reserved = [configPath(flags), ...config.supportedLocales.map((locale) =>
    path.resolve(config.localesPath, `${locale}.json`)
  )];
  if (reserved.includes(destination) || reserved.includes(canonical) || fs.lstatSync(destination, { throwIfNoEntry: false })) {
    fail("Report destination must be a new file, not an existing file or locale/config path.");
  }
}

function commandTranslator(command, flags) {
  try {
    return createTranslator(flags);
  } catch (error) {
    translationReport(command, flags, [{ locale: null, key: null, error }], "aborted");
    throw error;
  }
}

function valueType(value) {
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
}

function serializeConfig(config) {
  return {
    localesPath: config.localesPath,
    defaultLocale: config.defaultLocale,
    supportedLocales: config.supportedLocales,
    keyStyle: config.keyStyle,
    usagePatterns: config.usagePatterns,
    autoSort: config.autoSort
  };
}

// Locale commands are the only ones allowed to rewrite the config, and then only this array,
// so unrelated fields keep their values and order.
function readRawConfig(flags) {
  const file = configPath(flags);

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    fail(`Failed to parse ${file}. Ensure it contains valid JSON.`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    fail(`Invalid configuration in ${file}: expected a JSON object.`);
  }
  if (!Array.isArray(raw.supportedLocales)) {
    fail(`Invalid configuration in ${file}: supportedLocales must be an array.`);
  }

  return { file, raw };
}

function writeSupportedLocales(target, locales) {
  fs.writeFileSync(
    target.file,
    `${JSON.stringify({ ...target.raw, supportedLocales: locales }, null, 2)}\n`,
    "utf8"
  );
}

// ---------- init / detect / config ----------

function init(_positionals, flags) {
  const file = configPath(flags);
  const exists = fs.existsSync(file);

  if (exists && !flags.force) {
    fail(`Configuration file "${file}" already exists. Use --force to overwrite.`);
  }

  const localesPath = flags["locales-path"] ?? "./locales";
  const defaultLocale = flags["default-locale"] ?? "en";
  const requested = flags.locales
    ? String(flags.locales).split(",").map((part) => part.trim()).filter(Boolean)
    : [defaultLocale];
  const supportedLocales = requested.includes(defaultLocale)
    ? requested
    : [defaultLocale, ...requested];

  let usagePatterns = DEFAULT_USAGE_PATTERNS;
  if (flags["usage-patterns"] !== undefined) {
    let parsed;
    try {
      parsed = JSON.parse(flags["usage-patterns"]);
    } catch {
      fail("--usage-patterns must be a JSON array of regex strings.");
    }
    if (!Array.isArray(parsed) || parsed.some((pattern) => typeof pattern !== "string")) {
      fail("--usage-patterns must be a JSON array of regex strings.");
    }
    usagePatterns = parsed;
  }

  const config = normalizeConfig(
    {
      localesPath,
      defaultLocale,
      supportedLocales,
      keyStyle: flags["key-style"] ?? "nested",
      usagePatterns,
      autoSort: !flags["no-auto-sort"]
    },
    file
  );

  console.log(`${exists ? "Overwrite" : "Create"} ${file}`);
  console.log(
    `  localesPath: ${config.localesPath}\n` +
      `  defaultLocale: ${config.defaultLocale}\n` +
      `  supportedLocales: ${config.supportedLocales.join(", ")}\n` +
      `  keyStyle: ${config.keyStyle}\n` +
      `  autoSort: ${config.autoSort}\n` +
      `  usagePatterns: ${config.usagePatterns.length} pattern(s)`
  );

  const localesDir = path.resolve(process.cwd(), config.localesPath);
  const defaultFile = path.join(localesDir, `${config.defaultLocale}.json`);
  const fileFor = (locale) => path.join(localesDir, `${locale}.json`);
  const missing = config.supportedLocales.filter((locale) => !fs.existsSync(fileFor(locale)));
  const present = config.supportedLocales.filter((locale) => fs.existsSync(fileFor(locale)));

  console.log(
    `  locale files: ${missing.length} to create${missing.length ? ` (${missing.join(", ")})` : ""}, ` +
      `${present.length} already present and left untouched`
  );

  if (flags["dry-run"]) {
    console.log("\n[dry-run] No files were modified.");
    return;
  }

  if (flags.ci && !flags.yes) {
    throw new ConfirmationRequired(
      "CI mode: configuration would be written. Re-run with --yes to apply."
    );
  }

  fs.writeFileSync(
    file,
    `${JSON.stringify(serializeConfig(config), null, 2)}\n`,
    "utf8"
  );

  fs.mkdirSync(localesDir, { recursive: true });

  for (const locale of missing) {
    fs.writeFileSync(fileFor(locale), "{}\n", "utf8");
    console.log(`Created ${fileFor(locale)}`);
  }

  console.log(`\n✔ Wrote ${file}`);
  console.log(
    `Next: fill ${defaultFile} with keys, then run "validate --yes" to translate the other locale files.`
  );
}

function detect(_positionals, flags) {
  const file = configPath(flags);

  if (fs.existsSync(file)) {
    const config = loadConfig(flags);
    console.log(`Found ${file}\n`);
    console.log(JSON.stringify(serializeConfig(config), null, 2));
    return;
  }

  const candidates = [
    "locales",
    "src/locales",
    "src/assets/i18n",
    "src/i18n",
    "public/locales",
    "assets/i18n",
    "translations",
    "src/translations",
    "i18n"
  ];

  let best = null;

  for (const candidate of candidates) {
    const directory = path.resolve(process.cwd(), candidate);
    if (!fs.existsSync(directory)) continue;

    let entries;
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }

    const locales = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => entry.name.slice(0, -5))
      .filter(isLocaleCode)
      .sort();

    if (locales.length > 0 && (!best || locales.length > best.locales.length)) {
      best = { directory: candidate, locales };
    }
  }

  if (!best) {
    console.log("No configuration or common locale directory found.");
    console.log(
      `Create one with: node "${SCRIPT}" init --locales-path ./locales --default-locale en`
    );
    return;
  }

  const defaultLocale =
    best.locales.find((locale) => locale === "en") ??
    best.locales.find((locale) => locale.startsWith("en-")) ??
    best.locales[0];

  const keyStyle = detectKeyStyle(
    path.resolve(process.cwd(), best.directory, `${defaultLocale}.json`)
  );

  const suggestion = {
    localesPath: `./${best.directory}`,
    defaultLocale,
    supportedLocales: best.locales,
    keyStyle,
    usagePatterns: DEFAULT_USAGE_PATTERNS,
    autoSort: true
  };

  console.log("Suggested configuration:\n");
  console.log(JSON.stringify(suggestion, null, 2));
  console.log(
    `\nCreate it with:\n  node "${SCRIPT}" init --locales-path "${suggestion.localesPath}" ` +
      `--default-locale ${defaultLocale} --locales ${best.locales.join(",")} --key-style ${keyStyle}`
  );
}

function detectKeyStyle(file) {
  try {
    const content = JSON.parse(fs.readFileSync(file, "utf8"));
    const topKeys = Object.keys(content ?? {});
    const dotted = topKeys.filter((key) => key.includes(".")).length;
    const nested = topKeys.some(
      (key) =>
        content[key] !== null &&
        typeof content[key] === "object" &&
        !Array.isArray(content[key])
    );
    if (dotted > 0 && !nested) return "flat";
  } catch {
    // ignore and default below
  }
  return "nested";
}

function showConfig(_positionals, flags) {
  const file = configPath(flags);
  const config = loadConfig(flags);
  const fileManager = new FileManager(config);

  console.log(`Config: ${file}\n`);
  console.log(JSON.stringify(serializeConfig(config), null, 2));
  console.log("\nLocale files:");

  for (const locale of config.supportedLocales) {
    const ok = fileManager.exists(locale);
    console.log(`  ${ok ? "✔" : "✘"} ${locale}.json (${fileManager.pathFor(locale)})`);
  }

  const listed = new Set(config.supportedLocales);
  const orphans = fs.existsSync(fileManager.localesPath)
    ? fs
        .readdirSync(fileManager.localesPath, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isFile() && entry.name.endsWith(".json") && !listed.has(entry.name.slice(0, -5))
        )
        .map((entry) => entry.name)
    : [];

  if (orphans.length > 0) {
    console.log(
      `\nIgnored files in ${fileManager.localesPath} (not in supportedLocales): ${orphans.join(", ")}`
    );
  }
  if (config.supportedLocales.some((locale) => !fileManager.exists(locale))) {
    console.log(
      'Listed locales without a file break "add:key" and "validate": recreate them with "add:lang".'
    );
  }

  console.log(`\nDefault translation provider: ${providerLabel(flags)}`);
}

// ---------- language commands ----------

function addLang(positionals, flags) {
  const locale = positionals[0];
  if (!locale) fail("Usage: add:lang <lang> [--from <locale>]");
  validateLocaleCode(locale);

  const config = loadConfig(flags);
  const fileManager = new FileManager(config);
  const listed = config.supportedLocales.includes(locale);

  if (listed && fileManager.exists(locale)) {
    fail(`Language "${locale}" is already supported (${fileManager.pathFor(locale)}).`);
  }

  let baseContent = {};
  if (flags.from) {
    if (!fileManager.exists(flags.from)) {
      fail(`Base locale "${flags.from}" does not exist (${fileManager.pathFor(flags.from)}).`);
    }
    baseContent = fileManager.read(flags.from);
  }

  const nextLocales = listed ? config.supportedLocales : [...config.supportedLocales, locale];

  console.log(`Create ${fileManager.pathFor(locale)}`);
  if (flags.from) console.log(`  cloned from ${flags.from}.json`);
  if (listed) {
    console.log(`  already listed in supportedLocales, so the config stays as is`);
  } else {
    console.log(`Update ${configPath(flags)}\n  supportedLocales: ${nextLocales.join(", ")}`);
  }

  if (!canApply(flags)) return;

  fileManager.create(locale, baseContent);

  if (!listed) {
    try {
      writeSupportedLocales(readRawConfig(flags), nextLocales);
    } catch (error) {
      fs.rmSync(fileManager.pathFor(locale), { force: true });
      fail(
        `Failed to add "${locale}" to supportedLocales: ${error.message}\n` +
          `Removed ${fileManager.pathFor(locale)} again so the config and the files still match.`
      );
    }
  }

  console.log(`\n✔ Locale "${locale}" created.`);
  console.log(
    `Next: run "validate --yes" to fill ${locale}.json from "${config.defaultLocale}".`
  );
}

function removeLang(positionals, flags) {
  const locale = positionals[0];
  if (!locale) fail("Usage: remove:lang <lang>");

  const config = loadConfig(flags);
  const fileManager = new FileManager(config);
  const listed = config.supportedLocales.includes(locale);
  const hasFile = fileManager.exists(locale);

  if (locale === config.defaultLocale) {
    fail(`Cannot remove default locale "${locale}". Change defaultLocale first.`);
  }
  if (!listed && !hasFile) {
    fail(
      `Locale "${locale}" is not supported: no ${locale}.json file and no entry in supportedLocales.`
    );
  }

  const nextLocales = config.supportedLocales.filter((entry) => entry !== locale);

  if (hasFile) {
    console.log(`Delete ${fileManager.pathFor(locale)}`);
  } else {
    console.log(`${locale}.json is already missing`);
  }
  if (listed) {
    console.log(`Update ${configPath(flags)}\n  supportedLocales: ${nextLocales.join(", ")}`);
  }

  if (!canApply(flags)) return;

  // Drop the entry first: an orphan file is ignored by every command, a missing one is not.
  if (listed) writeSupportedLocales(readRawConfig(flags), nextLocales);
  if (hasFile) fileManager.remove(locale);

  console.log(`\n✔ Locale "${locale}" removed.`);
}

// ---------- key commands ----------

async function addKey(positionals, flags) {
  const key = positionals[0];
  const value = flags.value;

  if (!key || value === undefined || value === "") {
    fail('Usage: add:key <key> --value "<value>"');
  }

  const config = loadConfig(flags);
  const fileManager = new FileManager(config);

  checkReportPath(flags, config);
  console.log(`Add key "${key}"`);
  console.log(`  value: ${JSON.stringify(value)}`);

  for (const locale of config.supportedLocales) {
    const flat = flattenObject(fileManager.read(locale));
    validateNoStructuralConflict(flat, key);

    if (flat[key] !== undefined) {
      fail(`Key "${key}" already exists in locale "${locale}". Use update:key instead.`);
    }
  }

  console.log(`  locales: ${config.supportedLocales.join(", ")}`);
  console.log(`  provider: ${providerLabel(flags)}`);

  if (!canApply(flags)) return;

  const translator = commandTranslator("add:key", flags);
  const targets = config.supportedLocales.filter(
    (locale) => locale !== config.defaultLocale
  );
  const translations = { [config.defaultLocale]: value };
  const results = translator ? await mapWithConcurrency(targets, TRANSLATE_CONCURRENCY, async (locale) => {
    const [result] = await translateMany(translator, [value], locale, config.defaultLocale);
    return { locale, key, ...result };
  }) : [];
  reviewTranslations("add:key", flags, results);
  for (const locale of targets) translations[locale] = "";
  for (const result of results) translations[result.locale] = result.text;

  for (const locale of config.supportedLocales) {
    const flat = flattenObject(fileManager.read(locale));
    flat[key] = translations[locale];
    fileManager.write(locale, rebuild(config, flat));
  }

  translationReport("add:key", flags, results, "applied");
  console.log(`\n✔ Added "${key}" to ${config.supportedLocales.length} locale(s).`);
}

async function updateKey(positionals, flags) {
  const key = positionals[0];
  const value = flags.value;

  if (!key || value === undefined) {
    fail('Usage: update:key <key> --value "<value>" [-l <locale> | --sync]');
  }

  const config = loadConfig(flags);
  const fileManager = new FileManager(config);
  checkReportPath(flags, config);
  const targetLocale = flags.locale ?? config.defaultLocale;
  let sync = flags.sync === true;

  if (flags.locale && sync) {
    console.log("⚠ --locale and --sync are mutually exclusive. Using --locale.");
    sync = false;
  }

  if (!config.supportedLocales.includes(targetLocale)) {
    fail(`Locale "${targetLocale}" is not defined in configuration.`);
  }

  const localesToUpdate = sync ? config.supportedLocales : [targetLocale];

  for (const locale of localesToUpdate) {
    const flat = flattenObject(fileManager.read(locale));
    validateNoStructuralConflict(flat, key);
    if (flat[key] === undefined) {
      fail(`Key "${key}" does not exist in locale "${locale}".`);
    }
  }

  const targetFlat = flattenObject(fileManager.read(targetLocale));

  console.log(`Update key "${key}"`);
  console.log(`  target: ${targetLocale}`);
  console.log(`  old value: ${JSON.stringify(targetFlat[key])}`);
  console.log(`  new value: ${JSON.stringify(value)}`);
  if (sync) {
    console.log(`  sync: translate to ${config.supportedLocales.length} locale(s)`);
    console.log(`  provider: ${providerLabel(flags)}`);
  }

  if (!canApply(flags)) return;

  const translator = sync ? commandTranslator("update:key", flags) : null;
  const translations = { [targetLocale]: value };
  let results = [];

  if (sync) {
    const targets = config.supportedLocales.filter(
      (locale) => locale !== targetLocale
    );

    if (!translator) {
      for (const locale of targets) {
        translations[locale] = flattenObject(fileManager.read(locale))[key];
      }
    } else {
      results = await mapWithConcurrency(targets, TRANSLATE_CONCURRENCY, async (locale) => {
        const [result] = await translateMany(translator, [value], locale, targetLocale);
        return { locale, key, ...result };
      });
      reviewTranslations("update:key", flags, results);
      for (const result of results) translations[result.locale] = result.text;
    }
  }

  for (const locale of localesToUpdate) {
    const flat = flattenObject(fileManager.read(locale));
    flat[key] = translations[locale];
    fileManager.write(locale, rebuild(config, flat));
  }

  translationReport("update:key", flags, results, "applied");
  console.log(`\n✔ Updated "${key}" in ${localesToUpdate.length} locale(s).`);
}

function removeKey(positionals, flags) {
  const key = positionals[0];
  if (!key) fail("Usage: remove:key <key>");

  const config = loadConfig(flags);
  const fileManager = new FileManager(config);

  const containing = config.supportedLocales.filter(
    (locale) => flattenObject(fileManager.read(locale))[key] !== undefined
  );

  if (containing.length === 0) {
    fail(`Key "${key}" does not exist in any locale.`);
  }

  console.log(`Remove key "${key}" from:`);
  for (const locale of containing) console.log(`  - ${locale}.json`);

  if (!canApply(flags)) return;

  for (const locale of config.supportedLocales) {
    const flat = flattenObject(fileManager.read(locale));
    if (flat[key] !== undefined) delete flat[key];
    fileManager.write(locale, rebuild(config, flat, { prune: true }));
  }

  console.log(`\n✔ Removed "${key}" from ${containing.length} locale(s).`);
}

// ---------- validation ----------

async function validate(_positionals, flags) {
  const config = loadConfig(flags);
  const fileManager = new FileManager(config);
  checkReportPath(flags, config);
  const defaultLocale = config.defaultLocale;
  const referenceFlat = flattenObject(fileManager.read(defaultLocale));
  const referenceKeys = new Set(Object.keys(referenceFlat));

  const otherLocales = config.supportedLocales.filter(
    (locale) => locale !== defaultLocale
  );

  const reports = [];

  console.log(`\nValidating against default locale "${defaultLocale}"...\n`);

  for (const locale of otherLocales) {
    const localeFlat = flattenObject(fileManager.read(locale));
    const localeKeys = new Set(Object.keys(localeFlat));

    const missingKeys = [...referenceKeys].filter((key) => !localeKeys.has(key));
    const extraKeys = [...localeKeys].filter((key) => !referenceKeys.has(key));
    const typeMismatches = [];

    for (const key of referenceKeys) {
      if (!localeKeys.has(key)) continue;
      const expected = valueType(referenceFlat[key]);
      const actual = valueType(localeFlat[key]);
      if (expected !== actual) typeMismatches.push({ key, expected, actual });
    }

    reports.push({ locale, missingKeys, extraKeys, typeMismatches });
  }

  let total = 0;

  for (const report of reports) {
    const count =
      report.missingKeys.length +
      report.extraKeys.length +
      report.typeMismatches.length;

    if (count === 0) {
      console.log(`  ✔ ${report.locale}.json — no issues`);
      continue;
    }

    total += count;
    console.log(`  ✘ ${report.locale}.json — ${count} issue(s)`);

    if (report.missingKeys.length > 0) {
      console.log(`    Missing keys (${report.missingKeys.length}):`);
      for (const key of report.missingKeys.slice(0, 10)) console.log(`      - ${key}`);
      if (report.missingKeys.length > 10) {
        console.log(`      ... and ${report.missingKeys.length - 10} more`);
      }
    }

    if (report.extraKeys.length > 0) {
      console.log(`    Extra keys (${report.extraKeys.length}):`);
      for (const key of report.extraKeys.slice(0, 10)) console.log(`      - ${key}`);
      if (report.extraKeys.length > 10) {
        console.log(`      ... and ${report.extraKeys.length - 10} more`);
      }
    }

    if (report.typeMismatches.length > 0) {
      console.log(`    Type mismatches (${report.typeMismatches.length}):`);
      for (const mismatch of report.typeMismatches.slice(0, 10)) {
        console.log(
          `      - ${mismatch.key}: expected ${mismatch.expected}, got ${mismatch.actual}`
        );
      }
      if (report.typeMismatches.length > 10) {
        console.log(`      ... and ${report.typeMismatches.length - 10} more`);
      }
    }
  }

  console.log("");

  if (total === 0) {
    translationReport("validate", flags, [], "unchanged");
    console.log("All translation files are structurally valid; use check:quality to audit their values.\n");
    return;
  }

  const fixable = reports.filter(
    (report) =>
      report.missingKeys.length > 0 ||
      report.extraKeys.length > 0 ||
      report.typeMismatches.length > 0
  );

  console.log(`Found ${total} issue(s) in ${fixable.length} locale file(s).`);
  console.log("Fix plan:");
  for (const report of fixable) {
    const toTranslate = report.missingKeys.length + report.typeMismatches.length;
    console.log(
      `  ${report.locale}.json: add/translate ${toTranslate}, remove ${report.extraKeys.length}`
    );
  }
  console.log(`  provider: ${providerLabel(flags)}`);

  if (flags.ci && !flags.yes) {
    fail(
      `CI mode: validation found ${total} issue(s). Re-run with --yes to auto-correct.`
    );
  }

  if (flags["dry-run"]) {
    console.log(
      "\n[dry-run] No translations were requested and no files were modified."
    );
    return;
  }

  if (!flags.yes) {
    throw new ConfirmationRequired(
      "Review the fix plan above, then re-run with --yes to auto-correct."
    );
  }

  const translator = commandTranslator("validate", flags);
  const outcomes = [];
  const pending = [];

  for (const report of fixable) {
    const localeFlat = flattenObject(fileManager.read(report.locale));
    const targetKeys = [
      ...report.missingKeys,
      ...report.typeMismatches.map((mismatch) => mismatch.key)
    ];

    // A number, boolean or null needs no provider call — copy it so the locale
    // matches the reference type instead of turning it into a string.
    const keysToTranslate = targetKeys.filter(
      (key) => typeof referenceFlat[key] === "string"
    );
    for (const key of targetKeys) {
      if (typeof referenceFlat[key] !== "string") localeFlat[key] = referenceFlat[key];
    }

    if (keysToTranslate.length > 0) {
      console.log(`  Translating ${keysToTranslate.length} key(s) to ${report.locale}...`);
    }

    if (!translator) {
      for (const key of keysToTranslate) localeFlat[key] = "";
    } else {
      const results = await translateMany(
        translator,
        keysToTranslate.map((key) => referenceFlat[key]),
        report.locale,
        defaultLocale
      );
      keysToTranslate.forEach((key, index) => {
        const result = results[index];
        outcomes.push({ locale: report.locale, key, ...result });
        if (!result.error) localeFlat[key] = result.text;
      });
    }

    for (const key of report.extraKeys) delete localeFlat[key];

    pending.push({ locale: report.locale, data: rebuild(config, localeFlat) });
  }

  reviewTranslations("validate", flags, outcomes);
  for (const { locale, data } of pending) {
    fileManager.write(locale, data);
    console.log(`  ✔ Fixed ${locale}.json`);
  }
  translationReport("validate", flags, outcomes, "applied");
  console.log(`\n✔ Auto-corrected ${fixable.length} locale file(s).\n`);
}

async function checkQuality(_positionals, flags) {
  const config = loadConfig(flags);
  checkReportPath(flags, config);
  const files = new FileManager(config);
  const reference = flattenObject(files.read(config.defaultLocale));
  const issues = [];
  const invalidSource = new Set();
  for (const [key, source] of Object.entries(reference)) {
    if (typeof source !== "string") continue;
    const found = translationIssues(source, source, {
      sourceLocale: config.defaultLocale, targetLocale: config.defaultLocale
    }).filter((issue) => issue.severity === "error");
    if (found.length) invalidSource.add(key);
    issues.push(...found.map((issue) => ({ locale: config.defaultLocale, key, ...issue })));
  }
  let checked = 0;
  for (const locale of config.supportedLocales) {
    if (locale === config.defaultLocale) continue;
    const target = flattenObject(files.read(locale));
    for (const [key, source] of Object.entries(reference)) {
      if (typeof source !== "string" || invalidSource.has(key)) continue;
      checked += 1;
      const found = translationIssues(source, target[key], {
        sourceLocale: config.defaultLocale, targetLocale: locale
      });
      issues.push(...found.map((issue) => ({ locale, key, ...issue })));
    }
  }
  const payload = {
    checked,
    errors: issues.filter((issue) => issue.severity === "error").length,
    warnings: issues.filter((issue) => issue.severity === "warning").length,
    issues
  };
  if (flags.report !== undefined) writeReport(flags.report, payload);
  else if (flags.json) console.log(JSON.stringify(payload, null, 2));
  else {
    console.log(`Checked ${checked} translation(s): ${payload.errors} error(s), ${payload.warnings} review warning(s).`);
    for (const issue of issues) {
      console.log(`  ${issue.locale}:${issue.key} [${issue.severity}/${issue.code}] ${issue.message}`);
    }
    console.log("Structural and lexical checks do not certify linguistic quality; review wording with a fluent speaker.");
  }
  if (flags.ci && issues.length) process.exitCode = 1;
}

// ---------- maintenance ----------

async function cleanUnused(_positionals, flags) {
  const config = loadConfig(flags);
  const fileManager = new FileManager(config);
  const patterns = config.compiledUsagePatterns;

  if (!patterns || patterns.length === 0) {
    fail("No usagePatterns defined in config.");
  }

  const pattern = flags.files ?? "src/**/*.{ts,tsx,js,jsx,html}";
  const asJson = flags.json === true;
  const reportFile = flags.report;

  if (!asJson && reportFile === undefined) {
    console.log(`Scanning "${pattern}" for translation usage...`);
  }

  const files = await globFiles(pattern);

  // An empty scan would mark the whole catalog unused; that is a bad --files glob
  // or wrong usagePatterns, never a real result.
  if (files.length === 0) {
    fail(
      `No files matched "${pattern}", so every key would look unused. ` +
        "Fix --files or usagePatterns before cleaning."
    );
  }

  const used = new Set();

  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    for (const key of collectUsedKeys(content, patterns)) used.add(key);
  }

  const defaultFlat = flattenObject(fileManager.read(config.defaultLocale));
  const unusedKeys = Object.keys(defaultFlat).filter((key) => !used.has(key));

  // --json/--report are review modes: stdout stays machine-readable and nothing
  // is deleted, so the full key list can be inspected before a mutating run.
  if (asJson || reportFile !== undefined) {
    const payload = {
      scannedFiles: files.length,
      usedKeys: used.size,
      unusedKeys,
      removeFrom: config.supportedLocales
    };

    if (asJson) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }

    writeReport(reportFile, payload);
    console.log(
      `${unusedKeys.length} unused key(s) listed; nothing was removed. ` +
        `Re-run with --yes to delete them from ${config.supportedLocales.join(", ")}.`
    );
    return;
  }

  console.log(`Scanned ${files.length} file(s); found ${used.size} used key(s).`);

  if (unusedKeys.length === 0) {
    console.log("\n✔ No unused translation keys found.\n");
    return;
  }

  console.log(`\nUnused keys (${unusedKeys.length}):`);
  for (const key of unusedKeys.slice(0, 20)) console.log(`  - ${key}`);
  if (unusedKeys.length > 20) {
    console.log(
      `  ... and ${unusedKeys.length - 20} more` +
        " (full list: --report <file> or --json)"
    );
  }

  console.log(`\nRemove them from: ${config.supportedLocales.join(", ")}`);

  if (!canApply(flags)) return;

  for (const locale of config.supportedLocales) {
    const flat = flattenObject(fileManager.read(locale));
    for (const key of unusedKeys) delete flat[key];
    fileManager.write(locale, rebuild(config, flat));
    console.log(`  ✔ Updated ${locale}.json`);
  }

  console.log(`\n✔ Removed ${unusedKeys.length} unused key(s) from all locales.\n`);
}

function writeReport(file, data) {
  fs.mkdirSync(path.dirname(path.resolve(process.cwd(), file)), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  console.log(`\n✔ Full report written to ${file}`);
}

async function checkTranslations(_positionals, flags) {
  const pattern = flags.files ?? DEFAULT_TRANSLATION_FILES;
  const files = await globFiles(pattern);
  const perFile =
    flags.limit === undefined
      ? DEFAULT_FINDINGS_PER_FILE
      : parsePositiveInt(flags.limit, "--limit");
  const asJson = flags.json === true;

  let patterns = [];
  const configFile = configPath(flags);
  if (fs.existsSync(configFile)) {
    patterns = loadConfig(flags).compiledUsagePatterns;
  }

  const reported = [];
  const skipped = [];
  const limitations = [];

  for (const sourceFile of files) {
    if (!supportsTranslationCheck(sourceFile)) {
      skipped.push({ file: sourceFile, reason: "Unsupported source dialect; this matched file was not checked." });
      continue;
    }
    try {
      const content = fs.readFileSync(sourceFile, "utf8");
      const result = scanTranslationSource(sourceFile, content, patterns);
      if (result.findings.length) reported.push({ file: sourceFile, findings: result.findings });
      limitations.push(...result.limitations.map((entry) => ({ file: sourceFile, ...entry })));
    } catch (error) {
      skipped.push({ file: sourceFile, reason: error.message });
    }
  }

  const summary = {
    scanned: files.length,
    reported: reported.length,
    complete: files.length > 0 && skipped.length === 0 && limitations.length === 0,
    limitations
  };
  const failedCheck = reported.length > 0 || !summary.complete;
  if (flags.ci && failedCheck) process.exitCode = 1;

  if (flags.report !== undefined) {
    // "No untranslated text" would be a false all-clear when the glob matched nothing.
    if (files.length === 0) {
      console.log(`No supported source files found matching "${pattern}".`);
    } else if (reported.length === 0 && summary.complete) {
      console.log(`No hardcoded text detected in ${files.length} file(s); runtime-generated text is not covered.`);
    }
    writeReport(flags.report, { ...summary, files: reported, skipped });
    return;
  }

  if (asJson) {
    console.log(JSON.stringify({ ...summary, files: reported, skipped }, null, 2));
    return;
  }

  if (files.length === 0) {
    console.log(`No supported source files found matching "${pattern}".`);
    return;
  }

  if (limitations.length) {
    console.log(`Incomplete analysis in ${limitations.length} source region(s):`);
    for (const entry of limitations.slice(0, MAX_LISTED_FILES)) {
      console.log(`  - ${entry.file}:${entry.line}: ${entry.reason}`);
    }
    if (limitations.length > MAX_LISTED_FILES) console.log("  Use --json for all limitations.");
  }
  if (reported.length === 0) {
    console.log(summary.complete
      ? `No untranslated text found in ${files.length} file(s); runtime-generated text is not covered.`
      : "Scan incomplete; unexamined regions require manual review.");
    printSkipped(skipped);
    return;
  }

  console.log(
    `Files with untranslated text (${reported.length} of ${files.length} scanned):`
  );

  for (const entry of reported.slice(0, MAX_LISTED_FILES)) {
    console.log(`  - ${entry.file}`);
    for (const finding of entry.findings.slice(0, perFile)) {
      console.log(`      ${finding.line}: ${finding.text} [${finding.kind}, ${finding.confidence}]`);
    }
  }

  if (reported.length > MAX_LISTED_FILES) {
    console.log(
      `  ... and ${reported.length - MAX_LISTED_FILES} more file(s)` +
        " (use --json, or --report <file> for the full list)"
    );
  }

  console.log(
    `\nFindings use full-file context and original source positions; review before editing. ` +
      `Showing up to ${perFile} finding(s) per file and ${MAX_LISTED_FILES} file(s). ` +
      "JSON reports contain every finding. Runtime-generated text is not covered."
  );

  printSkipped(skipped);

  if (flags.ci) {
    fail(`CI mode: ${reported.length} file(s) contain untranslated text.`);
  }
}

function printSkipped(skipped) {
  if (skipped.length === 0) return;

  console.log(`\nSkipped ${skipped.length} file(s) that could not be checked:`);
  for (const entry of skipped.slice(0, 10)) {
    console.log(`  - ${entry.file}: ${entry.reason}`);
  }
  if (skipped.length > 10) {
    console.log(`  ... and ${skipped.length - 10} more (review these by hand)`);
  }
}

// ---------- help ----------

function printHelp() {
  console.log(`i18n toolbelt — manage translation JSON files (no npm dependencies)

Usage:
  node "${SCRIPT}" <command> [arguments] [flags]

Requires Node >= ${MIN_NODE_MAJOR} with global fetch. Without a compatible Node, use the
"Without Node" fallback in SKILL.md and edit the locale JSON files directly.
Upstream reference: ${UPSTREAM_BASELINE}. See the skill documentation for intentional differences.

Commands:
  init                       Create ${CONFIG_FILE_NAME} and an empty file per locale
  detect                     Suggest config from existing locale directories
  config                     Show resolved config and locale file status
  add:lang <lang>            Create <lang>.json and list it (--from <locale> to clone)
  remove:lang <lang>         Delete <lang>.json and unlist it
  add:key <key>              Add key to all locales, translating the value
  update:key <key>           Update a key (--locale, --sync, --provider)
  remove:key <key>           Remove key from all locales
  validate                   Report/fix missing, extra, type-mismatched keys
  clean:unused               Remove keys unused by usagePatterns scan
  check:translations         List hardcoded UI text and incomplete source analysis
  check:quality              Audit existing strings, placeholders and ICU without providers
  help                       Show this help

Common flags:
  -y, --yes                  Apply changes (without it, print plan and exit 2)
  --dry-run                  Print the plan without writing or translating
  --ci                       Fail instead of prompting; needs --yes to apply
  -f, --force                Overwrite an existing config (init only)
  -p, --provider <name>      Translation provider: google | openai
  --no-translate             Skip translation; fill missing values with ""
  --model <name>             OpenAI model (default gpt-3.5-turbo)
  --base-url <url>           OpenAI-compatible endpoint (Ollama, LM Studio, vLLM); needs --model
  --config <path>            Config file path (default ${CONFIG_FILE_NAME})

Command options:
  add:key     -v, --value <text>
  update:key  -v, --value <text>  -l, --locale <locale>  -s, --sync
  add:lang    --from <locale>
  init        --locales-path <dir>  --default-locale <code>
              --locales <a,b,c>     --key-style flat|nested
              --usage-patterns '<json-array>'   --no-auto-sort
  clean:unused        --files <glob> (default src/**/*.{ts,tsx,js,jsx,html})
                      --json | --report <file>  (complete unused-key list)
  check:translations  --files <glob>  --ci  --limit <n> (display limit per file, default 5)
                      --json | --report <file>  (all findings and limitations)
  check:quality       --ci  --json | --report <file>  (read-only quality audit)
  add:key/update:key/validate  --report <new-file>  (translation failures and warnings)

Translation/provider failures exit 1 before any locale write. Reports require a new
path; --no-translate explicitly permits empty slots. CI scans also fail on incomplete
analysis or zero matching files; quality CI fails on errors and review warnings.

Values starting with "-" need --value=<text>; clustered short flags must end
with the value flag (-yv "<text>", never -vy "<text>").

Exit codes:
  0 success, 1 error (or CI check failed), 2 changes need --yes

Examples:
  node "${SCRIPT}" init --locales-path ./locales --locales en,de
  node "${SCRIPT}" validate --dry-run
  node "${SCRIPT}" validate --yes
  node "${SCRIPT}" add:key welcome.title -v "Welcome" --provider google
  node "${SCRIPT}" validate --yes --base-url http://localhost:11434/v1 --model llama3.1
  node "${SCRIPT}" check:translations --files "src/**/*.{html,vue,tsx}"
`);
}
