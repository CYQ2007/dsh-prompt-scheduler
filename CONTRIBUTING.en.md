# Contributing

**This is the English version of [CONTRIBUTING.md](CONTRIBUTING.md).** Both versions carry equal
authority; if they disagree, open an issue so we can fix it.

Thanks for taking a look. This is a small plugin, so the rules are short.

## Prerequisites

- Windows (the plugin targets the dsh desktop build; the code itself is platform-neutral)
- Node.js ≥ 22 and npm
- A working DeepSeek Harness (`dsh`) install if you want to try the plugin in a real window

## Local development loop

```powershell
git clone https://github.com/CYQ2007/dsh-prompt-scheduler.git
cd dsh-prompt-scheduler
npm ci                 # test-only dependencies (jsdom, react, react-dom)
npm run check          # syntax + client static checks + i18n parity
npm test               # unit tests (host + client)
```

The package itself has **no runtime dependencies**; `npm ci` only installs what the tests need.

## Try it in dsh

```powershell
dsh plugin --profile desktop add link:"<path to your checkout>"
```

Restart dsh, reload the page (`Ctrl + R`), and the clock button appears next to send.
Host-side changes need a restart; client-side changes only need a page reload.

## Branches and commits

- `main` is always releasable: only commits where `npm run check && npm test` pass.
- Branch per change: `feat/<short>`, `fix/<short>`, `docs/<short>`.
- [Conventional Commits](https://www.conventionalcommits.org/): `feat: …`, `fix: …`, `docs: …`, `chore: …`.
- One PR = one thing; keep reformatting out of functional changes.

## Pull requests

1. Branch from `main`, run `npm run check && npm test` locally.
2. Push and open a PR; the template asks for what changed, how you verified it, and compatibility notes.
3. CI must be green (Windows + Linux, Node 22/24).

## Code conventions

- Plain ESM JavaScript, no build step. **Do not add runtime dependencies** to the Host half.
- The Host half stays stateless and never acts: it computes peak/off-peak facts and stores one deadline.
  Pressing send only happens in the browser (`client.js`). This is the core semantic of 0.3.0 — read
  `docs/ARCHITECTURE.md` before changing it.
- Any "is this off-peak" decision must go through `lib/peak.js`; never duplicate the rule in the browser.
- The browser half may only use `--dsw-*` theme variables for colours, and must not import
  `@deepseek-ai/*`.
- All UI strings live in the `DICT` block of `client.js`; `npm run check` fails if zh/en drift apart,
  if `t()` references a missing key, or if a Chinese literal appears outside the dictionaries.
- When you add or change an HTTP field, update the route table in both READMEs and `docs/ARCHITECTURE.md`.

## Test discipline (non-negotiable)

A brand-new test harness once ran unbounded, its stub let the client re-render forever, the process grew
to 3–4 GB and OOM-killed dsh and another app on the same machine. Since then:

1. A new harness runs **one case first**, with `--max-old-space-size=256` and a wall-clock kill.
2. Client tests only run through `npm test` / `scripts/run-client-tests.mjs` (256 MB heap cap, 60 s kill).
   Do not run `node test/client-dom.test.mjs` directly.
3. Test doubles must implement what the code actually uses — e.g. `callHost` reads `res.text()`, not
   `res.json()`, and a stub missing `text()` makes every request fail silently.

## Recording progress (required)

The conversation is not the archive; `docs/PROGRESS.md` is. Every change updates:

| Trigger | Update |
|---|---|
| Any code change | `CHANGELOG.md` |
| Anything about "where are we / what is verified" | `docs/PROGRESS.md` (snapshot + verification matrix) |
| A decision with trade-offs | `docs/DECISIONS.md` (new `D<n>`) |
| Layering, data flow or interface changes | `docs/ARCHITECTURE.md` + README route table |
| Progress on the review list | `docs/REVIEW.md` |
| A release | PROGRESS npm row, `docs/RELEASING.md` lessons, git tag |

Write numbers, commands, commit ids and checksums — not "should be fine". Mark verified and unverified
separately.

## Install and upgrade details

Everyday users only need: **Plugins → Add plugin → `dsh-prompt-scheduler` → install → restart dsh**.

- **Where commands run**: the `powershell` blocks are for a Windows terminal (`Win + X` → Terminal),
  not the dsh chat box. `dsh : not recognized` means there is no CLI — use the UI path.
- **Install source**: the UI defaults to the mainland-China mirror; if a fresh release is reported as
  "already up to date", switch to the official registry and retry.
- **After installing**: restart dsh (the Host half registers its routes at startup), confirm the plugin
  shows **running**, see the clock button next to send, and arm a 1-minute timer as the final check.
- **Upgrading**: an npm install and a `link:` install replace each other — do not mix them. Since 0.6.0
  the Host and browser halves must be upgraded together.
