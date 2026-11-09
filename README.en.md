# dsh-prompt-scheduler

[![CI](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Write the message in the normal dsh composer, click the small clock button next to **send**, pick a
time — and dsh sends that message **exactly as if you had pressed send**, when it is cheapest.

A plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh). The Chinese
README is the primary one: [README.md](README.md).

## What it does

- **No new editor**: the prompt stays in the composer. The clock button only decides *when*.
- **A small anchored card**, no dimmed backdrop, no focus steal; the composer draft is never cleared.
- **Two timing modes**: *Off-peak* (the next instant that is genuinely off-peak under DeepSeek's
  official rules) or *Custom* (any date/time, labelled peak / off-peak / flat).
- **Normal delivery**: the Host half owns one timer and, when it fires, admits the text through the
  ordinary prompt path (`sessionController.prompt`) — a plain user message and a normal turn, not the
  reminder / automation-task engine.
- **One scheduled message per session** — the next prompt depends on the previous reply, so nothing is
  queued behind it. While one is pending you can inspect, replace, or cancel it.
- **Guard against double sends**: if a message is already scheduled and you press send/Enter, a small
  confirmation appears first.
- **Agent tool** `prompt_schedule` (status / create / cancel).
- **Standalone**: no dependency on other plugins; without `cost-meter` it uses the built-in DeepSeek
  official rules.

## Peak / off-peak rules

- Peak = UTC `01:00–04:00` and `06:00–10:00` (Beijing `09:00–12:00`, `14:00–18:00`), excluding Beijing
  weekends, Chinese public holidays, and before the effective timestamp.
- Everything else is off-peak (half price); weekends and holidays are off-peak all day.
- Off-peak mode guarantees the target is not peak: if "now + 60s" would cross into peak, it jumps to
  the end of that peak window (13:59 → 18:00, not 14:00).
- Source priority: plugin config > `cost-meter` ledger if present > built-in official constants.

## Install

Requires dsh with Node.js `>= 22.19`.

```text
# from npm (once published)
dsh plugin --profile <profile> add dsh-prompt-scheduler
# then enable the bundle in Settings → Plugins

# from this checkout
dsh plugin --profile <profile> add <absolute path to this folder>
```

Refresh the page (Ctrl+R) if the button does not appear. Uninstalling: disable/remove the bundle in the
plugin manager.

## Limitations

- dsh must be running at the scheduled time. A missed task is caught up on the next launch (within a
  configurable grace, 24h by default) and may then be billed at peak price.
- One-shot only; recurring rules are not implemented yet.

## Development

```powershell
npm run check
npm run check:manifest
npm test
npm run pack:dry
```

Tests run without network and without a live dsh: the time-zone and peak-rule layers are pure
functions, and the host smoke test drives the HTTP routes and the timer → prompt delivery path with a
fake `sessionController` and a fake clock.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch / commit / PR flow and
[docs/RELEASING.md](docs/RELEASING.md) for the release checklist.

## License

MIT © 2026 CYQ2007 — see [LICENSE](LICENSE).
