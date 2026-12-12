# AM-0 · HSR Lightward · 2026-12-12 UTC

After [the review](https://github.com/maxvfk/game-calendar/pull/214#issuecomment-7659444927),
main cf971d8 (including refresh a25525c), open PRs and Pages generated
20:58:28.619 still lacked all four winners. At 21:08 UTC the current KQM
mirrors of the publisher notices agreed with [the 4.6 replay](hsr-46-lightward-feed-replay-2026-10-28.json)
and the 4.7 snapshot. No superseding schedule found in the current index.

| Notice and phase | Start day | Asia UTC | Europe UTC | America UTC |
|---|---|---|---|---|
| [1437](https://github.com/KQM-git/HSRNews/blob/master/archive/1437.md) Survival of the Fittest | Nov 2 | Dec 13 19:59 | Dec 14 02:59 | Dec 14 08:59 |
| [1457](https://github.com/KQM-git/HSRNews/blob/master/archive/1457.md) Navigator's Netherveil | Nov 16 | Dec 27 19:59 | Dec 28 02:59 | Dec 28 08:59 |
| 1457 Fiction Made Truth | Nov 30 | Jan 10 19:59 | Jan 11 02:59 | Jan 11 08:59 |
| 1457 Echo of Darkness | Dec 14 | Jan 24 19:59 | Jan 25 02:59 | Jan 25 08:59 |

Starts are 2026 server days. January is 2027. Each explicit window runs
from 04:00 to 03:59 server time. No cadence extrapolation. Local build
336 → 340 unique winners, two existing conflicts. Checked each regional
expiry at −1/0/+1 ms and matched 1437 to its saved winner including
`hsr:memory-of-chaos-survival-of-the-fittest:2026-11-02` for progress.
The [first deployment](https://github.com/maxvfk/game-calendar/actions/runs/40603821063)
has no retained feed artifact or exact parser clock in logs. Historical
firstSeenAt is unknown. Use the review time for the reviewed observation.
The fixed C0 replay clock is synthetic.

**Pending publication.** Operator to recheck before merge, drop any fully
expired rescue and verify each ID and regional end in [Pages](https://maxvfk.github.io/game-calendar/data/events.v1.json)
after deployment. Rolling notice loss and partial 4.7 parsing remain open.
