import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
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
        JSON.stringify({ choices: [{ message: { content: `ES:${text}` } }] })
      );
    }, 120);
  });

  const cwd = outOfSyncProject(8);
  t.after(() => {
    server.close();
    cleanup(cwd);
  });

  const result = await run(cwd, [
    "validate", "--yes", "--base-url", baseUrl, "--model", "test-model"
  ]);

  assert.equal(result.code, 0, result.output);
  assert.equal(total, 16, "each key is attempted twice: one 503 then one success");
  assert.ok(maxInflight > 1, `expected parallel requests, saw max ${maxInflight}`);
  assert.ok(maxInflight <= 4, `concurrency cap exceeded: ${maxInflight}`);

  const es = readJson(cwd, "locales/es.json");
  assert.equal(es.k1, "ES:Value 1");
  assert.equal(es.k8, "ES:Value 8");
  assert.doesNotMatch(result.output, /Failed to translate/);
});

test("an unreachable endpoint warns, stores an empty value and exits 0", async (t) => {
  const cwd = outOfSyncProject(1);
  t.after(() => cleanup(cwd));

  const result = await run(cwd, [
    "validate", "--yes", "--base-url", "http://127.0.0.1:1/v1", "--model", "test-model"
  ]);

  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /Failed to translate "k1" to es/);
  assert.match(result.output, /after 3 attempts/);
  assert.equal(readJson(cwd, "locales/es.json").k1, "");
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
