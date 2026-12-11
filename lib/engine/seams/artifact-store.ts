// ArtifactStore seam (spec ID #16; ticket 01). `ArtifactStore` owns the
// durable artifact surface — typed by the `ArtifactType` union already
// defined in `lib/engine/envelope_impl/schemas.ts` (commit, specification,
// review-record, verification-record, merge-record, approval, diff,
// ...). Current scope declares the interface; the concrete store (a directory tree
// under `<L3SF_HOME>/.artifacts/` or the ticket's `.l3sf-debug/`) lands with
// the role adapters that write it.
//
// Pure types + Zod only — no runtime dependency on LangGraph or Vercel AI SDK.
import { z } from "zod";
import { ARTIFACT_TYPES } from "../envelope_impl/schemas.ts";

export const ArtifactTypeSchema = z.enum(ARTIFACT_TYPES);
export type ArtifactType = z.infer<typeof ArtifactTypeSchema>;

// The Zod schema for an artifact store's *config*. Idempotent put behavior is
// the default so a crashed resume never double-writes; `overwrite` opts into
// last-write-wins semantics for mutable artifacts.
export const ArtifactStoreConfigSchema = z
  .object({
    root: z.string().min(1),
    overwrite: z.boolean().default(false),
  })
  .strict();

export type ArtifactStoreConfig = z.infer<typeof ArtifactStoreConfigSchema>;

// The stored package: the artifact itself plus the metadata the audit log
// needs (`created_at`, `sha256` content digest for evidence pinning, and —
// when the caller scope identified one — the `ticketId` the list_artifacts
// tool filters on).
export interface ArtifactRecord {
  readonly id: string;
  readonly type: ArtifactType;
  readonly bytes: Uint8Array;
  readonly created_at: string;
  readonly sha256: string;
  /** Optional ticket association (spec ID #16 `list_artifacts` filter). */
  readonly ticketId?: string;
}

/** List filter for `ArtifactStore.list` (spec ID #16 tool surface). */
export interface ArtifactListFilter {
  readonly type?: ArtifactType;
  readonly ticketId?: string;
}

export interface ArtifactStore {
  /** Persists an artifact, returning its record (id generated when absent).
   *  Idempotent for an existing id unless the store was configured with
   *  `overwrite: true` (a crashed resume never double-writes). */
  put(input: {
    type: ArtifactType;
    bytes: Uint8Array;
    id?: string;
    created_at?: string;
    ticketId?: string;
  }): Promise<ArtifactRecord>;
  /** Reads one artifact by id. Throws a typed error when missing. */
  get(id: string): Promise<ArtifactRecord>;
  /** Lists stored artifacts, optionally filtered by type or ticket. */
  list(filter?: ArtifactListFilter): Promise<readonly ArtifactRecord[]>;
}