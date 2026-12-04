import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, run, tempProject } from "./helpers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skill = fs.readFileSync(path.join(root, "SKILL.md"), "utf8");

function headings(text) {
  return [...text.matchAll(/^#{1,6} (.+)$/gm)].map(([, title]) =>
    title.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-")
  );
}

test("skill metadata keeps discovery concise and file tools available without Node", () => {
  const match = skill.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  assert.ok(match, "frontmatter must be delimited");
  const [, metadata, body] = match;
  assert.match(metadata, /^name: i18n-ai-cli$/m);
  const description = metadata.match(/^description: (.+)$/m)?.[1];
  assert.ok(description && description.length <= 1024);
  assert.ok(!["|", ">"].includes(description), "description must be single-line");
  assert.match(metadata, /^when_to_use: .+$/m);
  const tools = metadata.match(/^tools:([\s\S]*?)(?=^\w+:|$(?![\s\S]))/m)?.[1];
  assert.ok(tools);
  for (const name of ["Bash", "Read", "Edit", "Write", "Glob", "Grep"]) {
    assert.match(tools, new RegExp(`\\b${name}\\b`));
  }
  assert.ok(body.split("\n").length < 500);
  assert.doesNotMatch(skill, /TODO:/);
});

test("documentation links resolve to real files and section headings", () => {
  for (const file of ["SKILL.md", "references/commands.md", "README.md"]) {
    const absolute = path.join(root, file);
    if (file === "README.md" && !fs.existsSync(absolute)) continue;
    const text = fs.readFileSync(absolute, "utf8")
      .replace(/^```[^\n]*\n[\s\S]*?^```[^\n]*$/gm, "")
      .replace(/`[^`\n]*`/g, "");
    for (const [, target] of text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
      if (/^[a-z]+:/i.test(target)) continue;
      const [relative, anchor] = target.split("#");
      const destination = relative ? path.resolve(path.dirname(absolute), relative) : absolute;
      assert.ok(fs.existsSync(destination), `${file}: missing ${target}`);
      if (anchor) {
        assert.ok(headings(fs.readFileSync(destination, "utf8")).includes(anchor), `${file}: missing anchor ${target}`);
      }
    }
  }
});

test("help and documentation identify the same upstream reference, not a parity guarantee", async (t) => {
  const cwd = tempProject();
  t.after(() => cleanup(cwd));
  const result = await run(cwd, ["help"]);
  assert.equal(result.code, 0, result.output);
  const match = result.stdout.match(/Upstream reference: i18n-ai-cli ([\d.]+) \(source ([a-f0-9]{40})\)/);
  assert.ok(match, result.stdout);
  const [, version, revision] = match;
  const readmePath = path.join(root, "README.md");
  if (fs.existsSync(readmePath)) {
    const readme = fs.readFileSync(readmePath, "utf8");
    assert.ok(readme.includes(version) && readme.includes(revision));
  }
  assert.ok(skill.includes(version) && skill.includes(revision.slice(0, 7)));
  assert.match(result.stdout, /intentional differences/);
});
