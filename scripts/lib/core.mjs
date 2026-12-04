import fs from "node:fs";
import path from "node:path";

export const CONFIG_FILE_NAME = "i18n-cli.config.json";
export const DEFAULT_TRANSLATION_FILES =
  "**/*.{html,htm,vue,cshtml,twig,jinja,jinja2,j2,jsx,tsx,js,ts,blade.php}";
export const DEFAULT_USAGE_PATTERNS = [
  "t\\(['\"](.*?)['\"]\\)",
  "translate\\(['\"](.*?)['\"]\\)",
  "i18n\\.t\\(['\"](.*?)['\"]\\)"
];

const SCAN_IGNORED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "coverage",
  "vendor",
  "obj",
  "bin",
  "target",
  "Pods",
  ".venv",
  "venv",
  "__pycache__",
  ".git",
  ".next",
  ".nuxt",
  ".output",
  ".svelte-kit",
  ".angular",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".gradle"
]);

const DANGEROUS_KEY_SEGMENTS = new Set([
  "__proto__",
  "constructor",
  "prototype"
]);

// ---------- errors ----------

export class ConfirmationRequired extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfirmationRequired";
  }
}

export function fail(message) {
  throw new Error(message);
}

export function parsePositiveInt(value, flagName) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    fail(`${flagName} must be a positive integer (got "${value}").`);
  }
  return parsed;
}

// ---------- argument parsing ----------

const BOOLEAN_FLAGS = new Set([
  "yes",
  "dry-run",
  "ci",
  "force",
  "sync",
  "help",
  "detect",
  "translate",
  "auto-sort",
  "json"
]);

const VALUE_FLAGS = new Set([
  "value",
  "locale",
  "provider",
  "from",
  "files",
  "config",
  "locales-path",
  "default-locale",
  "locales",
  "key-style",
  "usage-patterns",
  "model",
  "base-url",
  "limit",
  "report"
]);

const SHORT_FLAGS = {
  y: "yes",
  f: "force",
  s: "sync",
  h: "help",
  v: "value",
  l: "locale",
  p: "provider"
};

/** A token that this parser would itself treat as a flag; anything else is a value. */
function looksLikeFlag(token) {
  if (!token.startsWith("-") || token.length < 2) return false;
  if (token.startsWith("--")) return true;
  return [...token.slice(1)].every((char) => SHORT_FLAGS[char] !== undefined);
}

export function parseArgs(argv) {
  const flags = { translate: true };
  const positionals = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];

    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }

    if (token.startsWith("--")) {
      let name = token.slice(2);
      let inline;

      const eq = name.indexOf("=");
      if (eq !== -1) {
        inline = name.slice(eq + 1);
        name = name.slice(0, eq);
      }

      if (name === "no-translate") {
        flags.translate = false;
        continue;
      }

      if (name === "no-auto-sort") {
        flags["no-auto-sort"] = true;
        continue;
      }

      if (name.startsWith("no-") && BOOLEAN_FLAGS.has(name.slice(3))) {
        flags[name.slice(3)] = false;
        continue;
      }

      if (BOOLEAN_FLAGS.has(name)) {
        flags[name] = inline === undefined ? true : inline !== "false";
        continue;
      }

      if (VALUE_FLAGS.has(name)) {
        if (inline !== undefined) {
          flags[name] = inline;
        } else {
          const next = argv[i + 1];
          if (next === undefined || looksLikeFlag(next)) {
            fail(
              `Flag --${name} requires a value. ` +
                `For a value starting with "-", use --${name}=<value>.`
            );
          }
          flags[name] = next;
          i++;
        }
        continue;
      }

      fail(`Unknown flag --${name}. Run "help" to see available flags.`);
    }

    if (token.startsWith("-") && token.length > 1) {
      const short = token.slice(1);

      if (short.length > 1) {
        for (let index = 0; index < short.length; index++) {
          const char = short[index];
          const mapped = SHORT_FLAGS[char];
          if (mapped === undefined) fail(`Unknown flag -${char}.`);

          if (BOOLEAN_FLAGS.has(mapped)) {
            flags[mapped] = true;
            continue;
          }

          // Clustering a value flag anywhere but last would silently store `true`.
          if (index !== short.length - 1) {
            fail(
              `Flag -${char} requires a value and must come last when clustered ` +
                `(for example -y${char} "<value>", or write -y -${char} "<value>").`
            );
          }

          const next = argv[i + 1];
          if (next === undefined) fail(`Flag -${char} requires a value.`);
          flags[mapped] = next;
          i++;
        }
        continue;
      }

      const mapped = SHORT_FLAGS[short];
      if (mapped === undefined) fail(`Unknown flag -${short}.`);

      if (BOOLEAN_FLAGS.has(mapped)) {
        flags[mapped] = true;
      } else {
        const next = argv[i + 1];
        if (next === undefined) fail(`Flag -${short} requires a value.`);
        flags[mapped] = next;
        i++;
      }
      continue;
    }

    positionals.push(token);
  }

  const [command = "", ...rest] = positionals;
  return { command, positionals: rest, flags };
}

// ---------- config ----------

export function configPath(flags = {}) {
  return path.resolve(
    process.cwd(),
    flags.config ?? process.env.I18N_CLI_CONFIG ?? CONFIG_FILE_NAME
  );
}

export function loadConfig(flags = {}) {
  const file = configPath(flags);

  if (!fs.existsSync(file)) {
    fail(
      `Configuration file "${file}" not found.\n` +
        `Run "init" (or "detect") from the project root, or pass --config <path>.`
    );
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    fail(`Failed to parse ${file}. Ensure it contains valid JSON.`);
  }

  return normalizeConfig(raw, file);
}

export function normalizeConfig(raw, file = CONFIG_FILE_NAME) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    fail(`Invalid configuration in ${file}: expected a JSON object.`);
  }

  const errors = [];

  if (typeof raw.localesPath !== "string" || raw.localesPath.trim() === "") {
    errors.push("- localesPath: must be a non-empty string");
  }
  if (typeof raw.defaultLocale !== "string" || raw.defaultLocale.trim().length < 2) {
    errors.push("- defaultLocale: must be a string of at least 2 characters");
  }
  if (!Array.isArray(raw.supportedLocales) || raw.supportedLocales.length === 0) {
    errors.push("- supportedLocales: must be a non-empty array of locale codes");
  } else {
    for (const locale of raw.supportedLocales) {
      if (typeof locale !== "string" || locale.trim().length < 2) {
        errors.push("- supportedLocales: every entry must be a locale code of at least 2 characters");
        break;
      }
    }
  }
  if (raw.keyStyle !== undefined && raw.keyStyle !== "flat" && raw.keyStyle !== "nested") {
    errors.push('- keyStyle: must be "flat" or "nested"');
  }
  if (raw.usagePatterns !== undefined && !Array.isArray(raw.usagePatterns)) {
    errors.push("- usagePatterns: must be an array of regex strings");
  } else if (Array.isArray(raw.usagePatterns)) {
    raw.usagePatterns.forEach((pattern, index) => {
      if (typeof pattern !== "string") {
        errors.push(`- usagePatterns[${index}]: must be a string`);
      }
    });
  }
  if (raw.autoSort !== undefined && typeof raw.autoSort !== "boolean") {
    errors.push("- autoSort: must be a boolean");
  }

  if (errors.length > 0) {
    fail(`Invalid configuration in ${file}:\n${errors.join("\n")}`);
  }

  const config = {
    localesPath: raw.localesPath,
    defaultLocale: raw.defaultLocale,
    supportedLocales: [...raw.supportedLocales],
    keyStyle: raw.keyStyle ?? "nested",
    usagePatterns: raw.usagePatterns ?? [],
    autoSort: raw.autoSort ?? true
  };

  if (!config.supportedLocales.includes(config.defaultLocale)) {
    fail(
      `defaultLocale "${config.defaultLocale}" must be included in supportedLocales.`
    );
  }

  const seen = new Set();
  const duplicates = [];
  for (const locale of config.supportedLocales) {
    if (seen.has(locale)) duplicates.push(locale);
    seen.add(locale);
  }
  if (duplicates.length > 0) {
    fail(`Duplicate locales found in supportedLocales: ${duplicates.join(", ")}`);
  }

  config.compiledUsagePatterns = compileUsagePatterns(config.usagePatterns);
  return config;
}

export function compileUsagePatterns(patterns) {
  return patterns.map((pattern, index) => {
    let regex;
    try {
      regex = new RegExp(pattern, "g");
    } catch (error) {
      fail(`Invalid regex in usagePatterns[${index}]: ${String(error)}`);
    }

    if (countCapturingGroups(pattern) === 0) {
      fail(
        `usagePatterns[${index}] must include a capturing group ` +
          `(use a named group like "(?<key>...)" or a standard "(...)" ).`
      );
    }

    return regex;
  });
}

function countCapturingGroups(pattern) {
  let count = 0;
  let inCharClass = false;

  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];

    if (char === "\\") {
      i += 1;
      continue;
    }
    if (char === "[") {
      inCharClass = true;
      continue;
    }
    if (char === "]" && inCharClass) {
      inCharClass = false;
      continue;
    }
    if (inCharClass) continue;
    if (char !== "(") continue;

    const next = pattern[i + 1];
    if (next !== "?") {
      count += 1;
      continue;
    }
    const next2 = pattern[i + 2];
    if (next2 !== "<") continue;

    const next3 = pattern[i + 3];
    if (next3 === "=" || next3 === "!") continue;
    count += 1;
  }

  return count;
}

// ---------- objects ----------

function assertSafeKeySegment(segment) {
  if (DANGEROUS_KEY_SEGMENTS.has(segment)) {
    fail(`Unsafe key segment "${segment}" is not allowed.`);
  }
}

export function flattenObject(obj, parentKey = "", result = Object.create(null)) {
  for (const key of Object.keys(obj)) {
    assertSafeKeySegment(key);
    const value = obj[key];
    const newKey = parentKey ? `${parentKey}.${key}` : key;

    if (value && typeof value === "object" && !Array.isArray(value)) {
      flattenObject(value, newKey, result);
    } else {
      result[newKey] = value;
    }
  }

  return result;
}

export function unflattenObject(flatObj) {
  const result = Object.create(null);

  for (const flatKey of Object.keys(flatObj)) {
    const keys = flatKey.split(".");
    let current = result;

    keys.forEach((key, index) => {
      assertSafeKeySegment(key);
      const isLast = index === keys.length - 1;

      if (isLast) {
        current[key] = flatObj[flatKey];
      } else {
        if (!current[key] || typeof current[key] !== "object") {
          current[key] = Object.create(null);
        }
        current = current[key];
      }
    });
  }

  return result;
}

export function removeEmptyObjects(obj) {
  if (Array.isArray(obj)) return obj;

  if (obj !== null && typeof obj === "object") {
    const cleaned = Object.create(null);

    for (const key of Object.keys(obj)) {
      assertSafeKeySegment(key);
      const value = removeEmptyObjects(obj[key]);

      if (
        value !== undefined &&
        (typeof value !== "object" || Object.keys(value).length > 0)
      ) {
        cleaned[key] = value;
      }
    }

    return cleaned;
  }

  return obj;
}

export function sortKeysRecursively(obj) {
  if (Array.isArray(obj)) {
    return obj.map((item) => sortKeysRecursively(item));
  }

  if (obj !== null && typeof obj === "object") {
    return Object.keys(obj)
      .sort()
      .reduce((acc, key) => {
        acc[key] = sortKeysRecursively(obj[key]);
        return acc;
      }, Object.create(null));
  }

  return obj;
}

export function validateNoStructuralConflict(flatObject, newKey) {
  const parts = newKey.split(".");

  for (let i = 1; i < parts.length; i++) {
    const parentPath = parts.slice(0, i).join(".");
    if (flatObject[parentPath] !== undefined) {
      fail(
        `Structural conflict detected:\n\n` +
          `Cannot create key "${newKey}" because "${parentPath}" ` +
          `is already defined as a non-object value.`
      );
    }
  }

  const prefix = `${newKey}.`;
  for (const existingKey of Object.keys(flatObject)) {
    if (existingKey.startsWith(prefix)) {
      fail(
        `Structural conflict detected:\n\n` +
          `Cannot create key "${newKey}" because it would overwrite nested keys like "${existingKey}".`
      );
    }
  }
}

// ---------- locale files ----------

export class FileManager {
  constructor(config) {
    this.config = config;
    this.localesPath = path.resolve(process.cwd(), config.localesPath);
  }

  pathFor(locale) {
    return path.join(this.localesPath, `${locale}.json`);
  }

  exists(locale) {
    return fs.existsSync(this.pathFor(locale));
  }

  read(locale) {
    const file = this.pathFor(locale);
    if (!fs.existsSync(file)) {
      fail(`Locale file "${locale}.json" does not exist (expected at ${file}).`);
    }
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      fail(`Invalid JSON in "${file}".`);
    }
  }

  write(locale, data, { dryRun = false } = {}) {
    const finalData = this.config.autoSort ? sortKeysRecursively(data) : data;
    if (dryRun) return;
    fs.mkdirSync(this.localesPath, { recursive: true });
    fs.writeFileSync(
      this.pathFor(locale),
      `${JSON.stringify(finalData, null, 2)}\n`,
      "utf8"
    );
  }

  create(locale, initialData, { dryRun = false } = {}) {
    if (this.exists(locale)) fail(`Locale "${locale}" already exists.`);
    if (dryRun) return;
    fs.mkdirSync(this.localesPath, { recursive: true });
    fs.writeFileSync(
      this.pathFor(locale),
      `${JSON.stringify(initialData, null, 2)}\n`,
      "utf8"
    );
  }

  remove(locale, { dryRun = false } = {}) {
    if (!this.exists(locale)) fail(`Locale "${locale}" does not exist.`);
    if (dryRun) return;
    fs.rmSync(this.pathFor(locale));
  }
}

// ---------- environment ----------

export function resolveApiKey(name) {
  if (process.env[name] !== undefined) {
    return process.env[name];
  }

  const customFile = process.env.I18N_CLI_ENV_FILE;
  if (customFile !== undefined) {
    if (!customFile.trim()) {
      fail("I18N_CLI_ENV_FILE must specify an environment file path.");
    }
    return readEnvironmentFile(customFile, true)[name];
  }

  const mode = process.env.I18N_CLI_ENV ?? process.env.NODE_ENV ?? "development";
  if (!/^[a-zA-Z0-9_-]+$/.test(mode)) {
    fail(
      "I18N_CLI_ENV / NODE_ENV must be an environment name such as development, production, or staging."
    );
  }

  const files = [
    `.env.${mode}.local`,
    ...(mode === "test" ? [] : [".env.local"]),
    `.env.${mode}`,
    ".env"
  ];

  for (const file of files) {
    const value = readEnvironmentFile(file)[name];
    if (value !== undefined) return value;
  }

  return undefined;
}

function readEnvironmentFile(file, required = false) {
  const filePath = path.resolve(process.cwd(), file);

  let content;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT" && !required) return {};
    fail(`Cannot read environment file "${filePath}" (${error.code ?? "unknown error"}).`);
  }

  return parseDotenv(content);
}

function parseDotenv(content) {
  const result = {};

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;

    const [, key, rawValue] = match;
    let value = rawValue.trim();

    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      const comment = value.search(/\s#/);
      if (comment !== -1) value = value.slice(0, comment).trim();
    }

    result[key] = value;
  }

  return result;
}

// ---------- glob ----------

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function expandBraces(pattern) {
  const match = /\{([^{}]*)\}/.exec(pattern);
  if (!match) return [pattern];

  const [full, body] = match;
  const options = body.split(",");
  return options.flatMap((option) =>
    expandBraces(pattern.replace(full, option))
  );
}

function globToRegExp(pattern) {
  let source = "";

  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];

    if (char === "*") {
      if (pattern[i + 1] === "*") {
        i += 1;
        if (pattern[i + 1] === "/") {
          i += 1;
          source += "(?:.*/)?";
        } else {
          source += ".*";
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }

    if (char === "?") {
      source += "[^/]";
      continue;
    }

    source += escapeRegExp(char);
  }

  return new RegExp(`^${source}$`);
}

export async function globFiles(pattern, { cwd = process.cwd() } = {}) {
  const regexes = expandBraces(pattern).map(globToRegExp);
  const results = [];

  function walk(dir) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const absolute = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (SCAN_IGNORED_DIRS.has(entry.name)) continue;
        walk(absolute);
        continue;
      }

      if (!entry.isFile()) continue;

      const relative = path
        .relative(cwd, absolute)
        .split(path.sep)
        .join("/");

      if (regexes.some((regex) => regex.test(relative))) {
        results.push(relative);
      }
    }
  }

  walk(cwd);
  return results.sort();
}

// ---------- output ----------

export function printPlan(lines) {
  for (const line of lines) console.log(line);
}
