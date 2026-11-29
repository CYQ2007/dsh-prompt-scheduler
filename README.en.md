# Timed send (dsh-prompt-scheduler)

[![CI](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-prompt-scheduler?label=npm)](https://www.npmjs.com/package/dsh-prompt-scheduler)

**Arms a timer on the composer's send button**: at the chosen time the plugin presses send for you,
and what leaves the composer is **whatever is in it at that moment**.

中文: [README.md](README.md)

![A clock button beside the send button, with a small card above it showing an armed timer](docs/preview.svg)

## What it does

- **The timer is on the send action, not on a message snapshot.** You can keep editing right up to the
  deadline — rewrite a paragraph, replace the whole thing, or clear it.
- Two modes: **off-peak** (the next DeepSeek off-peak window) and **custom** (any date and time).
- At the deadline it is a **normal send**: the message enters the conversation, a turn starts, no wrapper
  message, no automation-task record.
- If you send the message yourself before the deadline, the timer is **cancelled immediately** — otherwise
  it would press send on whatever half-typed text is in the box then.

## What it does not do

- It never stores, previews, or rewrites your text. There is no "scheduled message" object anywhere.
- It injects nothing into the conversation and creates no automation task.
- It needs no third-party account and makes no network calls of its own (except the optional local
  peak/off-peak data source).

## Install

Requires [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`).

**In dsh**: **Plugins** → **Add plugin** → enter the package name → **Install** → restart dsh.

```
dsh-prompt-scheduler
```

**Command line** (`desktop` is the desktop build's profile):

```powershell
dsh plugin --profile desktop add dsh-prompt-scheduler
```

Restart dsh afterwards; **Plugins** should list "Timed send" as **running**.

To develop against your checkout: `dsh plugin --profile desktop add link:"<your checkout>"`.
Registry mirrors, upgrades and uninstall details live in [CONTRIBUTING.md](CONTRIBUTING.md).

## Use

1. Write what you want in the composer.
2. Click the **clock button beside send**, or type `/timer` (`/timer-off` cancels).
3. Pick **off-peak** or **custom**, then confirm. A dot on the button means a timer is armed; open it again
   to change the time or cancel.

The DSH page has to stay open: the send itself happens in the browser.

## Limits (by design)

| Situation | Behaviour |
|---|---|
| Composer empty at the deadline | Nothing is sent; the timer cancels |
| More than 5 minutes late (sleep, closed page) | No catch-up send; the timer cancels |
| You send it yourself first | Timer cancels immediately |
| Page closed / machine asleep | No send (the action lives in the browser) |
| A second timer in the same session | Overwrites the first; there is no timer list |
| Two tabs, same deadline | Only the first one presses send |
| A model request is streaming | The send queues until that turn ends |

## Off-peak rules

Built in, matching `cost-meter`: peak is UTC `01:00–04:00` and `06:00–10:00` (Beijing `09:00–12:00`,
`14:00–18:00`); every other time, weekends and Chinese public holidays are off-peak. "Off-peak" also
guarantees the target is not peak: if `now + 60s` would enter peak, it defers to the end of that peak window.
Sources, in order: this plugin's config → local `cost-meter` ledger (optional) → built-in official constants.

## Configuration

Usually nothing to do: `timeZone` defaults to `Asia/Shanghai` and everything else has a built-in value.

To change it, edit (replace `<user>`):

```
C:\Users\<user>\.dsh\profiles\desktop\cordis.patch.yml
```

and append (two-space indentation), then restart dsh:

```yaml
- id: prompt-scheduler
  config:
    timeZone: Asia/Shanghai
```

Optional fields: `peakWindows` (UTC windows), `peakHolidays`, `peakEffectiveAt`.
A broken config never blocks startup: the plugin falls back to the built-in rules.

## "It did not send" — read the event log first

Every decision point is appended to one file, so diagnosis never needs the UI.
Run this in a **Windows terminal**:

```powershell
Get-Content "$env:USERPROFILE\.dsh\storages\prompt-scheduler\events.log" -Tail 20
```

One JSON per line; the file rotates to `events.log.1` past 256 KiB:

```json
{"kind":"set","fireAtMs":1794909600000,"by":"when:offpeak","phase":"offpeak"}
{"kind":"report","outcome":"sent","method":"button","latencyMs":138}
{"kind":"clear","source":"http","cleared":true}
```

`outcome` is one of `sent` (with `method`: button click or dispatched Enter), `press-failed` (both paths
missed; retried after 5s), `skipped-empty`, `skipped-overdue`, `claimed-elsewhere`.
The agent tool `send_timer` with `action:"log"` reads the same file, and `__psxPromptSchedulerDebug()`
in the browser console prints the live client state.

## Development

**For contributors only.** `cd` into your clone first (the path below is an example), with Node ≥ 22 and npm:

```powershell
# replace with where you cloned the repository
cd "D:\code\dsh-prompt-scheduler"
npm run check           # syntax + client static checks
npm run check:manifest  # manifest, locale, detail page, files whitelist
npm test                # 7 + 22 + 125 assertions
npm run pack:dry        # inspect what would be published
```

If you installed from npm you have no source checkout and do not need these. None of them needs
`npm install` first — the package has no runtime dependencies.

### Internal HTTP routes

Prefix `/__dsh-prompt-scheduler`, `POST` only, requires header `x-dsh-prompt-scheduler: 1`.
Business failures return `200 + {ok:false, code, message}`; protocol errors use 4xx.

| Sub path | Request | Success |
|---|---|---|
| `/snapshot` | `{}` | peak snapshot (phase, next off-peak/peak, rule source) |
| `/snapshot` | `{date, time}` or `{at}` | the same snapshot plus `target` (phase at that instant) |
| `/timer` | `{sessionId}` | `{ok, timer: null \| {fireAtMs, fireAtLocal, phase, createdAtMs, overdueMs}}` |
| `/timer/set` | `{sessionId, when?, date?, time?, at?, fireAtMs?}` | `{ok, timer}` |
| `/timer/clear` | `{sessionId, reason?}` | `{ok, cleared, reason?}` |
| `/timer/report` | `{sessionId, outcome, fireAtMs?, latencyMs?, method?, detail?}` | `{ok, recorded}` |
| `/events` | `{limit?, sessionId?}` | `{ok, count, events, filePath}` |

### Compatibility

Declared and verified on dsh `0.2.1-rc.5` and `0.2.2-rc.1` … `0.2.2-rc.5`. It relies on four extension
points only: the `conversation.input.right` and `shell.overlay` slots, the composer's
`[data-composer-card]` plus the send button's accessible name, the client `ctx.commandUi` service, and the
Host's `webServer.register` and `tools.register`. See [docs/UPSTREAM.md](docs/UPSTREAM.md).

## Contributing

The full documentation index (with English summaries) lives in [docs/README.md](docs/README.md).

- [CONTRIBUTING.en.md](CONTRIBUTING.en.md) (also [中文](CONTRIBUTING.md)): local setup, test discipline, commit style
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md): bilingual code of conduct
- [SECURITY.md](SECURITY.md): how to report vulnerabilities, and the security boundaries
- [docs/MAINTAINING.md](docs/MAINTAINING.md): release, issue/PR flow and support scope after open sourcing
- [docs/MOBILE.md](docs/MOBILE.md): mobile surfaces and our adaptation policy

## License

MIT © 2026 CYQ2007. See [LICENSE](LICENSE). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).
