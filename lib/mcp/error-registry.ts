// MCP error registry — the data structure only.
//
// The registry owns the error-to-result mapping. Each mapper receives
// `unknown` and narrows internally; the registry delegates to
// `encodeCallResult` in the server so JSON-RPC framing stays there.
//
// Population happens in `lib/mcp/server.ts` to avoid a circular import
// (server.ts already exports the bridge-internal error classes).

// A mapped result payload — the shape the server's `encodeCallResult`
// wraps into a JSON-RPC content block. The `isError` flag is always true
// for error mappers; the registry does not set it (the caller does).
export type CallResultPayload = Record<string, unknown>;

// A function that turns a thrown error into a typed result payload.
// Receives `unknown` so the registry can store it without variance issues;
// each mapper narrows the type with `instanceof` before accessing fields.
export type ErrorMapper = (err: unknown) => CallResultPayload;

// Registry entry: [error-constructor, mapper]. The constructor is typed as
// `Function` (not `new () => Error`) because error subclasses have narrow
// constructor signatures that are incompatible with the generic type.
// Runtime dispatch uses `instanceof`, so the loose type is only for the
// registration call site.
export type RegistryEntry = [Function, ErrorMapper];

// The registry: an explicit array so we can iterate it for exhaustiveness
// tests and preserve insertion order for `instanceof` matching.
export class ErrorRegistry {
  private readonly entries: RegistryEntry[] = [];

  register(ctor: Function, mapper: ErrorMapper): void {
    this.entries.push([ctor, mapper]);
  }

  // Returns the mapper for `err`, or `null` if no registered type matches.
  lookup(err: unknown): ErrorMapper | null {
    for (const [Ctor] of this.entries) {
      if (err instanceof (Ctor as new (...args: never[]) => Error)) {
        return this.entries.find(([c]) => c === Ctor)![1];
      }
    }
    return null;
  }

  // All entries, returned as pairs for iteration in exhaustiveness tests.
  getAll(): RegistryEntry[] {
    return this.entries;
  }
}
