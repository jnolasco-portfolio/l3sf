// Replay-seam model (ticket 04). The legacy replay harness feeds canned
// envelopes to a mock worker binary via OPENCODE_BIN/REPLAY_SCRIPT/
// DSF_REPLAY_ENVELOPE (tests/engine/replay-driver.mjs). Once a role
// migrates to a LangGraph subgraph it never spawns that binary, so the
// same seams must feed the subgraph's model slot instead: this module
// turns the canned envelope source into a language-model stub whose
// output text IS the next canned envelope.
//
// The stub's type is derived from `lib/ai/provider.ts:getModel`'s return
// type by inference — this module never names a Vercel AI SDK package
// (spec US2: only `lib/engine/langgraph/` may; everything else in the
// engine references the model slot through the ai layer).
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { getModel } from "../ai/provider.ts";

type ResolvedRoleModel = ReturnType<typeof getModel>;

export function resolveReplayModel(): ResolvedRoleModel | null {
  const scriptPath = process.env["REPLAY_SCRIPT"];
  if (scriptPath !== undefined && scriptPath.trim().length > 0) {
    return makeScriptReplayModel(scriptPath);
  }
  const singleValue = process.env["DSF_REPLAY_ENVELOPE"];
  if (singleValue !== undefined && singleValue.trim().length > 0) {
    // First, try to parse the value directly as a JSON string (inline envelope).
    // This enables QA sweeps and tests to inject envelopes without writing
    // temporary files. If it's not valid JSON, fall through to file-path mode.
    const trimmed = singleValue.trim();
    try {
      JSON.parse(trimmed);
      // Valid JSON — treat as inline envelope.
      return makeCassetteModel(trimmed);
    } catch {
      // Not valid JSON — try as file path.
      if (existsSync(singleValue)) {
        const json = readFileSync(singleValue, "utf8").trim();
        return makeCassetteModel(json);
      }
      // File doesn't exist either — return null so dispatch falls through to
      // getModel() instead of throwing SPAWN_FAILED.
      return null;
    }
  }
  return null;
}

/**
 * Whether a replay cassette is in play, WITHOUT consuming it.
 *
 * `resolveReplayModel` builds the stub, and building the script-backed stub
 * advances the script's cursor. A caller that only wants to know whether a
 * cassette is configured must not call it — the next dispatch would find the
 * script one envelope short. This mirrors `resolveReplayModel`'s decision
 * exactly, without the side effect.
 */
export function isReplayActive(): boolean {
  const scriptPath = process.env["REPLAY_SCRIPT"];
  if (scriptPath !== undefined && scriptPath.trim().length > 0) return true;
  const singleValue = process.env["DSF_REPLAY_ENVELOPE"];
  if (singleValue !== undefined && singleValue.trim().length > 0) {
    const trimmed = singleValue.trim();
    try {
      JSON.parse(trimmed);
      return true;
    } catch {
      return existsSync(singleValue);
    }
  }
  return false;
}

// For deterministic roles (merge — ticket 09) the replay cassette must be
// consumed directly as the envelope, not fed through a model slot. Returns
// the raw JSON string when DSF_REPLAY_ENVELOPE is set, or null otherwise.
export function resolveReplayEnvelope(): string | null {
  const singleValue = process.env["DSF_REPLAY_ENVELOPE"];
  if (singleValue !== undefined && singleValue.trim().length > 0) {
    // First, try to parse the value directly as a JSON string (inline envelope).
    const trimmed = singleValue.trim();
    try {
      JSON.parse(trimmed);
      // Valid JSON — treat as inline envelope.
      return trimmed;
    } catch {
      // Not valid JSON — try as file path.
      if (existsSync(singleValue)) {
        return readFileSync(singleValue, "utf8").trim();
      }
      // File doesn't exist either — return null.
      return null;
    }
  }
  // Script-based replay: advance the cursor and return the next dispatchable
  // envelope as raw JSON (mirrors `makeScriptReplayModel` but without wrapping
  // it in `<agent_result>` for the model slot).
  const scriptPath = process.env["REPLAY_SCRIPT"];
  if (scriptPath !== undefined && scriptPath.trim().length > 0) {
    return consumeScriptEnvelope(scriptPath);
  }
  return null;
}

function consumeScriptEnvelope(scriptPath: string): string | null {
  const script = JSON.parse(readFileSync(scriptPath, "utf8"));
  if (!Array.isArray(script)) return null;
  const statePath = `${scriptPath}.state`;
  let cursor = 0;
  if (existsSync(statePath)) {
    const parsed = Number.parseInt(readFileSync(statePath, "utf8"), 10);
    if (Number.isFinite(parsed) && parsed >= 0) cursor = parsed;
  }
  let next = -1;
  for (let i = cursor; i < script.length; i += 1) {
    if (isDispatchable(script[i])) {
      next = i;
      break;
    }
  }
  if (next < 0) return null;
  writeFileSync(statePath, String(next + 1));
  return JSON.stringify(script[next]);
}

function makeScriptReplayModel(scriptPath: string): ResolvedRoleModel {
  const script = JSON.parse(readFileSync(scriptPath, "utf8"));
  if (!Array.isArray(script)) {
    throw new Error(
      `REPLAY_SCRIPT '${scriptPath}' must be a JSON array of envelopes`,
    );
  }
  const statePath = `${scriptPath}.state`;
  let cursor = 0;
  if (existsSync(statePath)) {
    const parsed = Number.parseInt(readFileSync(statePath, "utf8"), 10);
    if (Number.isFinite(parsed) && parsed >= 0) cursor = parsed;
  }
  let next = -1;
  for (let i = cursor; i < script.length; i += 1) {
    if (isDispatchable(script[i])) {
      next = i;
      break;
    }
  }
  if (next < 0) {
    throw new Error(
      `REPLAY_SCRIPT '${scriptPath}' is exhausted (cursor ${cursor} of ${script.length}) — no further dispatchable envelopes`,
    );
  }
  // Crash-safety, mirrors the driver.
  writeFileSync(statePath, String(next + 1));
  return makeCassetteModel(JSON.stringify(script[next]));
}

function makeCassetteModel(json: string): ResolvedRoleModel {
  // Parse phase: Output.object() expects raw JSON — no <agent_result> wrapper.
  const text = json;
  const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } };
  const finishReason = { unified: "stop" as const };
  return {
    specificationVersion: "v4",
    provider: "replay",
    modelId: "replay/cassette",
    supportedUrls: {},
    generateId: () => "replay-1",
    async doGenerate() {
      return {
        content: [{ type: "text", text }],
        finishReason,
        usage,
        warnings: [],
      };
    },
    async doStream() {
      const stream = new ReadableStream<{
        type: string;
        id?: string;
        delta?: string;
        finishReason?: { unified: "stop" };
        usage?: typeof usage;
      }>({
        start(controller) {
          controller.enqueue({ type: "text-start", id: "t1" });
          controller.enqueue({ type: "text-delta", id: "t1", delta: text });
          controller.enqueue({ type: "text-end", id: "t1" });
          controller.enqueue({ type: "finish", finishReason, usage });
          controller.close();
        },
      });
      return {
        stream,
        response: {
          id: "replay-response",
          timestamp: new Date(),
          modelId: "replay/cassette",
        },
      };
    },
  } as unknown as ResolvedRoleModel;
}

function isDispatchable(entry: unknown): boolean {
  if (typeof entry !== "object" || entry === null) return false;
  return (entry as Record<string, unknown>).kind !== "human_gate";
}