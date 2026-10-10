// Opt-in end-to-end runs (--e2e=<role>). Unlike the HTTP probes — which
// measure a route's wire behavior in isolation — E2E drives the real `dsf`
// binary against a throwaway target repo so a probe pass is backed by a
// landed transition.
//
// Only `triage` is wired: it is the one role whose full path (`dsf intake`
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
import { DEFAULT_TICKET_BODY, dsfHomeRoot } from "./roles.ts";

export interface E2eEnv {
  // The full DSF model id (`provider/<id>`), passed through to `DSF_MODEL`
  // verbatim — the dsf subprocess resolves the provider itself.
  readonly dsfModelId: string;
  readonly baseUrl: string;
  readonly apiKey: string;
}

const DEFAULT_E2E_TIMEOUT_MS = 600_000;

function e2eTimeoutMs(): number {
  const raw = Number(process.env["DSF_EVAL_E2E_TIMEOUT_MS"] ?? "");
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
        "e2e is wired for triage (dsf intake) only; write-role e2e needs a ticket " +
        "driven to the role's entry state (not wired yet)",
    };
  }

  const root = dsfHomeRoot();
  const tsx = resolve(root, "node_modules", ".bin", "tsx");
  const bin = resolve(root, "bin", "dsf.ts");
  const dir = await mkdtemp(join(tmpdir(), "dsf-eval-e2e-"));
  const t0 = Date.now();

  const git = async (args: string[]): Promise<void> => {
    await execa("git", args, { cwd: dir, reject: false });
  };

  try {
    await git(["init", "-q"]);
    await git(["config", "user.email", "eval@dsf.local"]);
    await git(["config", "user.name", "dsf eval-model"]);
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
          DSF_HOME: root,
          DSF_MODEL: env.dsfModelId,
          DSF_OPENAI_BASE_URL: env.baseUrl,
          DSF_OPENAI_API_KEY: env.apiKey,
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
      detail: `dsf intake landed ${transition} → ${toState}`,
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