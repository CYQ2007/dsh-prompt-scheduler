## What and why

<!-- One paragraph: what changes, and the concrete situation it fixes. -->

## How it was verified

- [ ] `npm run check && npm test` passes locally
- [ ] Behaviour checked in a real dsh window (page reloaded for client changes, bundle re-enabled for Host changes)
- [ ] If the UI changed: checked both light and dark theme, and both zh and en (`npm run check` includes the i18n parity check)

## Compatibility

<!-- Tick what applies. -->

- [ ] No HTTP route / tool parameter / config key changes
- [ ] HTTP routes changed → README route table and docs/ARCHITECTURE.md updated
- [ ] Tool parameters changed → description and the `send_timer` section updated
- [ ] Behaviour that users will notice → CHANGELOG entry written

## Notes for the reviewer

<!-- Anything non-obvious: why this approach, what you rejected, what remains unverified. -->
