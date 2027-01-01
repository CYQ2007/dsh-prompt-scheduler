# Timed send (dsh-prompt-scheduler)

[![CI](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/dsh-prompt-scheduler?label=npm)](https://www.npmjs.com/package/dsh-prompt-scheduler)

**Arms a timer on the composer**: at the chosen time the plugin presses send for you,
and what leaves the composer is **whatever is in it at that moment**.

中文: [README.md](README.md)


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

**Command line** (`--profile` is required: dsh uses it to pick a runtime profile such as `web` or
`desktop`; see `dsh plugin --help`):

```bash
dsh plugin --profile desktop add dsh-prompt-scheduler
```

Not needed when installing from the UI.

Restart dsh afterwards; **Plugins** should list "Timed send" as **running**.

> Upgrading from `0.6.x` or older: the Host half and the browser half must be upgraded together (the
> route contract changed); a full reinstall is the safest path.

To develop against your checkout: `dsh plugin --profile desktop add link:"<your checkout>"`.
Registry mirrors, upgrades and uninstall details live in [CONTRIBUTING.md](CONTRIBUTING.md).

## Use

1. Write what you want in the composer.
2. Click the **clock button in the composer's right cluster** (left of the model selector), or type `/timer` (`/timer-off` cancels).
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
| A timer set in **another session** | At the deadline the target session's own composer input machine submits its draft (the same submit path as pressing send: queueing, reference serialization, draft cleared on success), **without changing the open view**. The text is the draft that session has persisted at that moment, not a snapshot taken when the timer was set. The interface exists since dsh `0.2.2-rc.1` (verified on `0.2.2-rc.5`, `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`, `0.4.0-alpha.2`, `0.4.0-rc.1`, `0.4.0-rc.2` and `0.4.1-alpha.1`); only older builds without it, such as `0.2.1-rc.5`, fall back to switching to the session, pressing the real button, then switching back (`method: button`; `skipped-inactive` if it cannot switch) |
| **Several sessions due at the same instant** | Each session submits its own draft independently; no cross-talk. The open session still clicks its real send button first and uses the same input machine if the button cannot be hit. Measured with three sessions due in the same millisecond: all succeeded (`method: composer-input`). **The page still has to stay open** (timers and input machines live in the browser process) |
| A timer on a **blank session** (no message yet) | If the Host already knows that session, the new path submits normally and starts its first turn. A missing/deleted session fails with `press-failed` and is retried within the grace window. The legacy fallback still refuses to switch into a blank session (`skipped-inactive`) |
| **Switching workspaces via the workspace picker on the new-conversation page** | The plugin intercepts DSH 0.4's cross-workspace draft move (`moveDraft` in `dsh-client-ui-conversation` clears the source draft and overwrites the target's existing draft), so each workspace's blank session keeps its own draft; switching into a workspace without a draft also no longer carries the current draft over. Plain text, references, quotes and command chips are restored losslessly from the full `DraftSnapshot`; when the source draft has attachments the guard backs off (DSH's original behaviour is kept so browser-owned attachment bindings are not broken). Verified on dsh 0.4.0-rc.1: two workspaces' new conversations with separate drafts and the same deadline still sent their own drafts after switching |
| A second timer in the same session | Overwrites the first; there is no timer list |
| Two tabs, same deadline | Only the first one presses send |
| A model request is streaming | The send queues until that turn ends |

## Off-peak rules

Built in, matching `cost-meter`: peak is UTC `01:00–04:00` and `06:00–10:00` (Beijing `09:00–12:00`,
`14:00–18:00`); every other time, weekends and Chinese public holidays are off-peak. "Off-peak" also
guarantees the target is not peak: if `now + 60s` would enter peak, it defers to the end of that peak window.
Sources, in order: this plugin's config → local `cost-meter` ledger (optional) → built-in official constants.

## Configuration

Usually nothing to do: **the time zone follows your system** (peak windows are still computed from
DeepSeek's UTC rules and only displayed in your zone).

**From dsh settings (recommended)**: Settings → **Timed send** offers a time-zone dropdown (first entry
follows the system, then common zones) plus `peakHolidays`. Values are written to
`$DSH_HOME/storages/prompt-scheduler/config.json`, apply immediately and never touch
`cordis.patch.yml`. Precedence: `config.json` > `cordis.patch.yml` > built-in defaults.
The holidays box shows the effective list (from cost-meter or built-in); clearing it or saving it
unchanged does not create an override — only an edited list is stored as one.

**Only `peakWindows` needs the file** (UTC hour ranges, `start < end`, 0–24):

The file is `$DSH_HOME/profiles/<profile>/cordis.patch.yml`, where `<profile>` is the dsh profile:
`desktop` for the desktop app, `web` for `dsh web`; a set `DSH_HOME` wins over the default directory.

| OS | Path (`$DSH_HOME` default) |

|---|---|
| Windows | `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml` |
| macOS / Linux | `~/.dsh/profiles/desktop/cordis.patch.yml` |

and append (two-space indentation), then restart dsh. For example, override the peak windows:

```yaml
- id: prompt-scheduler
  config:
    peakWindows:
      - start: 1
        end: 4
      - start: 6
        end: 10
```

Optional fields: `peakWindows` (UTC windows) and `peakHolidays` (an empty list/blank follows
cost-meter or built-in defaults; only a non-empty list overrides them).
Precedence: the settings-written `config.json` > `cordis.patch.yml` > built-in defaults.
A broken config never blocks startup: the plugin falls back to the built-in rules.

## "It did not send" — read the event log first

Every decision point is appended to one file, so diagnosis never needs the UI.
The file is `$DSH_HOME/storages/prompt-scheduler/events.log`. The simplest way is to open it in any editor.
For the last 20 lines:

```bash
# macOS / Linux
tail -n 20 ~/.dsh/storages/prompt-scheduler/events.log
```

```powershell
# Windows PowerShell
Get-Content "$env:USERPROFILE\.dsh\storages\prompt-scheduler\events.log" -Tail 20
```

One JSON per line; the file rotates to `events.log.1` past 256 KiB:

```json
{"kind":"set","fireAtMs":1794909600000,"by":"when:offpeak","phase":"offpeak"}
{"kind":"report","outcome":"sent","method":"button","latencyMs":138}
{"kind":"clear","source":"http","cleared":true}
```

`outcome` is one of `sent` (with `method`: `button` for a real click, `enter` for a dispatched Enter,
`composer-input` when the target session's own input machine submitted the draft), `press-failed` (the
button/input machine did not succeed, or the target input kept its draft; retried after 5s),
`skipped-empty`, `skipped-overdue`, `claimed-elsewhere`, or `skipped-inactive` (legacy fallback only:
the target session cannot be addressed or the page is hidden). The legacy fallback may record `silent`
or a background-switch `button`.
The agent tool `send_timer` with `action:"log"` reads the same file, and `__psxPromptSchedulerDebug()`
in the browser console prints the live client state.

## Development

**For contributors only.** `cd` into your clone first (the path below is an example), with Node ≥ 22 and npm:

```bash
# replace with where you cloned the repository
cd /path/to/dsh-prompt-scheduler   # Windows: cd "D:\code\dsh-prompt-scheduler"
npm run check           # syntax + client static checks
npm run check:manifest  # manifest, locale, files whitelist
npm test                # 7 + 22 + 148 host assertions + 9 client tests
npm run pack:dry        # inspect what would be published

# compatibility checks after an upstream bump (temp dir + temp DSH_HOME, never your profile)
npm run compat:smoke -- --dsh <version>   # host routes + tool registration + headless render
npm run e2e -- --dsh <version>            # real clicks: card, time, confirm, cancel
```

If you installed from npm you have no source checkout and do not need these. The package has no
runtime dependencies, but the tests do: run `npm ci` first (jsdom and React are devDependencies).

### Internal HTTP routes

Prefix `/__dsh-prompt-scheduler`, `POST` only, requires header `x-dsh-prompt-scheduler: 1`.
Business failures return `200 + {ok:false, code, message}`; protocol errors use 4xx.

| Sub path | Request | Success |
|---|---|---|
| `/snapshot` | `{}` | peak snapshot (phase, next off-peak/peak, rule source) |
| `/snapshot` | `{date, time}` or `{at}` | the same snapshot plus `target` (phase at that instant) |
| `/timer` | `{sessionId}` | `{ok, timer, nowMs, otherTimers}`: this session's deadline (or null) plus all deadlines other sessions still hold, sorted by fire time |
| `/timer/set` | `{sessionId, when?, date?, time?, at?, fireAtMs?}` | `{ok, timer}` |
| `/timer/clear` | `{sessionId, reason?}` | `{ok, cleared, reason?}` |
| `/timer/report` | `{sessionId, outcome, fireAtMs?, latencyMs?, method?, detail?}` | `{ok, recorded}` |
| `/events` | `{limit?, sessionId?}` | `{ok, count, events, filePath}` |

### Compatibility

Supported from dsh `0.2.1-rc.5` onward (including 0.2.2-rc.*, 0.2.3-alpha.*, 0.3.0-* and 0.4.0-*). We do not list
individual builds - upstream moves too fast for a list to stay true; per-build results live in
[`docs/UPSTREAM.md`](docs/UPSTREAM.md) and the changelog.

> The two verification commands live under Development below; they need a source checkout. Users who
> installed from npm never need them.

## Roadmap

**Done (2026-12)**

- Repository is public under MIT, `0.7.10` is on npm, and `dsh plugin install` pulls it in one step.
- Listed in the community `awesome-dsh-plugin` collection (PR #22816 merged), so dsh's plugin market
  can find and install it.
  > The market index is rebuilt daily: a merge shows up after that day's nightly build (around 15:20
  > Asia/Shanghai). If it is still missing, purge the CDN cache once
  > (`curl -s https://purge.jsdelivr.net/npm/dsh-plugin-catalog/index.json`) and reload.

**Next, in order**

- Market presentation: a PNG icon and detail-page screenshots; today the page is text plus an SVG icon.
- Ship npm provenance signing with the next patch release (`0.7.10` predates that CI setting).
- After upstream `0.3.0` final lands, re-run `compat:smoke` and `e2e` and update `docs/UPSTREAM.md`.

## Contributing

The full documentation index (with English summaries) lives in [docs/README.md](docs/README.md).

- [CONTRIBUTING.en.md](CONTRIBUTING.en.md) (also [中文](CONTRIBUTING.md)): local setup, test discipline, commit style
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md): bilingual code of conduct
- [SECURITY.md](SECURITY.md): how to report vulnerabilities, and the security boundaries

## License

MIT © 2026 CYQ2007. See [LICENSE](LICENSE). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md).

## Related docs

> [Architecture](docs/ARCHITECTURE.md) · [Upstream tracking](docs/UPSTREAM.md) · [Release checklist](docs/RELEASING.md)
