import { ensureRuntimeSkillExecutorsWired } from "../../lib/engine/langgraph/skill-executors.ts";
import { loadSkill } from "../../lib/engine/seams/skill-registry.ts";
async function main() {
  ensureRuntimeSkillExecutorsWired();
  for (const name of ["triage","refine","research","dsf-research"]) {
    try {
      const s = loadSkill(name);
      console.log(name, "-> loaded; execute constructor:", s.execute.constructor.name);
    } catch (e) {
      console.log(name, "-> load threw:", (e as Error).message);
    }
  }
  try {
    await loadSkill("dsf-research").execute({}, {} as never);
    console.log("dsf-research execute -> OK");
  } catch (e) {
    console.log("dsf-research execute -> threw:", (e as Error).message);
  }
}
main();
