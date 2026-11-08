# dsh-prompt-scheduler

[![CI](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Write a prompt now, send it later — at DeepSeek's off-peak window or any time you choose — so the
model call happens when the API is cheapest.

A plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh). The Chinese
README is the primary one: [README.md](README.md).

## What it does

- A clock button in the composer tool row opens a one-dialog scheduler.
- **Draft-first**: the prompt is typed in the normal composer; the dialog only decides *when* to send.
- **One scheduled message per session** — the next prompt depends on the previous reply, so the plugin
  never queues several. While one is pending you can cancel it, replace it, or replace it with the
  current composer draft.
- **Off-peak mode** schedules the send at the next real off-peak instant; **custom mode** takes any
  date and time and labels it peak / off-peak / flat.
- Delivery is delegated to dsh's own reminder engine (`ctx.schedule`): no timer of its own, no
  separate daemon, durable across restarts. When the time arrives the message is posted back into the
  session (framed as `[SCHEDULE REMINDER]`) and the agent starts a turn.

## Peak / off-peak rules

The plugin does not hardcode a "discount window". It reads the same configuration
the `cost-meter` plugin uses (`$DSH_HOME/storages/cost-meter/ledger.json` →
`peakWindows` in UTC hours, `peakHolidays`, `peakEffectiveAt`) and falls back to the built-in
DeepSeek official rules when that file is missing:

- peak = UTC `01:00–04:00` and `06:00–10:00` (Beijing `09:00–12:00`, `14:00–18:00`);
- everything else, weekends and Chinese public holidays are off-peak (half price);
- before `peakEffectiveAt` the price is flat.

"Off-peak mode" therefore schedules the **next instant that is genuinely off-peak** — if the next
minute would already be peak, it skips to the end of that peak window.

## Install

Requires dsh with the bundled `@deepseek-ai/dsh-schedule` service (it ships with dsh).

```text
# from npm (once published)
dsh plugin --profile <profile> add dsh-prompt-scheduler
# then enable the bundle in Settings → Plugins

# from this checkout
dsh plugin --profile <profile> add <absolute path to this folder>
```

Refresh the page (Ctrl+R) if the button does not appear; a restart is only needed after replacing the
package itself.

## Requirements

- DeepSeek Harness `0.2.1-rc.5` (declared in `dsh.compatibility`), Node.js `>= 22.19`.
- If `cost-meter` is installed, its peak configuration is followed live; otherwise the built-in
  official rules apply.

## Development

```powershell
npm run check   # node --check on every shipped JS file
npm test        # time-zone unit tests, peak-rule tests, host route/tool smoke (no network)
npm run pack:dry
```

No dependencies are installed: the plugin is plain ES modules plus one browser bundle. CI runs the
same commands on Windows and Linux (Node 22 and 24).

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch / commit / PR flow and
[docs/RELEASING.md](docs/RELEASING.md) for the release checklist.

## Limitations

- dsh must be running at the scheduled time; a missed one-shot reminder is delivered on the next
  launch (and may then be charged at peak price).
- One-shot reminders only — no recurring rules yet.
- Off-peak mode guarantees the target is off-peak; `when: "now"` (agent tool) intentionally sends as
  soon as possible even inside peak.

## License

MIT © 2026 CYQ2007 — see [LICENSE](LICENSE).
