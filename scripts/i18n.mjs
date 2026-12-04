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
  removeEmptyObjects,
  unflattenObject,
  validateNoStructuralConflict
} from "./lib/core.mjs";
import { createTranslator, providerLabel } from "./lib/translate.mjs";
import {
  collectUsedKeys,
  hasUntranslatedText,
  supportsTranslationCheck
} from "./lib/scan.mjs";

const SCRIPT = process.argv[1] ?? "i18n.mjs";

const ISO_639_1 = new Set(
  "aa ab ae af ak am an ar as av ay az ba be bg bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu".split(
    " "
  )
);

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
  "check:translations": checkTranslations
};

const MIN_NODE_MAJOR = 18;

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

function validateLocaleCode(code) {
  const parts = code.split("-");

  if (!/^[a-z]{2}$/.test(parts[0]) || !ISO_639_1.has(parts[0])) {
    fail(`Invalid language code: ${code}`);
  }
  if (parts.length === 2 && !/^(?:[A-Za-z]{2}|[0-9]{3})$/.test(parts[1])) {
    fail(`Invalid language code: ${code}`);
  }
  if (parts.length > 2) {
    fail(`Invalid language code: ${code}`);
  }
}

function rebuild(config, flat, { prune = false } = {}) {
  if (config.keyStyle !== "nested") return flat;
  const nested = unflattenObject(flat);
  return prune ? removeEmptyObjects(nested) : nested;
}

async function translate(translator, value, targetLocale, sourceLocale) {
  const text = typeof value === "string" ? value : String(value ?? "");
  if (text === "") return "";
  const result = await translator.translate({ text, targetLocale, sourceLocale });
  return result.text;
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
      .filter((name) => /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(name))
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

  const translator = createTranslator(flags);
  const translations = { [config.defaultLocale]: value };

  for (const locale of config.supportedLocales) {
    if (locale === config.defaultLocale) continue;

    if (!translator) {
      translations[locale] = "";
      continue;
    }

    try {
      translations[locale] = await translate(
        translator,
        value,
        locale,
        config.defaultLocale
      );
    } catch (error) {
      console.log(`  ⚠ Failed to translate to "${locale}": ${error.message}`);
      translations[locale] = "";
    }
  }

  for (const locale of config.supportedLocales) {
    const flat = flattenObject(fileManager.read(locale));
    flat[key] = translations[locale];
    fileManager.write(locale, rebuild(config, flat));
  }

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

  const translator = sync ? createTranslator(flags) : null;
  const translations = { [targetLocale]: value };

  if (sync) {
    for (const locale of config.supportedLocales) {
      if (locale === targetLocale) continue;

      if (!translator) {
        translations[locale] = flattenObject(fileManager.read(locale))[key];
        continue;
      }

      try {
        translations[locale] = await translate(translator, value, locale, targetLocale);
      } catch (error) {
        console.log(`  ⚠ Failed to translate to "${locale}": ${error.message}`);
        translations[locale] = flattenObject(fileManager.read(locale))[key];
      }
    }
  }

  for (const locale of localesToUpdate) {
    const flat = flattenObject(fileManager.read(locale));
    flat[key] = translations[locale];
    fileManager.write(locale, rebuild(config, flat));
  }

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
      const expected = typeof referenceFlat[key];
      const actual = typeof localeFlat[key];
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
    console.log("✔ All translation files are valid.\n");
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

  const translator = createTranslator(flags);

  for (const report of fixable) {
    const localeFlat = flattenObject(fileManager.read(report.locale));
    const keysToTranslate = [
      ...report.missingKeys,
      ...report.typeMismatches.map((mismatch) => mismatch.key)
    ];

    if (keysToTranslate.length > 0) {
      console.log(`  Translating ${keysToTranslate.length} key(s) to ${report.locale}...`);
    }

    for (const key of keysToTranslate) {
      if (!translator) {
        localeFlat[key] = "";
        continue;
      }

      try {
        localeFlat[key] = await translate(
          translator,
          referenceFlat[key],
          report.locale,
          defaultLocale
        );
      } catch (error) {
        console.log(
          `    ⚠ Failed to translate "${key}" to ${report.locale}: ${error.message}`
        );
        localeFlat[key] = "";
      }
    }

    for (const key of report.extraKeys) delete localeFlat[key];

    fileManager.write(report.locale, rebuild(config, localeFlat));
    console.log(`  ✔ Fixed ${report.locale}.json`);
  }

  console.log(`\n✔ Auto-corrected ${fixable.length} locale file(s).\n`);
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

  console.log(`Scanning "${pattern}" for translation usage...`);

  const files = await globFiles(pattern);
  const used = new Set();

  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    for (const key of collectUsedKeys(content, patterns)) used.add(key);
  }

  console.log(`Scanned ${files.length} file(s); found ${used.size} used key(s).`);

  const defaultFlat = flattenObject(fileManager.read(config.defaultLocale));
  const unusedKeys = Object.keys(defaultFlat).filter((key) => !used.has(key));

  if (unusedKeys.length === 0) {
    console.log("\n✔ No unused translation keys found.\n");
    return;
  }

  console.log(`\nUnused keys (${unusedKeys.length}):`);
  for (const key of unusedKeys.slice(0, 20)) console.log(`  - ${key}`);
  if (unusedKeys.length > 20) {
    console.log(`  ... and ${unusedKeys.length - 20} more`);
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

async function checkTranslations(_positionals, flags) {
  const pattern = flags.files ?? DEFAULT_TRANSLATION_FILES;
  const files = (await globFiles(pattern)).filter(supportsTranslationCheck);

  if (files.length === 0) {
    console.log(`No supported source files found matching "${pattern}".`);
    return;
  }

  let patterns = [];
  const file = configPath(flags);
  if (fs.existsSync(file)) {
    patterns = loadConfig(flags).compiledUsagePatterns;
  }

  const untranslated = [];

  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    try {
      if (hasUntranslatedText(file, content, patterns)) untranslated.push(file);
    } catch (error) {
      fail(`Failed to check "${file}": ${error.message}`);
    }
  }

  if (untranslated.length === 0) {
    console.log(`✔ No untranslated text found in ${files.length} file(s).`);
    return;
  }

  console.log(`Files with untranslated text (${untranslated.length}):`);
  for (const file of untranslated) console.log(`  - ${file}`);

  if (flags.ci) {
    fail(`CI mode: ${untranslated.length} file(s) contain untranslated text.`);
  }
}

// ---------- help ----------

function printHelp() {
  console.log(`i18n toolbelt — manage translation JSON files (no npm dependencies)

Usage:
  node "${SCRIPT}" <command> [arguments] [flags]

Requires Node >= ${MIN_NODE_MAJOR} with global fetch. Without a compatible Node, use the
"Without Node" fallback in SKILL.md and edit the locale JSON files directly.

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
  check:translations         List files with hardcoded UI text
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
  check:translations  --files <glob>  --ci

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
