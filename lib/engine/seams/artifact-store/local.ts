// LocalArtifactStore (spec ID #16; ticket 01 seam, wired by the remediation).
// The default `ArtifactStore` implementation: a directory tree under a root
// (the dispatch primitive roots it at `<L3SF_HOME>/.artifacts/`) with one JSON
// file per artifact id. The `sha256` digest is computed at `put` time so the
// audit log can pin exact bytes; `put` is idempotent by default (a crashed
// resume never double-writes) unless the store is configured with
// `overwrite: true`.
//
// Pure Node + Zod only — no runtime dependency on LangGraph or Vercel AI SDK.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  ArtifactStoreConfigSchema,
  type ArtifactListFilter,
  type ArtifactRecord,
  type ArtifactStore,
} from "../artifact-store.ts";

/** Thrown by `get` when no artifact exists under the requested id. */
export class ArtifactNotFoundError extends Error {
  readonly artifactId: string;
  constructor(artifactId: string) {
    super(`no artifact stored under id '${artifactId}'`);
    this.name = "ArtifactNotFoundError";
    this.artifactId = artifactId;
  }
}

interface StoredArtifact extends Omit<ArtifactRecord, "bytes"> {
  bytes: number[];
}

export interface LocalArtifactStoreOptions {
  /** Directory the store owns; created on first `put`. */
  root: string;
  /** Last-write-wins semantics for an existing id. Default: idempotent put. */
  overwrite?: boolean;
}

export class LocalArtifactStore implements ArtifactStore {
  private readonly root: string;
  private readonly overwrite: boolean;

  constructor(options: LocalArtifactStoreOptions | string) {
    const parsed = ArtifactStoreConfigSchema.parse(
      typeof options === "string" ? { root: options } : options,
    );
    this.root = parsed.root;
    this.overwrite = parsed.overwrite;
  }

  private pathFor(id: string): string {
    return join(this.root, `${id}.json`);
  }

  async put(input: {
    type: ArtifactRecord["type"];
    bytes: Uint8Array;
    id?: string;
    created_at?: string;
    ticketId?: string;
  }): Promise<ArtifactRecord> {
    const id = input.id ?? randomUUID();
    const existing = await this.readStored(id).catch(() => null);
    if (existing !== null && !this.overwrite) {
      const record = this.toRecord(existing);
      // Idempotent put: return the previously stored record untouched. A
      // caller that wrote different bytes under the same id gets the original
      // back — the crash-resume contract wins over silent overwrite.
      return record;
    }
    const created_at = input.created_at ?? new Date().toISOString();
    const sha256 = createHash("sha256").update(input.bytes).digest("hex");
    await mkdir(this.root, { recursive: true });
    const stored: StoredArtifact = {
      id,
      type: input.type,
      bytes: Array.from(input.bytes),
      created_at,
      sha256,
      ...(input.ticketId !== undefined ? { ticketId: input.ticketId } : {}),
    };
    await writeFile(this.pathFor(id), JSON.stringify(stored), "utf8");
    return this.toRecord(stored);
  }

  async get(id: string): Promise<ArtifactRecord> {
    return this.toRecord(await this.readStored(id));
  }

  async list(filter?: ArtifactListFilter): Promise<readonly ArtifactRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.root);
    } catch {
      // Store root does not exist yet — nothing to list.
      return [];
    }
    const records: ArtifactRecord[] = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const stored = await this.readStored(name.slice(0, -".json".length)).catch(
        () => null,
      );
      if (stored === null) continue;
      if (filter?.type !== undefined && stored.type !== filter.type) continue;
      if (filter?.ticketId !== undefined && stored.ticketId !== filter.ticketId) {
        continue;
      }
      records.push(this.toRecord(stored));
    }
    return records.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  }

  private async readStored(id: string): Promise<StoredArtifact> {
    const raw = await readFile(this.pathFor(id), "utf8").catch(() => {
      throw new ArtifactNotFoundError(id);
    });
    return JSON.parse(raw) as StoredArtifact;
  }

  private toRecord(stored: StoredArtifact): ArtifactRecord {
    return {
      id: stored.id,
      type: stored.type,
      bytes: Uint8Array.from(stored.bytes),
      created_at: stored.created_at,
      sha256: stored.sha256,
      ...(stored.ticketId !== undefined ? { ticketId: stored.ticketId } : {}),
    };
  }
}