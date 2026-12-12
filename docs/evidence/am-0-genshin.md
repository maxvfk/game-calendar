# AM-0 · Genshin 7.2 · 2026-12-12 UTC

After [the review](https://github.com/maxvfk/game-calendar/pull/214#issuecomment-7659444927),
main cf971d8 (including refresh a25525c), open PRs and Pages generated
20:58:28.619 still lacked all three winners. Rechecked the KQM mirrors
of publisher notices at 21:08 UTC against the snapshot. No superseding
schedule found in the current index.

| Notice and cutoff | Start day | Asia UTC | Europe UTC | America UTC |
|---|---|---|---|---|
| [21974](https://github.com/KQM-git/GINews/blob/master/archive/21974.md) Sacred Spirit Chronicle purchase | Nov 4 | Dec 13 18:59 | Dec 14 01:59 | Dec 14 07:59 |
| 21974 missions and rewards | Nov 4 | Dec 13 19:59 | Dec 14 02:59 | Dec 14 08:59 |
| [21168](https://github.com/KQM-git/GINews/blob/master/archive/21168.md) Stygian Onslaught | Nov 11 | Dec 14 19:59 | Dec 15 02:59 | Dec 15 08:59 |
| [21982](https://github.com/KQM-git/GINews/blob/master/archive/21982.md) Epitome Invocation | Nov 24 | Dec 15 06:59 | Dec 15 13:59 | Dec 15 19:59 |

All dates in 2026. [22014](https://github.com/KQM-git/GINews/blob/master/archive/22014.md)
anchors the update day. As with Moontrace, one Battle Pass card states
the 02:59 server purchase cutoff in the summary and counts down to 03:59.
Disturbance Outbreak ended Nov 21 at 03:59 server time everywhere and
was excluded. Both five-star weapons share one 14:59 server cutoff.

Local build 336 → 339 unique winners, two existing conflicts. Checked
each event end at −1/0/+1 ms in all regions. **Pending publication.**
Operator to recheck before merge, drop any fully expired rescue and verify
each ID and regional end in [Pages](https://maxvfk.github.io/game-calendar/data/events.v1.json)
after deployment. Changed headings and weapon pairs remain parser gaps.
