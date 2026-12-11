import { ensureRuntimeSkillExecutorsWired } from "../../lib/engine/langgraph/skill-executors.ts";
import { loadSkill } from "../../lib/engine/seams/skill-registry.ts";
async function main() {
  ensureRuntimeSkillExecutorsWired();
  for (const name of ["triage","refine","research","l3sf-research"]) {
    try {
      const s = loadSkill(name);
      console.log(name, "-> loaded; execute constructor:", s.execute.constructor.name);
    } catch (e) {
      console.log(name, "-> load threw:", (e as Error).message);
    }
  }
  try {
    await loadSkill("l3sf-research").execute({}, {} as never);
    console.log("l3sf-research execute -> OK");
  } catch (e) {
    console.log("l3sf-research execute -> threw:", (e as Error).message);
  }
}
main();
