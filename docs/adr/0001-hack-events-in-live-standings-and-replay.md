# ADR 0001 — Hack events in live standings and replay

**Status** — Accepted

## Context

Codeforces exposes individual hacks through `contest.hacks`. Each record has an ID, a creation timestamp, a hacker, a defender, a problem, and a verdict. Official standings contain aggregate hack counts and scores. Those totals cannot tell us when a hack happened or who was targeted. The Codeforces API has no separate hacking phase, and individual records can arrive late or still be judging. See the [Codeforces API objects](https://codeforces.com/apiHelp/objects#Hack) and [contest.hacks](https://codeforces.com/apiHelp/methods#contest.hacks).

## Decision

- Collect hacks independently of submissions. The Go polling source fetches `contest.hacks` and publishes updates through the live feed. The Live v3 source uses the converter's hack events and deduplicates copies seen on both participant records. Direct live mode and replay use the Codeforces gateway when they run without the Go feed.
- Merge records by hack ID and keep known records across partial or failed responses. Show a hack once if either the hacker or the defender is selected. Keep the fields needed for scoring and display. Discard the hack test and judge protocol.
- Use `creationTimeSeconds - contest.startTimeSeconds` on the replay timeline. Hacks created after the contest appear at the end of the replay. Freeze hides the event and its score effects until it is revealed. A live viewer present before the cutoff can preserve already observed official points in the in-memory freeze baseline. Late arrivals and replays reconstruct the frozen board from the records available to them.
- Track coverage internally. Where independent official counts are available, compare settled hacks with those counts. The polling paths automatically attempt to recover missing final records for up to ten minutes. Live v3 follows its stream. Viewers see neither a hack coverage warning nor a manual Retry control.
- Use the latest official board for instant unfreeze and after a completed reveal. If hack coverage is still incomplete, the reveal can show known events and keeps the projected board instead of announcing completion. **Unfreeze now** remains available.

## Verification

Contest 566, VK Cup 2015 Finals online mirror, is the historical case. Its checked-in [API fixture](../../frontend/tests/fixtures/codeforces-566-hacks.json) and [browser tests](../../frontend/tests/e2e/hacks.spec.ts) cover timestamped score changes, freeze and reveal, and automatic recovery from missing hack records. The [Codeforces integration test](../../frontend/tests/integration/codeforces-hacks.test.ts) also verifies the successful hack at 1,941 seconds and compares reconstructed final scores and hack counts against the current official response.
