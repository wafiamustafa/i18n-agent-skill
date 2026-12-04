import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

export const CLI = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "scripts",
  "i18n.mjs"
);

export const BASE_CONFIG = {
  localesPath: "./locales",
  defaultLocale: "en",
  supportedLocales: ["en", "es"],
  keyStyle: "nested",
  usagePatterns: ["t\\(['\"](?<key>.*?)['\"]\\)"],
  autoSort: true
};

/** Provider keys are stripped so a test can never reach a real API. */
function cleanEnv(extra) {
  const env = { ...process.env, ...extra };
  for (const name of [
    "OPENAI_API_KEY",
    "GOOGLE_API_KEY",
    "OPENAI_BASE_URL",
    "I18N_CLI_ENV_FILE",
    "I18N_CLI_CONFIG"
  ]) {
    delete env[name];
  }
  return env;
}

export function tempProject(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "i18n-skill-test-"));
  writeFiles(dir, files);
  return dir;
}

export function writeFiles(dir, files) {
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(dir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf8");
  }
}

export function run(cwd, args, env = {}) {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      { cwd, env: cleanEnv(env), maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          code: error ? error.code ?? 1 : 0,
          stdout,
          stderr,
          output: `${stdout}${stderr}`
        });
      }
    );
  });
}

export function readJson(cwd, relative) {
  return JSON.parse(fs.readFileSync(path.join(cwd, relative), "utf8"));
}

export function cleanup(cwd) {
  fs.rmSync(cwd, { recursive: true, force: true });
}
