// Single-zod re-export (ticket 03). Files under `.opencode/` resolve
// `node_modules` upward and would otherwise pick up `.opencode/node_modules/zod`
// — a different physical copy bundled with the opencode SDK. Schema types built
// from that copy are structurally incompatible with the `zod` lib/ uses, so
// every module that must interoperate imports `z` from here instead of
// `"zod"` directly: one root copy, one type world.
export { z } from "zod";