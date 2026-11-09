# dsh-prompt-scheduler

[![CI](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml/badge.svg)](https://github.com/CYQ2007/dsh-prompt-scheduler/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**The thing being scheduled is the press of *send* — not a message.**

Write in the composer, click the small clock next to the send button, pick a time. At that time the
plugin presses send for you, so what leaves the composer is **whatever is in it at that moment**. No
message snapshot, no "scheduled messages" list, and the draft is never captured or cleared — edit the
text before the time and the edited text is what gets sent.

A plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh). The Chinese
README is the primary one: [README.md](README.md).

## Behaviour

- **Only the deadline is stored** — never the message text.
- **It really presses send**: it clicks the composer's send action at the appointed time (falling back
  to a synthetic Enter in the editor). That is the same operation a human performs, so it produces an
  ordinary user message and an ordinary turn.
- **Small anchored card**, no dimmed backdrop, no focus steal; click-outside or Esc closes it.
- **Off-peak or custom time**; off-peak means the next instant that is genuinely off-peak under
  DeepSeek's official rules, custom labels the target as peak / off-peak / flat.
- **Empty composer is skipped** (and the timer is cancelled) instead of sending an empty message.
- **Multiple tabs don't double-send**: the first tab to reach the deadline claims it via a localStorage
  marker; the others drop their timer.
- **Standalone**: no dependency on other plugins; without `cost-meter` the built-in DeepSeek official
  rules apply.

## Limitations

- The DSH page must stay open — pressing send happens in the page.
- More than 5 minutes overdue, or an empty composer, cancels the timer instead of sending late.
- One timer per session: arming again overwrites the previous deadline.

## Install

```text
dsh plugin --profile <profile> add dsh-prompt-scheduler   # from npm, once published
dsh plugin --profile <profile> add <absolute path>        # from this checkout
```

Then enable the bundle in Settings → Plugins and refresh the page (Ctrl+R). Verified on dsh
`0.2.1-rc.5` and `0.2.2-rc.1`.

## Development

```powershell
npm run check
npm run check:manifest
npm test
npm run pack:dry
```

Tests run without network and without a live dsh: the peak/time layers are pure functions and the host
smoke test drives the HTTP routes against an isolated `$DSH_HOME` with a frozen clock.

See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/RELEASING.md](docs/RELEASING.md).

## License

MIT © 2026 CYQ2007 — see [LICENSE](LICENSE).
