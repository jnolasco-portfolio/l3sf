# 01: Model fidelity limits transition coverage in E2E sweep

The `openai/gpt-4o-mini` model via OpenRouter cannot reliably produce the structured output required for certain DSF transitions, limiting coverage in the Phase-1 sweep.

**Found during E2E on 2026-09-26** (manual observation).

**What to build:** Replace the default model with one that reliably emits valid Zod-conforming JSON for all role subgraphs, or harden prompts with exact envelope examples to guide the model toward valid output.

**Blocked by:** No blocking tickets.

