# Contributing

**This is the English version of [CONTRIBUTING.md](CONTRIBUTING.md).** Both versions carry equal
authority; if they disagree, open an issue so we can fix it.

Thanks for taking a look. This is a small plugin, so the rules are short.

## Prerequisites

- Windows (the plugin targets the dsh desktop build; the code itself is platform-neutral)
- Node.js ≥ 22 and npm
- A working DeepSeek Harness (`dsh`) install if you want to try the plugin in a real window

## Local development loop

```bash
git clone https://github.com/CYQ2007/dsh-prompt-scheduler.git
cd dsh-prompt-scheduler
npm ci                 # test-only dependencies (jsdom, react, react-dom)
npm run check          # syntax + client static checks + i18n parity
npm test               # unit tests (host + client)
```

The package itself has **no runtime dependencies**; `npm ci` only installs what the tests need.

## Try it in dsh

```bash
dsh plugin --profile desktop add link:"<path to your checkout>"
```

Restart dsh, reload the page (`Ctrl + R`), and the clock button appears in the composer's right cluster (left of the model selector).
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

## Public vs. internal (hard rule)

This repository is public. Maintainer working records (status snapshots, review lists, milestones,
operating notes, research notes) live outside it, in 仓库外的 notes 目录.

- Do not `git add` them back: `.gitignore` blocks the known names and `check-public` fails the build;
- No machine absolute paths, personal emails or tokens (the guard scans contents);
- `docs/` keeps reader-facing design docs only; never ship `docs` through `package.json` `files`.

The conversation is not the archive: **a change only counts once it is in the repository**.

| Trigger | Update |
|---|---|
| Any code change | `CHANGELOG.md` (Unreleased or the current version) |
| A decision with trade-offs | the maintainer decision log (outside this repo): add `D<n>` with decision, reason, cost and rejected options |
| Layers / data flow / interface changes | `docs/ARCHITECTURE.md` and the API table in `README.md` |
| A release | `CHANGELOG.md` + anything new in `docs/RELEASING.md` + `git tag` |

Write numbers, commands and commit ids rather than impressions, and mark verified vs. unverified
separately.

