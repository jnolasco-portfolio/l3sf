// Triage Sub-agent duplicate-detection heuristic (spec ID #22, #32).
// Token-overlap / Jaccard similarity is enough to flag candidate duplicates
// against the small ticket corpus a project accumulates in `.scratch/`.
// This is the heuristic the Sub-agent prompt asks the LLM to either apply
// itself or override with its own judgement; we keep it deterministic so
// it can be tested and so the Orchestrator's "must record related ticket
// and rationale" guard (orchestrator-decide.ts T03) has a stable definition
// of "candidate".
import type { TriageDuplicateAnalysis } from "./triage-analysis.ts";

export interface ExistingTicket {
  id: string;
  body: string;
}

export interface DetectDuplicatesOptions {
  similarityThreshold?: number;
  topK?: number;
}

export const DEFAULT_SIMILARITY_THRESHOLD = 0.5;
const DEFAULT_TOP_K = 3;

const TOKEN_PATTERN = /[a-z0-9]+/g;
const MIN_TOKEN_LENGTH = 2;

// Common English stop words that don't carry signal in a ticket body and
// would otherwise inflate token overlap without indicating duplication.
const STOP_WORDS: ReadonlySet<string> = new Set([
  "the", "and", "for", "with", "from", "into", "that", "this", "these", "those",
  "when", "then", "than", "what", "which", "while", "where", "there", "their",
  "they", "them", "been", "have", "has", "had", "does", "did", "done", "will",
  "would", "should", "could", "shall", "might", "must", "may", "can", "are",
  "was", "were", "not", "but", "any", "all", "each", "every", "some", "such",
  "also", "very", "more", "less", "most", "least", "only", "just", "over",
  "under", "above", "below", "between", "through", "during", "before", "after",
  "you", "your", "yours", "ours", "their", "theirs", "his", "her", "hers",
  "its", "out", "off", "too", "yet", "nor", "own", "same", "few", "many",
  "much", "ourselves", "themselves", "yourself", "himself", "herself",
]);

export function tokenize(text: string): string[] {
  const matches = text.toLowerCase().match(TOKEN_PATTERN) ?? [];
  return matches.filter(
    (token) => token.length >= MIN_TOKEN_LENGTH && !STOP_WORDS.has(token),
  );
}

export function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const token of smaller) {
    if (larger.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

interface ScoredCandidate {
  id: string;
  similarity: number;
}

function computeCandidates(
  requestTokens: ReadonlySet<string>,
  existingTickets: ReadonlyArray<ExistingTicket>,
  threshold: number,
): ScoredCandidate[] {
  const scored: ScoredCandidate[] = [];
  for (const existing of existingTickets) {
    if (existing.body.trim().length === 0) continue;
    const existingTokens = new Set(tokenize(existing.body));
    if (existingTokens.size === 0) continue;
    const similarity = jaccardSimilarity(requestTokens, existingTokens);
    if (similarity >= threshold) {
      scored.push({ id: existing.id, similarity });
    }
  }
  scored.sort((a, b) => b.similarity - a.similarity || a.id.localeCompare(b.id));
  return scored;
}

function buildSimilarityReason(
  candidates: ReadonlyArray<ScoredCandidate>,
  totalScanned: number,
): string {
  if (candidates.length === 0) {
    return `scanned ${totalScanned} existing ticket(s); none above the similarity threshold`;
  }
  const ids = candidates.map((c) => c.id);
  if (ids.length === 1) {
    return `scanned ${totalScanned} existing ticket(s); candidate above threshold: ${ids[0]}`;
  }
  return `scanned ${totalScanned} existing ticket(s); candidates above threshold: ${ids.join(", ")}`;
}

export function detectDuplicates(
  newRequest: string,
  existingTickets: ReadonlyArray<ExistingTicket>,
  options: DetectDuplicatesOptions = {},
): TriageDuplicateAnalysis {
  const threshold = options.similarityThreshold ?? DEFAULT_SIMILARITY_THRESHOLD;
  const topK = options.topK ?? DEFAULT_TOP_K;

  const requestTokens = new Set(tokenize(newRequest));
  if (requestTokens.size === 0) {
    return {
      is_duplicate: false,
      candidate_ticket_ids: [],
      similarity_reason: "new request is empty or contained no tokens",
      recommended_action: "continue_investigation",
    };
  }

  const candidates = computeCandidates(requestTokens, existingTickets, threshold);
  const top = candidates.slice(0, topK);

  if (top.length === 0) {
    return {
      is_duplicate: false,
      candidate_ticket_ids: [],
      similarity_reason: buildSimilarityReason(candidates, existingTickets.length),
      recommended_action: "continue_investigation",
    };
  }

  // "uncertain" is reserved for the Sub-agent's LLM override path. The
  // deterministic heuristic returns a clean boolean: a single candidate with
  // a high match scores close_as_duplicate, otherwise link so the related
  // ticket is still surfaced.
  const recommendedAction: TriageDuplicateAnalysis["recommended_action"] =
    top.length === 1 ? "close_as_duplicate" : "link";

  return {
    is_duplicate: true,
    candidate_ticket_ids: top.map((c) => c.id),
    similarity_reason: buildSimilarityReason(top, existingTickets.length),
    recommended_action: recommendedAction,
  };
}