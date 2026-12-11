// Opt-in end-to-end runs (--e2e=<role>). Unlike the HTTP probes — which
// measure a route's wire behavior in isolation — E2E drives the real `l3sf`
// binary against a throwaway target repo so a probe pass is backed by a
// landed transition.
//
// Only `triage` is wired: it is the one role whose full path (`l3sf intake`
// → Triage dispatch → T01/T02/T03) can be exercised from a cold, empty repo
// with no approved spec. Write-role E2E (refine/implement/review/verify)
// needs a ticket driven to the role's entry state first; until that is wired,
// those roles return a skipped result and the HTTP probes carry the verdict.
import { execa } from "execa";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { ProbeResult } from "./schemas.ts";
import type { RoleName } from "./schemas.ts";
import { DEFAULT_TICKET_BODY, l3sfHomeRoot } from "./roles.ts";

export interface E2eEnv {
  // The full L3SF model id (`provider/<id>`), passed through to `L3SF_MODEL`
  // verbatim — the l3sf subprocess resolves the provider itself.
  readonly l3sfModelId: string;
  readonly baseUrl: string;
  readonly apiKey: string;
}

const DEFAULT_E2E_TIMEOUT_MS = 600_000;

function e2eTimeoutMs(): number {
  const raw = Number(process.env["L3SF_EVAL_E2E_TIMEOUT_MS"] ?? "");
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_E2E_TIMEOUT_MS;
}

function tryParseJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function runE2e(role: RoleName, env: E2eEnv): Promise<ProbeResult> {
  const id = `E2E_${role}`;
  if (role !== "triage") {
    return {
      id,
      status: "skip",
      detail:
        "e2e is wired for triage (l3sf intake) only; write-role e2e needs a ticket " +
        "driven to the role's entry state (not wired yet)",
    };
  }

  const root = l3sfHomeRoot();
  const tsx = resolve(root, "node_modules", ".bin", "tsx");
  const bin = resolve(root, "bin", "l3sf.ts");
  const dir = await mkdtemp(join(tmpdir(), "l3sf-eval-e2e-"));
  const t0 = Date.now();

  const git = async (args: string[]): Promise<void> => {
    await execa("git", args, { cwd: dir, reject: false });
  };

  try {
    await git(["init", "-q"]);
    await git(["config", "user.email", "eval@l3sf.local"]);
    await git(["config", "user.name", "l3sf eval-model"]);
    await git(["commit", "-q", "--allow-empty", "-m", "init"]);

    const identity = join(dir, "request.md");
    await writeFile(identity, DEFAULT_TICKET_BODY, "utf8");

    const sub = await execa(
      tsx,
      [bin, "intake", `--repo=${dir}`, "--feature=eval-e2e", `--identity=${identity}`],
      {
        cwd: dir,
        reject: false,
        timeout: e2eTimeoutMs(),
        env: {
          ...process.env,
          L3SF_HOME: root,
          L3SF_MODEL: env.l3sfModelId,
          L3SF_OPENAI_BASE_URL: env.baseUrl,
          L3SF_OPENAI_API_KEY: env.apiKey,
        },
      },
    );

    const stdout = typeof sub.stdout === "string" ? sub.stdout : "";
    const stderr = typeof sub.stderr === "string" ? sub.stderr : "";
    const parsed = tryParseJson(stdout) ?? tryParseJson(stderr);

    if (sub.exitCode !== 0 || parsed?.["kind"] !== "intaked") {
      const detail = (stderr || stdout || "no output").replace(/\s+/g, " ").slice(0, 300);
      return { id, status: "fail", detail: `intake exited ${sub.exitCode ?? "?"}: ${detail}`, durationMs: Date.now() - t0 };
    }

    const transition = String(parsed["transition_id"] ?? "");
    const toState = String(parsed["to_state"] ?? "");
    const allowedTransitions = new Set(["T01", "T02", "T03"]);
    const allowedStates = new Set(["needs-info", "ready-to-spec", "wontfix"]);
    if (!allowedTransitions.has(transition) || !allowedStates.has(toState)) {
      return {
        id,
        status: "fail",
        detail: `unexpected transition ${transition || "?"} → ${toState || "?"}`,
        durationMs: Date.now() - t0,
      };
    }
    return {
      id,
      status: "pass",
      detail: `l3sf intake landed ${transition} → ${toState}`,
      durationMs: Date.now() - t0,
    };
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { id, status: "fail", detail: `e2e run failed: ${message}`, durationMs: Date.now() - t0 };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {
      // best-effort cleanup
    });
  }
}