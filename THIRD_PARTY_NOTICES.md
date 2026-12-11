# Third-party notices

This repository is released under the MIT license (see [LICENSE](LICENSE)).

It also contains modified copies of skills published by Matt Pocock. The
upstream license permits modification and redistribution provided the
copyright notice and permission text travel with the copies, so they are
reproduced below and in
[`skills/THIRD_PARTY_LICENSES/mattpocock-skills-MIT.txt`](skills/THIRD_PARTY_LICENSES/mattpocock-skills-MIT.txt).

Each vendored skill keeps a `Provenance:` line in its `SKILL.md` naming the
upstream skill and what changed. Local edits are the source of truth; the
forks are not kept in sync with upstream.

## mattpocock/skills

- Upstream: <https://github.com/mattpocock/skills>
- License: MIT, Copyright (c) 2026 Matt Pocock

| Local path | Upstream skill | Change |
| --- | --- | --- |
| `skills/l3sf-caveman-commit/` | `caveman-commit` | Commit rules overridden: no co-author trailer, no AI attribution |
| `skills/l3sf-domain-modeling/` | `domain-modeling` | Read-only: findings surface to the user, the skill never writes `GLOSSARY.md` or ADRs. `GLOSSARY-FORMAT.md` and `ADR-FORMAT.md` are vendored verbatim |
| `skills/l3sf-grill-with-docs/` | `grill-with-docs` | Points at the L3SF forks of its two sub-skills |
| `skills/l3sf-grilling/` | `grilling` | Never writes `GLOSSARY.md` or ADRs directly |
| `skills/l3sf-setup-matt-pocock-skills/` | `setup-matt-pocock-skills` | Triage labels map onto L3SF Canonical states |
| `skills/l3sf-to-spec/` | `to-spec` | Requires the engine tool surface; refuses off-engine |
| `skills/l3sf-to-tickets/` | `to-tickets` | Requires the engine tool surface; refuses off-engine |

This project is not affiliated with or endorsed by Matt Pocock.

## MIT license text (Matt Pocock)

```
MIT License

Copyright (c) 2026 Matt Pocock

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
