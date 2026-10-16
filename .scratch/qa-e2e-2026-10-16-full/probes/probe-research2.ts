import { ensureRuntimeSkillExecutorsWired } from "../../lib/engine/langgraph/skill-executors.ts";
import { loadSkill } from "../../lib/engine/seams/skill-registry.ts";
async function main() {
  ensureRuntimeSkillExecutorsWired();
  try {
    await loadSkill("dsf-research").execute({ ticket_id: "x", feature: "f", sections: [] }, {} as never);
    console.log("dsf-research execute -> resolved without stub error");
  } catch (e) {
    const m = (e as Error).message;
    console.log("dsf-research execute -> threw:", m.slice(0, 160));
    console.log("is stub error:", /is not wired yet/.test(m));
  }
}
main();
