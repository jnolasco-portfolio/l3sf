# 02: probeGhPrA — GitHub probe for T06 fast-forward

**What to build:** The GitHub counterpart of `probeLocalSpec`. Reads PR-A's `.scratch/<feature>/spec.md` from the issue's closing PR via the GitHub API, parses its frontmatter, and returns the same `SpecProbeResult` shape — `"durable"` when the file is parseable and `iter` matches the dispatch's current iter; `"absent"` otherwise. Three `gh` CLI calls (per the handoff plan): `gh pr list` to find PR-A, `gh pr view` to get the head SHA, and `gh api repos/<repo>/contents/<specPath>?ref=<headSha>` to fetch the spec. Conservative guard: any `gh` failure, missing PR-A, parse failure, or `iter` mismatch returns `"absent"`.

The function is the GitHub-path mirror of `probeLocalSpec` and ships as a standalone seam. The dispatch wiring (calling `probeGhPrA` from the GH-path T06 dispatch instead of `probeLocalSpec`) is the separate `/dsf-to-tickets` GitHub path ticket per ADR-0020's "Future" section; this ticket is the seam only.

**Source:** docs/adr/0020-spec-md-rename-auto-chain-fast-forward.md
**Research:** context7=0 queries, web_search=0 queries, anchors=4
**Resolved Libraries:** none
**Applicable ADRs:** ADR-0018, ADR-0020
**Blocked by:** None (probeGhPrA is a standalone seam; the dispatch's GH-path wiring is the /dsf-to-tickets GitHub path ticket)

Status: needs-triage

- [ ] Given an issue number `NN`, repo `owner/repo`, and the dispatch's current `iter`, when `probeGhPrA` is invoked, then it issues exactly the three `gh` CLI calls `gh pr list --search "issue:<NN> in:title" --state all --json number,headRefOid,url`, `gh pr view <PR-A> --json headRefOid`, and `gh api repos/<repo>/contents/<specPath>?ref=<headSha>` in that order, with `specPath = .scratch/<feature>/spec.md` resolved against the dispatch's `feature`.
- [ ] Given PR-A's spec.md frontmatter parses cleanly, all 18 template sections are present, and `iter` matches the dispatch's current `iter`, when `probeGhPrA` runs, then it returns `kind: "durable"` with `spec_path`, `spec_version`, `acceptance_criteria_version`, `iter`, and `elements` populated from the on-PR-A spec (mirroring `probeLocalSpec`'s return shape).
- [ ] Given PR-A's spec.md frontmatter parses cleanly but `iter` does not match the dispatch's current `iter`, when `probeGhPrA` runs, then it returns `kind: "absent"` (conservative guard) and the dispatch falls through to the Refine Sub-agent.
- [ ] Given the issue has no closing PR (empty `gh pr list` result), when `probeGhPrA` runs, then it returns `kind: "absent"` without invoking the `gh pr view` or `gh api` calls.
- [ ] Given any `gh` CLI call fails (non-zero exit, malformed JSON, base64 decode failure, parse failure, missing frontmatter, missing `spec_version` / `acceptance_criteria_version`, or `iter === null`), when `probeGhPrA` runs, then it returns `kind: "absent"` and never throws — the probe is fail-soft so a misconfigured `gh` environment never blocks a T06 dispatch.
- [ ] Given `probeGhPrA` is called, when it runs, then every `gh` invocation is routed through the injected `shellOut: (cmd: string) => Promise<{ stdout: string }>` (matching `FetchDependencies.shellOut` and `GhShellOut.shellOut`); the test file exercises the seam with a mock `shellOut` that records and replays cassette commands — no live `gh` calls in tests.
