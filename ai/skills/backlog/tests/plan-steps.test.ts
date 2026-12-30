// plan-step finds a step by its number, so persist refuses a plan with steps it could not find.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stagePlan } from "../../../lib/worktree.mjs";
import { runCli } from "../src/cli.ts";
import { initRepo, reservePlan } from "./test-repo.ts";

const steps = (...lines: string[]) => `# p\n\n- [ ] not a step\n\n## Implementation Steps\n\n${lines.join("\n")}\n\n## Notes\n\n- [ ] not a step either\n`;

for (const standalone of [false, true]) {
  test(`persisting a ${standalone ? "standalone" : "linked"} plan needs a number on every step`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), "plan-steps-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    await initRepo(root);
    await runCli(root, ["task", "create", "TKA"]);
    const read = (path: string) => readFile(join(root, path), "utf8").catch(() => "");
    const good = steps("- [ ] 1. First", "- [ ] 2. Second");
    const { plan, content } = await reservePlan(root, "p", { body: good, pmLoop: !standalone });
    const persist = () => runCli(root, standalone ? ["persist", "--standalone", "--id", "p", "--plan", plan] : ["persist", "TKA", "p", plan]);

    const backlog = await read(".agents/tasks/TKA/backlog.md");
    for (const bad of ["- [ ] Second", "- [ ] 2b. Second", "  - [ ] 2. Second", "* [ ] 2. Second", "- [X] 2. Second"]) {
      await stagePlan({ root, id: "p", content: content.replace("- [ ] 2. Second", bad) });
      await assert.rejects(persist(), (error: Error) => error.message.includes("- [ ] N. ") && error.message.includes(bad.trim()), bad);
      assert.equal(await read(plan), "", "the plan is not saved");
      assert.equal(await read(".agents/tasks/TKA/backlog.md"), backlog);
    }
    await stagePlan({ root, id: "p", content });
    assert.equal((await persist()).code, 0);
    assert.equal((await runCli(root, ["plan-step", "check", plan, "2"])).code, 0);
    assert.match(await read(plan), /- \[ \] 1\. First\n- \[x\] 2\. Second/);
  });
}
