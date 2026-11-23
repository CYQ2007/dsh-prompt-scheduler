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

You only need a working DeepSeek Harness (`dsh`) install. No extra Node install, no administrator rights.

### Where commands run

Every `powershell` block below runs in a **Windows terminal** (`Win + X` → Terminal / Windows PowerShell),
not in the dsh chat box. Paste one line at a time and press Enter.
If `dsh` is not recognised, this machine has no dsh CLI — use option 1, which installs the same thing.

### Option 1 — from the dsh UI (recommended)

1. Open dsh → **Plugins**.
2. **Add plugin** (top right).
3. Enter the package name:

   ```
   dsh-prompt-scheduler
   ```

4. Leave the install source at its default (mainland China mirror). If a new release is not offered,
   switch it to the official registry and try again.
5. Click **Install**, wait for it to finish.
6. **Quit dsh completely and reopen it** — the Host half registers its routes at startup.
7. Back in **Plugins**, confirm "Timed send" shows **running**.

The same dialog also accepts two developer sources:

| Source | Enter | What you get |
|---|---|---|
| Local directory | `<your checkout, e.g. D:\code\dsh-prompt-scheduler>` | **your working copy**; edits apply after a dsh restart |
| GitHub repo | `https://github.com/CYQ2007/dsh-prompt-scheduler` | **the latest pushed commit** — not for local uncommitted work |

### Option 2 — command line

Check that `dsh` exists first:

```powershell
dsh --version
```

Then (`desktop` is the desktop build's default profile name; `dsh plugin --help` explains how to pick another):

```powershell
# latest
dsh plugin --profile desktop add dsh-prompt-scheduler

# pin a version
dsh plugin --profile desktop add dsh-prompt-scheduler@0.5.7

# local working copy (development)
dsh plugin --profile desktop add link:"D:\code\dsh-prompt-scheduler"

# uninstall
dsh plugin --profile desktop remove dsh-prompt-scheduler
```

`dsh plugin` forwards its arguments to pnpm inside the profile directory, so `add` / `remove` / `why` all work.
Restart dsh afterwards.

### After installing or upgrading

- [ ] Restart dsh (the Host half only registers `/__dsh-prompt-scheduler` at startup);
- [ ] Press `Ctrl + R` once so the browser half reloads;
- [ ] **Plugins** lists "Timed send" as **running**;
- [ ] The clock button is visible next to send, and `/timer` appears in the command menu;
- [ ] Arm a 1-minute timer and watch it send — that is the only real acceptance test.

Do not mix install styles: an npm install and a `link:` install replace each other.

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

## License

MIT © 2026 CYQ2007. See [LICENSE](LICENSE). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).
