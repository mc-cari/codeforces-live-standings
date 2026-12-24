# ADR 0002 — Viewer-side standings freeze and reveal

**Status** — Accepted

## Context

Viewers of live contests and replays may want to hide scoring changes near the end and reveal them afterward. The same contest feed serves viewers with different cutoffs. Codeforces can keep judging submissions after contest time expires, so two questions need separate answers: whether judging is finished and whether this viewer has revealed the standings.

## Decision

```mermaid
stateDiagram-v2
    accTitle: Viewer freeze and reveal states
    accDescr: At the cutoff the view freezes. The viewer can reveal settled results, reveal early with provisional results, or unfreeze directly.
    state "Normal view" as Normal
    state "Frozen standings" as Frozen
    state "Revealing" as Revealing
    state "Official standings" as Official
    state "Unfrozen view" as Unfrozen
    [*] --> Normal
    Normal --> Frozen: Cutoff reached
    Frozen --> Revealing: Start reveal or Reveal anyway
    Frozen --> Unfrozen: Unfreeze now
    Revealing --> Unfrozen: Unfreeze now
    Revealing --> Official: Reveal complete
```

**Start reveal** waits for judging to settle. **Reveal anyway** enters the same reveal flow with provisional results. Updates continue in the background throughout the freeze. In replay, rewinding resets reveal progress and shows the view for the new position.

- Apply the freeze in the frontend for both live data sources and replay. The shareable `freezeMinutes` setting is the number of minutes to hide at the end of the contest. The cutoff is the contest duration minus that interval. The freeze covers events at or after the cutoff. Before then, show the regular view without a scheduled freeze banner.
- Preserve the last observed pre-cutoff board and its activity in memory when a live viewer crosses the cutoff. Reconstruct from available events for late arrivals and replay. A restart or reload can lose that observed baseline. Freeze is a presentation feature; source results remain available outside the frozen view.
- Continue ingesting updates during the freeze. System-test activity can appear in the regular submission queue with an empty verdict cell when the result is hidden. A submission keeps its row as judging updates arrive. Use timestamped hack events for their reveal and score effects. See [ADR 0001](0001-hack-events-in-live-standings-and-replay.md).
- Normally enable **Start reveal** after judging settles. **Reveal anyway** can open a provisional reveal after contest time ends. **Next** reveals one pending problem cell or hack, and **Auto reveal** invokes the same operation about every 1.5 seconds until paused, out of revealable events, or complete. Rewinding in replay resets the reveal. Completion requires no remaining reveal targets, a ready reveal, and complete hack coverage.
- Use official standings after a completed reveal. **Unfreeze now** restores the latest standings in live mode or the standings at the current replay position. Instant unfreeze persists as `freezeView=unfrozen` in the URL. Reveal progress is local to the viewer.
- Present contest status as plain text next to the clock. Keep freeze status and actions in a compact toolbar below it, with **Start reveal** or **Next** as the primary action and **Unfreeze now** secondary. Allow controls to wrap on narrow screens while the live panels retain their internal scrolling.

## Design references

- [Contest status and freeze toolbar](../design/freeze/contest-status-and-freeze.html)
- [Mixed submission queue concept](../design/freeze/submission-queue.html)

These HTML mockups use sample data and are visual references. The queue mockup also illustrates proposed column labels and hack alignment.
