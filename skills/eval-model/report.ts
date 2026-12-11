// Verdict logic and report rendering for the eval-model tool.
//
// Deterministic templates only — no LLM role writes the recommendations. The
// verdict rules are the plan's:
//
//   pass (role)         R_chat, R_grammar, R_auto, R_args_schema, R_loop,
//                       R_terminal, R_quote (when applicable) all pass, and
//                       R_latency is within budget.
//   conditional (role)  the role can still land via the runtime's
//                       corrective-retry safety net (inline-body prompt for
//                       body_quote; a corrective retry on parse
//                       failure), but first-pass reliability is not there.
//   fail (role)         the route cannot serve the role: chat fails, no
//                       structured tool calling at all, arguments fail the
//                       tool schemas, or the loop stalls / never terminates.
//   global              fail if any in-scope role fails; conditional if any
//                       is conditional; pass otherwise. A 5xx-heavy server
//                       forces fail (the measurements are not trustworthy).
import type {
  EvalOutput,
  GlobalVerdict,
  Prerequisites,
  ProbeResult,
  RoleProbeRun,
  RoleProbeSummary,
  RoleVerdict,
} from "./schemas.ts";

function statusOf(run: RoleProbeRun, id: string): ProbeResult["status"] | undefined {
  return run.results.find((r) => r.id === id)?.status;
}

function detailOf(run: RoleProbeRun, id: string): string | undefined {
  return run.results.find((r) => r.id === id)?.detail;
}

export function evaluateRole(run: RoleProbeRun): RoleProbeSummary {
  const notes: string[] = [];

  const failReasons: string[] = [];
  if (statusOf(run, "R_chat") === "fail") {
    failReasons.push(`chat round-trip failed: endpoint, auth, or model id broken (${detailOf(run, "R_chat") ?? "no detail"})`);
  }
  if (statusOf(run, "R_args_schema") === "fail") {
    failReasons.push(`tool-call arguments failed the canonical Zod input schemas (${detailOf(run, "R_args_schema") ?? "no detail"})`);
  }
  if (statusOf(run, "R_loop") === "fail") {
    failReasons.push(`driven loop did not terminate cleanly: ${detailOf(run, "R_loop") ?? "no detail"}`);
  }
  if (statusOf(run, "R_grammar") === "fail" && statusOf(run, "R_auto") === "fail") {
    failReasons.push("no structured tool calling: both forced and auto tool_choice failed");
  }

  let verdict: RoleVerdict;
  if (failReasons.length > 0) {
    verdict = "fail";
    notes.push(...failReasons);
  } else {
    const condReasons: string[] = [];
    if (statusOf(run, "R_grammar") === "fail") {
      condReasons.push(`forced tool_choice failed while auto worked — grammar is fragile (${detailOf(run, "R_grammar") ?? "no detail"})`);
    }
    if (statusOf(run, "R_terminal") === "fail") {
      condReasons.push(`the parse phase did not produce a valid envelope; the corrective retry is the safety net (${detailOf(run, "R_terminal") ?? "no detail"})`);
    }
    if (statusOf(run, "R_quote") === "fail") {
      condReasons.push(`body_quote not verbatim; the body_quote corrective retry is the safety net (${detailOf(run, "R_quote") ?? "no detail"})`);
    }
    if (statusOf(run, "R_latency") === "warn") {
      condReasons.push(`latency / read_file rate outside budget (${detailOf(run, "R_latency") ?? "no detail"})`);
    }
    verdict = condReasons.length > 0 ? "conditional" : "pass";
    notes.push(...condReasons);
  }

  return {
    role: run.role,
    verdict,
    probes: [...run.results],
    phase1LatencyMs: run.phase1LatencyMs,
    notes,
  };
}

export function evaluateGlobal(
  perRole: readonly RoleProbeSummary[],
  prerequisites: Prerequisites,
): { globalVerdict: GlobalVerdict; summary: string; recommendations: string[] } {
  const active = perRole.filter((r) => r.verdict !== "skipped");
  const passed = active.filter((r) => r.verdict === "pass");
  const conditional = active.filter((r) => r.verdict === "conditional");
  const failed = active.filter((r) => r.verdict === "fail");

  let globalVerdict: GlobalVerdict =
    failed.length > 0 ? "fail" : conditional.length > 0 ? "conditional" : "pass";

  const recommendations: string[] = [];
  if (prerequisites.server5xxRate > 0.2) {
    globalVerdict = "fail";
    recommendations.push(
      `Server instability: ${(prerequisites.server5xxRate * 100).toFixed(0)}% of ` +
        `${prerequisites.totalRequests} requests returned 5xx. Fix or restart the inference ` +
        `server and re-run — a flaky server produces false negatives.`,
    );
  } else if (prerequisites.server5xxRate > 0) {
    recommendations.push(
      `Server returned 5xx on ${(prerequisites.server5xxRate * 100).toFixed(0)}% of requests; ` +
        `some probe failures may be server-side rather than model-side.`,
    );
  }

  if (globalVerdict === "pass") {
    recommendations.push(
      `Adopt as the default: set L3SF_MODEL for the evaluated role(s) ` +
        `(${passed.map((r) => r.role).join(", ")}).`,
    );
  } else if (globalVerdict === "conditional") {
    recommendations.push(
      `Usable with the corrective-retry safety net for: ${conditional.map((r) => r.role).join(", ")}. ` +
        `Do not expect first-pass reliability on those roles.`,
    );
    if (passed.length > 0) {
      recommendations.push(`First-pass reliable for: ${passed.map((r) => r.role).join(", ")}.`);
    }
    recommendations.push(
      `Re-run with --verbose after addressing the per-role notes before adopting this route as the default.`,
    );
  } else {
    recommendations.push(`Do not adopt as L3SF_MODEL. Failing roles: ${failed.map((r) => r.role).join(", ")}.`);
    if (conditional.length > 0) {
      recommendations.push(`Conditional roles: ${conditional.map((r) => r.role).join(", ")}.`);
    }
  }

  if (prerequisites.sizeFit === "over") {
    recommendations.push(`Model exceeds reported VRAM; expect CPU-bound latency.`);
  }
  if (!prerequisites.promptCache) {
    recommendations.push(`Prompt caching not observed — latency may not improve across repeated calls.`);
  }
  if (prerequisites.concurrent === "fail") {
    recommendations.push(`Parallel requests failed; avoid concurrent dispatches or re-check with --concurrent.`);
  }

  const summary =
    `${passed.length} pass, ${conditional.length} conditional, ${failed.length} fail ` +
    `(of ${active.length} role(s) evaluated)`;
  return { globalVerdict, summary, recommendations };
}

const VERDICT_LABEL: Record<GlobalVerdict, string> = {
  pass: "PASS",
  conditional: "CONDITIONAL",
  fail: "FAIL",
};

export function renderReport(output: EvalOutput, format: "text" | "json" | "markdown"): string {
  if (format === "json") {
    return JSON.stringify(output, null, 2);
  }
  if (format === "markdown") {
    return renderMarkdown(output);
  }
  return renderText(output);
}

function probeLine(probe: ProbeResult): string {
  return `${probe.id}=${probe.status}${probe.detail !== undefined ? ` (${probe.detail})` : ""}`;
}

function renderText(output: EvalOutput): string {
  const lines: string[] = [];
  lines.push("L3SF model evaluation");
  lines.push(`  model:    ${output.model}`);
  lines.push(`  baseUrl:  ${output.baseUrl}`);
  lines.push(`  verdict:  ${VERDICT_LABEL[output.globalVerdict]}`);
  lines.push(`  summary:  ${output.summary}`);
  lines.push("");
  lines.push("Roles");
  for (const role of output.perRole) {
    lines.push(`  ${role.role.padEnd(10)} ${role.verdict}`);
    for (const probe of role.probes) {
      if (probe.status !== "pass") lines.push(`      ${probeLine(probe)}`);
    }
    if (role.phase1LatencyMs !== null) {
      lines.push(
        `      latency mean=${role.phase1LatencyMs.meanMs.toFixed(0)}ms ` +
          `min=${role.phase1LatencyMs.minMs.toFixed(0)}ms max=${role.phase1LatencyMs.maxMs.toFixed(0)}ms ` +
          `(n=${role.phase1LatencyMs.samples})`,
      );
    }
    for (const note of role.notes) lines.push(`      note: ${note}`);
  }
  lines.push("");
  lines.push("Prerequisites");
  lines.push(`  prompt_cache: ${output.prerequisites.promptCache}`);
  lines.push(`  size_fit:     ${output.prerequisites.sizeFit}`);
  lines.push(`  concurrent:   ${output.prerequisites.concurrent}`);
  lines.push(
    `  server_5xx:   ${(output.prerequisites.server5xxRate * 100).toFixed(0)}% ` +
      `(${output.prerequisites.totalRequests} requests)`,
  );
  lines.push("");
  lines.push("Recommendations");
  for (const rec of output.recommendations) lines.push(`  - ${rec}`);
  return lines.join("\n");
}

function renderMarkdown(output: EvalOutput): string {
  const lines: string[] = [];
  lines.push(`# L3SF model evaluation — ${VERDICT_LABEL[output.globalVerdict]}`);
  lines.push("");
  lines.push(`- **model:** \`${output.model}\``);
  lines.push(`- **baseUrl:** \`${output.baseUrl}\``);
  lines.push(`- **summary:** ${output.summary}`);
  lines.push("");
  lines.push("## Roles");
  lines.push("");
  lines.push("| Role | Verdict | Failing probes |");
  lines.push("| --- | --- | --- |");
  for (const role of output.perRole) {
    const failing = role.probes
      .filter((p) => p.status !== "pass")
      .map((p) => `\`${probeLine(p)}\``)
      .join("<br>");
    lines.push(`| ${role.role} | ${role.verdict} | ${failing.length > 0 ? failing : "—"} |`);
  }
  lines.push("");
  lines.push("## Prerequisites");
  lines.push("");
  lines.push(
    `- prompt_cache: \`${output.prerequisites.promptCache}\`  ·  ` +
      `size_fit: \`${output.prerequisites.sizeFit}\`  ·  ` +
      `concurrent: \`${output.prerequisites.concurrent}\`  ·  ` +
      `server_5xx: \`${(output.prerequisites.server5xxRate * 100).toFixed(0)}%\``,
  );
  lines.push("");
  lines.push("## Recommendations");
  lines.push("");
  for (const rec of output.recommendations) lines.push(`- ${rec}`);
  return lines.join("\n");
}