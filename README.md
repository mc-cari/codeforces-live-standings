# Codeforces Live Standings

Watch a programming contest as it happens, or replay a past round. Pick a contest and add the Codeforces handles (usernames) you want to follow. The dashboard shows their scores, ranks, and submissions.

[Open the dashboard](https://codeforces-live-standings.mccari.us/) · [Watch a replay demo](https://codeforces-live-standings.mccari.us/contests/1735/replay?contestType=normal&startTime=2%3A50&playbackSpeed=15&autoplay=true&demo=true&h=TWF0ZW9DVjttYy5fY2FyaTtkbWdhNDQ7TWFyY2tlc3M7anVsaWFuZmVycmVzO3BhY2hhMjg4MDtHaWdhX0Nyb25vczttYXJ0aW5zO21hcnRpbml1cztNYXRlbztNZXNTaW1vbkZhbGxvbjE5O1NjYW5vO0FnYXJpYztlc3RveS1yZS1zZWJhZG87VGFpbmVsO01hcmNlYW50YXN5O0FuZ3J5U2VhbA)

## What you’ll see

| Term | Meaning |
| --- | --- |
| **Standings** | The scoreboard. Each row is a person or team, and each problem has its own column. The contest's scoring rules determine the ranking. |
| **Submission** | A program sent to solve a problem. Codeforces runs tests and reports a verdict, such as accepted or wrong answer. Some rounds run more tests after time runs out. |
| **Hack** | In rounds that allow it, a contestant can challenge another solution with a test case. A successful challenge can invalidate that solution and affect scores. |
| **Replay** | Play a past contest on a timeline. The app uses the latest verdicts Codeforces provides for those submissions. |

## Freeze and reveal

Turn on **Freeze standings** to hide results from the last part of the contest in your view. The scoreboard marks pending results so you can see activity without seeing the outcome. At the end, reveal results one problem at a time, starting from the bottom of the standings. You can step through, let the reveal run automatically, or unfreeze immediately. An early reveal during judging shows provisional results.

Use **Share setup** in the live or replay viewer to copy a link with your settings. See [Freeze and reveal](docs/adr/0002-freeze-and-reveal.md) and [Hacks](docs/adr/0001-hacks.md) for scoring and implementation details.

## Run locally

From the repository root, with Node.js 24 and pnpm:

```sh
cd frontend
pnpm install
pnpm dev
```

The app runs at [localhost:3000](http://localhost:3000). See the [development and deployment guide](docs/development.md) for Codeforces credentials, tests, and hosting.

- [Go backend](docs/development.md#live-streaming-backend) streams live updates using [Live v3](docs/development.md#live-v3-engine) by default, with direct Codeforces polling available as an option.
- [Private admin](docs/development.md#automatic-collection-admin) can start collecting public contests before viewers arrive.
- [Monitoring](monitoring/README.md) covers backend metrics and Grafana.
