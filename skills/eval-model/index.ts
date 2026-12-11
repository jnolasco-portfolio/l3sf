#!/usr/bin/env tsx
// eval-model — CLI entry (bundled with L3SF for operator convenience; see
// SKILL.md's Provenance block — this is not a L3SF-runtime skill and is not
// reachable from the orchestrator).
//
// Usage: npm run eval-model -- --model=<id> --base-url=<url> [flags]
//
// Exit codes: 0 pass · 1 conditional · 2 fail · 3 usage error.
import { readFileSync } from "node:fs";

import {
  EvalInputSchema,
  ROLE_NAMES,
  type EvalInput,
  type EvalOutput,
  type Prerequisites,
  type RoleName,
  type RoleProbeSummary,
} from "./schemas.ts";
import {
  DEFAULT_TICKET_BODY,
  ROLE_META,
  buildProbePrompt,
  probeTicketPath,
  readRolePrompt,
  toWireModel,
} from "./roles.ts";
import {
  DEFAULT_PROBE_CONFIG,
  defaultHttpFetch,
  probeConcurrent,
  probePromptCache,
  probeSizeFit,
  runRoleProbes,
  type ProbeConfig,
  type ProbeEnv,
  type RoleProbeContext,
} from "./probe.ts";
import { evaluateGlobal, evaluateRole, renderReport } from "./report.ts";
import { runE2e } from "./e2e.ts";

const USAGE = `l3sf eval-model — evaluate a model route against the L3SF role probe matrix

Usage:
  npm run eval-model -- --model=<id> --base-url=<url> [flags]

Flags:
  --model=<id>               L3SF model id, e.g. openai/Ornith-1.5-35B. The
                             provider prefix is stripped for the wire; only
                             'openai' (OpenAI-compatible) routes are probed
                             (default: $L3SF_MODEL)
  --base-url=<url>           OpenAI-compatible base URL, e.g. http://localhost:13305/v1
                             (default: $L3SF_OPENAI_BASE_URL)
  --api-key=<key>            API key (default: $L3SF_OPENAI_API_KEY, then "sk-no-key")
  --roles=a,b,c              roles to evaluate (default: triage,implement)
  --all                      evaluate all five LLM-bound roles
                             (triage, refine, implement, review, verify)
  --e2e=<role>               additionally drive the real l3sf verb for <role>
                             (triage only, runs l3sf intake against a temp repo)
  --ticket=<path>            ticket body file for the read_file stub + quote check
  --max-phase1-latency-ms=N  tool-phase mean latency budget (default: 30000)
  --min-read-file-rate=F     minimum read_file-call rate 0..1 (default: 0.8)
  --max-d-stall-repeats=N    identical consecutive tool calls that count as a
                             stall (default: 2)
  --format=text|json|markdown  report format (default: text; json under --ci)
  --ci                       imply --format=json
  --concurrent               probe N=3 parallel requests (rate-limit / 5xx check)
  --verbose                  progress to stderr
  --help                     print this message

Env:
  L3SF_EVAL_VRAM_GB           VRAM in GiB for the informational size-fit check
  L3SF_EVAL_REQUEST_TIMEOUT_MS  per-request timeout (default: 900000; production
                             sends no max_tokens, so a reasoning model can be slow)
  L3SF_EVAL_E2E_TIMEOUT_MS    e2e verb timeout (default: 600000)

Exit codes: 0 pass · 1 conditional · 2 fail · 3 usage error
`;

function parseArgv(argv: readonly string[]): {
  flags: Map<string, string>;
  bools: Set<string>;
  error?: string;
  help: boolean;
} {
  const flags = new Map<string, string>();
  const bools = new Set<string>();
  for (const token of argv) {
    if (token === "--help" || token === "-h") return { flags, bools, help: true };
    if (!token.startsWith("--")) {
      return { flags, bools, help: false, error: `unexpected positional argument '${token}'` };
    }
    const eq = token.indexOf("=");
    if (eq === -1) {
      bools.add(token.slice(2));
    } else {
      flags.set(token.slice(2, eq), token.slice(eq + 1));
    }
  }
  return { flags, bools, help: false };
}

function numberFlag(flags: Map<string, string>, name: string): number | undefined {
  const raw = flags.get(name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function buildInput(
  flags: Map<string, string>,
  bools: Set<string>,
): { input?: EvalInput; error?: string } {
  const model = flags.get("model") ?? process.env["L3SF_MODEL"] ?? "";
  const baseUrl = flags.get("base-url") ?? process.env["L3SF_OPENAI_BASE_URL"] ?? "";
  const apiKey = flags.get("api-key") ?? process.env["L3SF_OPENAI_API_KEY"] ?? "sk-no-key";

  let roles: RoleName[] | undefined;
  if (bools.has("all")) {
    roles = [...ROLE_NAMES];
  }
  const rolesFlag = flags.get("roles");
  if (rolesFlag !== undefined) {
    roles = rolesFlag
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0) as RoleName[];
  }

  const e2eRaw = flags.get("e2e");
  const e2e = e2eRaw === undefined ? undefined : (e2eRaw as RoleName);

  const ci = bools.has("ci");
  const formatFlag = flags.get("format");
  const format =
    formatFlag === undefined ? (ci ? "json" : "text") : (formatFlag as EvalInput["format"]);

  const candidate = {
    model,
    baseUrl,
    apiKey,
    ...(roles !== undefined ? { roles } : {}),
    ...(e2e !== undefined ? { e2e } : {}),
    ...(flags.get("ticket") !== undefined ? { ticketPath: flags.get("ticket") } : {}),
    ...(numberFlag(flags, "max-phase1-latency-ms") !== undefined
      ? { maxPhase1LatencyMs: numberFlag(flags, "max-phase1-latency-ms") }
      : {}),
    ...(numberFlag(flags, "min-read-file-rate") !== undefined
      ? { minReadFileRate: numberFlag(flags, "min-read-file-rate") }
      : {}),
    ...(numberFlag(flags, "max-d-stall-repeats") !== undefined
      ? { maxDStallRepeats: numberFlag(flags, "max-d-stall-repeats") }
      : {}),
    format,
    ci,
    concurrent: bools.has("concurrent"),
    verbose: bools.has("verbose"),
  };

  const parsed = EvalInputSchema.safeParse(candidate);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return { error: message };
  }
  return { input: parsed.data };
}

async function main(): Promise<number> {
  const parsed = parseArgv(process.argv.slice(2));
  if (parsed.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (parsed.error !== undefined) {
    process.stderr.write(`eval-model: ${parsed.error}\n\n${USAGE}`);
    return 3;
  }
  const built = buildInput(parsed.flags, parsed.bools);
  if (built.input === undefined) {
    process.stderr.write(`eval-model: ${built.error ?? "invalid input"}\n\n${USAGE}`);
    return 3;
  }
  const input = built.input;

  // The eval tool speaks the OpenAI-compatible chat/completions wire directly
  // (tools + tool_choice + response_format), so it can only probe `openai`
  // routes. Strip the provider prefix exactly as lib/ai/provider.ts does; the
  // prefix selects the adapter, the remainder is the wire model id.
  const wire = toWireModel(input.model);
  if (wire.provider !== "openai") {
    process.stderr.write(
      `eval-model: unsupported provider '${wire.provider}' in model id '${input.model}'. ` +
        `eval-model probes the OpenAI-compatible chat/completions wire; use an 'openai/<id>' id ` +
        `(or a bare id) pointing at an OpenAI-compatible endpoint (llama.cpp, Lemonade, vLLM).\n`,
    );
    return 3;
  }

  let ticketBody: string;
  if (input.ticketPath !== undefined) {
    try {
      ticketBody = readFileSync(input.ticketPath, "utf8");
    } catch (err) {
      process.stderr.write(
        `eval-model: cannot read --ticket '${input.ticketPath}': ${err instanceof Error ? err.message : String(err)}\n`,
      );
      return 3;
    }
  } else {
    ticketBody = DEFAULT_TICKET_BODY;
  }
  const ticketPath = probeTicketPath(input.ticketPath);

  // e2e role must be among the evaluated roles so its result is reported.
  const roles: RoleName[] = [...input.roles];
  if (input.e2e !== undefined && !roles.includes(input.e2e)) roles.push(input.e2e);

  const timeoutRaw = Number(process.env["L3SF_EVAL_REQUEST_TIMEOUT_MS"] ?? "");
  const env: ProbeEnv = {
    baseUrl: input.baseUrl.replace(/\/+$/, ""),
    apiKey: input.apiKey,
    model: wire.model,
    httpFetch: defaultHttpFetch,
    requestTimeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw > 0 ? timeoutRaw : 900_000,
  };
  const config: ProbeConfig = {
    ...DEFAULT_PROBE_CONFIG,
    maxPhase1LatencyMs: input.maxPhase1LatencyMs,
    minReadFileRate: input.minReadFileRate,
    maxDStallRepeats: input.maxDStallRepeats,
    concurrent: input.concurrent,
  };
  const stats = { requests: 0, fiveXX: 0 };

  const contexts = roles.map((role) => {
    const meta = ROLE_META[role];
    const ctx: RoleProbeContext = {
      meta,
      systemPrompt: readRolePrompt(role),
      prompt: buildProbePrompt(role, ticketPath),
      ticketPath,
      ticketBody,
    };
    return ctx;
  });

  const perRole: RoleProbeSummary[] = [];
  for (const ctx of contexts) {
    if (input.verbose) process.stderr.write(`eval-model: probing ${ctx.meta.role}...\n`);
    const run = await runRoleProbes(ctx, env, stats, config);
    const summary = evaluateRole(run);
    if (input.e2e === ctx.meta.role) {
      if (input.verbose) process.stderr.write(`eval-model: e2e ${ctx.meta.role}...\n`);
      const e2eResult = await runE2e(ctx.meta.role, {
        l3sfModelId: input.model,
        baseUrl: input.baseUrl,
        apiKey: input.apiKey,
      });
      perRole.push({
        ...summary,
        probes: [...summary.probes, e2eResult],
        notes:
          e2eResult.status === "fail"
            ? [...summary.notes, `e2e: ${e2eResult.detail ?? "failed"}`]
            : summary.notes,
      });
      continue;
    }
    perRole.push(summary);
  }

  const primary = contexts[0]!;
  if (input.verbose) process.stderr.write(`eval-model: prerequisites...\n`);
  const cacheResult = await probePromptCache(env, stats, primary);
  const size = await probeSizeFit(env);
  const concurrent = input.concurrent
    ? await probeConcurrent(env, stats, 3)
    : { status: "skip" as const };

  const sizeFit: Prerequisites["sizeFit"] =
    size.modelSizeBytes !== null && size.vramBytes !== null
      ? size.modelSizeBytes > size.vramBytes
        ? "over"
        : "fit"
      : "unknown";

  const prerequisites: Prerequisites = {
    promptCache: cacheResult.status === "pass",
    sizeFit,
    modelSizeBytes: size.modelSizeBytes,
    vramBytes: size.vramBytes,
    concurrent: concurrent.status === "pass" ? "pass" : concurrent.status === "fail" ? "fail" : "skipped",
    server5xxRate: stats.requests > 0 ? stats.fiveXX / stats.requests : 0,
    totalRequests: stats.requests,
  };

  const global = evaluateGlobal(perRole, prerequisites);
  const output: EvalOutput = {
    model: input.model,
    baseUrl: input.baseUrl,
    globalVerdict: global.globalVerdict,
    perRole,
    prerequisites,
    summary: global.summary,
    recommendations: global.recommendations,
  };

  process.stdout.write(`${renderReport(output, input.format)}\n`);
  return global.globalVerdict === "pass" ? 0 : global.globalVerdict === "conditional" ? 1 : 2;
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    process.stderr.write(`eval-model crashed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
    process.exit(2);
  });