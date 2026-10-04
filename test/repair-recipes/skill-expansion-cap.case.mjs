import * as qa from "./fixture.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RECIPES } from "../../src/modules/repair/catalog.ts";

const engineVersion = JSON.parse(readFileSync(qa.enginePath("package.json"), "utf8")).version;
const raisesCap = RECIPES.some((recipe) => recipe.engineVersion === engineVersion
  && recipe.files.some((file) => file.path === "dist/core/skill-invocation.js"));
const { AgentSession } = await qa.load("dist/core/agent-session.js");
const { MAX_SKILL_EXPANSIONS_PER_PROMPT } = await qa.load("dist/core/skill-invocation.js");

const dir = qa.fixture("skill-expansion-cap");
const skills = Array.from({ length: 11 }, (_, index) => {
  const filePath = join(dir, `skill-${index}.md`);
  writeFileSync(filePath, `---\nname: skill-${index}\ndescription: fixture ${index}\n---\nbody-of-skill-${index}\n`);
  return { name: `skill-${index}`, filePath };
});

function expand(count) {
  const errors = [];
  const host = {
    resourceLoader: { getSkills: () => ({ skills }) },
    settingsManager: { getMaxSkillExpansionsPerPrompt: () => MAX_SKILL_EXPANSIONS_PER_PROMPT },
    _extensionRunner: { emitError: (error) => errors.push(error.error) },
    _emit() {},
  };
  const prompt = `${skills.slice(0, count).map((skill) => `$${skill.name}`).join(" ")} do the work`;
  return { text: AgentSession.prototype._expandSkillCommand.call(host, prompt), errors };
}

test("skill expansion: ten invoked skills all expand", { skip: !raisesCap && `no recipe raises the cap on ${engineVersion}` }, () => {
  const { text, errors } = expand(10);
  assert.deepEqual(errors, []);
  for (let index = 0; index < 10; index++) assert.ok(text.includes(`body-of-skill-${index}`), `skill-${index} expanded`);
});

test("skill expansion: the eleventh skill still hits the bounded cap", { skip: !raisesCap && `no recipe raises the cap on ${engineVersion}` }, () => {
  const { text, errors } = expand(11);
  assert.deepEqual(errors, ["Expanded at most 10 skills; remaining skill commands were left as literal text."]);
  assert.ok(text.includes("body-of-skill-9"));
  assert.ok(!text.includes("body-of-skill-10"));
});
