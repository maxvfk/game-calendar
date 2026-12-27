import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyStaleIssue,
  collectConfirmations,
  type LivenessReport,
  livenessReport,
  type OpenIssue,
  planStaleIssue,
  staleIdsFromBody,
  staleIssueBody,
  type StaleIssueAction,
  type StaleIssueClient,
  unconfirmedSources,
  unknownSources,
  type SourceConfirmation,
} from "../src/ingest/liveness.ts";
import { hashBody, SnapshotStore, type SnapshotMeta } from "../src/ingest/snapshots.ts";
import { resolvePosixTool } from "./helpers/posix-tools.ts";
import { STALE_AFTER_MS, type SourceHealth } from "../src/shared/feed.ts";
import { acceptedSnapshotIds, heartbeatVerdict } from "../scripts/publication-liveness.ts";

const NOW = Date.parse("2026-11-24T18:00:00.000Z");
const HOUR = 3_600_000;
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toISOString();
const source = (sourceId: string, lastConfirmedAt: string | null): SourceConfirmation => ({
  sourceId, lastConfirmedAt, failingSince: null, firstSeenAt: null, lastStatus: 200, consecutiveFailures: 0,
  requestOnRecord: true,
});
const stale = (ids: string[]) => unconfirmedSources(ids.map((id) => source(id, at(100))), NOW);
const unknown = (ids: string[]) => ids.map((id) => source(id, null));
/**
 * A report over `staleIds` (100 h old), `unknownIds` (no record) and, confirmed two
 * hours ago, every other id in `scheduled`. An id in none of them left the schedule.
 */
const report = (
  staleIds: string[],
  unknownIds: string[] = [],
  scheduled: string[] = ["a", "b", "c"],
): LivenessReport => livenessReport([
  ...staleIds.map((id) => source(id, at(100))),
  ...unknown(unknownIds),
  ...scheduled.filter((id) => !staleIds.includes(id) && !unknownIds.includes(id)).map((id) => source(id, at(2))),
], NOW);
const bodyOf = (action: StaleIssueAction) => (action as { body: string }).body;

describe("per-source liveness", () => {
  test("flags only sources past 48h; no record is unknown, not stale", () => {
    const confirmations = [
      source("b-old", at(240)),
      source("a-fresh", at(2)),
      source("c-edge", new Date(NOW - STALE_AFTER_MS).toISOString()),
      source("d-never", null),
      source("e-just-past", new Date(NOW - STALE_AFTER_MS - 1).toISOString()),
    ];
    const flagged = unconfirmedSources(confirmations, NOW);
    expect(flagged.map((s) => s.sourceId)).toEqual(["b-old", "e-just-past"]);
    expect(flagged[0]!.ageMs).toBe(240 * HOUR);
    expect(unknownSources(confirmations).map((s) => s.sourceId)).toEqual(["d-never"]);
  });

  describe("confirmations from the snapshot store", () => {
    let root: string;
    beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "liveness-")); });
    afterEach(async () => { await rm(root, { recursive: true, force: true }); });

    const meta = (sourceId: string, lastConfirmedAt: string | null, contentChangedAt = at(500)) => Bun.write(
      join(root, `${sourceId}.meta.json`),
      JSON.stringify({
        sourceId, url: "https://example.test/", contentHash: "x", bytes: 1, etag: null,
        lastModified: null, contentChangedAt, lastConfirmedAt, eventCount: 1,
      }),
    );
    const state = (sourceId: string, lastConfirmedAt: string | null, consecutiveFailures: number) => Bun.write(
      join(root, `${sourceId}.state.json`),
      JSON.stringify({ sourceId, lastCheckedAt: at(1), lastConfirmedAt, lastStatus: 503, consecutiveFailures }),
    );

    test("a cache miss is unknown, never stale: the committed meta still counts", async () => {
      await meta("cache-miss", at(3));
      const [confirmation] = await collectConfirmations(new SnapshotStore(root), ["cache-miss"], NOW);
      expect(confirmation).toEqual({
        sourceId: "cache-miss", lastConfirmedAt: at(3), failingSince: null, firstSeenAt: null,
        lastStatus: null, consecutiveFailures: null, requestOnRecord: false,
      });
      expect(unconfirmedSources([confirmation!], NOW)).toEqual([]);
    });

    test("takes the newest of meta and state, and the streak from state", async () => {
      await meta("state-newer", at(100));
      await state("state-newer", at(5), 0);
      await meta("meta-newer", at(4));
      await state("meta-newer", at(80), 7);
      await meta("legacy-meta", null, at(6));
      const byId = Object.fromEntries((await collectConfirmations(
        new SnapshotStore(root), ["state-newer", "meta-newer", "legacy-meta"], NOW,
      )).map((c) => [c.sourceId, c]));
      expect(byId["state-newer"]!.lastConfirmedAt).toBe(at(5));
      expect(byId["meta-newer"]!.lastConfirmedAt).toBe(at(4));
      expect(byId["meta-newer"]!.consecutiveFailures).toBe(7);
      // contentChangedAt is itself a confirmed fetch.
      expect(byId["legacy-meta"]!.lastConfirmedAt).toBe(at(6));
    });

    test("an unparseable date is skipped, not compared: valid older dates still count", async () => {
      // Valid JSON, empty lastConfirmedAt. Compared as NaN it used to discard both
      // valid dates, so the source was neither stale nor unknown and the issue closed.
      await meta("blank", "", at(96));
      await state("blank", at(96), 4);
      const confirmations = await collectConfirmations(new SnapshotStore(root), ["blank"], NOW);
      expect(confirmations[0]!.lastConfirmedAt).toBe(at(96));
      const open = { number: 7, body: staleIssueBody(stale(["blank"]), [], NOW - HOUR) };
      expect(planStaleIssue(open, livenessReport(confirmations, NOW), NOW))
        .toMatchObject({ kind: "update", comment: null });
    });

    test("a date from the future is discarded before it can outvote a real one", async () => {
      // A real confirmation four days old in the state; a mistaken one a week ahead
      // in the meta. Chosen as "newest", the future date read as a recovery.
      await meta("future", at(-7 * 24), at(-7 * 24));
      await state("future", at(96), 4);
      const confirmations = await collectConfirmations(new SnapshotStore(root), ["future"], NOW);
      expect(confirmations[0]!.lastConfirmedAt).toBe(at(96));
      const open = { number: 7, body: staleIssueBody(stale(["future"]), [], NOW - HOUR) };
      expect(planStaleIssue(open, livenessReport(confirmations, NOW), NOW))
        .toMatchObject({ kind: "update", comment: null });
    });

    test("with only a future date, the age is unknown and an open alert stays open", async () => {
      await meta("only-future", at(-24), at(-24));
      const confirmations = await collectConfirmations(new SnapshotStore(root), ["only-future"], NOW);
      expect(confirmations[0]!.lastConfirmedAt).toBeNull();
      const report = livenessReport(confirmations, NOW);
      expect(report.confirmed).toEqual([]);
      const open = { number: 7, body: staleIssueBody(stale(["only-future"]), [], NOW - HOUR) };
      const action = planStaleIssue(open, report, NOW);
      expect(action).toMatchObject({ kind: "update", comment: null });
      expect(staleIdsFromBody(bodyOf(action))).toEqual(["only-future"]);
    });

    test("with no valid date at all, the age is unknown and an open alert stays open", async () => {
      await meta("garbled", "not a date", "also not a date");
      const confirmations = await collectConfirmations(new SnapshotStore(root), ["garbled"], NOW);
      expect(confirmations[0]!.lastConfirmedAt).toBeNull();
      const open = { number: 7, body: staleIssueBody(stale(["garbled"]), [], NOW - HOUR) };
      const action = planStaleIssue(open, livenessReport(confirmations, NOW), NOW);
      expect(action).toMatchObject({ kind: "update", comment: null });
      expect(staleIdsFromBody(bodyOf(action))).toEqual(["garbled"]);
    });

    test("a source added minutes ago, with no meta and no cache, does not open the alert", async () => {
      const confirmations = await collectConfirmations(new SnapshotStore(root), ["brand-new"], NOW);
      expect(confirmations).toEqual([{
        sourceId: "brand-new", lastConfirmedAt: null, failingSince: null, firstSeenAt: null,
        lastStatus: null, consecutiveFailures: null, requestOnRecord: false,
      }]);
      expect(planStaleIssue(null, livenessReport(confirmations, NOW), NOW)).toEqual({ kind: "none" });
    });

    test("a new source that has only ever failed reaches the alert after 48 hours", async () => {
      // Seven 503s, twelve hours apart, through the real bookkeeping. It was never
      // confirmed, so only the start of the streak can age it.
      const store = new SnapshotStore(root);
      const start = NOW - 72 * HOUR;
      await store.recordCheck("new-and-failing", { at: new Date(start).toISOString(), status: 503, ok: false });
      const first = await collectConfirmations(store, ["new-and-failing"], start);
      expect(first[0]).toMatchObject({ lastConfirmedAt: null, failingSince: new Date(start).toISOString() });
      expect(planStaleIssue(null, livenessReport(first, start), start)).toEqual({ kind: "none" });

      for (let i = 1; i <= 6; i++) {
        await store.recordCheck("new-and-failing", {
          at: new Date(start + i * 12 * HOUR).toISOString(), status: 503, ok: false,
        });
      }
      const later = await collectConfirmations(store, ["new-and-failing"], NOW);
      expect(later[0]).toMatchObject({
        lastConfirmedAt: null, failingSince: new Date(start).toISOString(), consecutiveFailures: 7,
      });
      const action = planStaleIssue(null, livenessReport(later, NOW), NOW);
      expect(action.kind).toBe("open");
      expect(bodyOf(action)).toContain(
        `| \`new-and-failing\` | never; failing since ${new Date(start).toISOString()} | 3 d 0 h | 503 | 7 |`,
      );

      // One success ends the streak.
      await store.recordCheck("new-and-failing", { at: new Date(NOW).toISOString(), status: 200, ok: true });
      expect((await store.readState("new-and-failing")).failingSince).toBeNull();
    });

    test("a cache miss restarts the streak but recovers nothing; only a confirmation closes", async () => {
      // Seven 503s over 72 hours open the issue.
      const store = new SnapshotStore(root);
      const start = NOW - 72 * HOUR;
      for (let i = 0; i <= 6; i++) {
        await store.recordCheck("never-ok", { at: new Date(start + i * 12 * HOUR).toISOString(), status: 503, ok: false });
      }
      const opened = planStaleIssue(null, livenessReport(await collectConfirmations(store, ["never-ok"], NOW), NOW), NOW);
      expect(opened.kind).toBe("open");
      const issue = { number: 9, body: bodyOf(opened) };

      // Next cycle: the Actions cache missed, and the source failed again. Its new
      // streak is minutes old, so it is not stale, but nothing was confirmed.
      const missRoot = await mkdtemp(join(tmpdir(), "liveness-miss-"));
      try {
        const missed = new SnapshotStore(missRoot);
        const next = NOW + 12 * HOUR;
        await missed.recordCheck("never-ok", { at: new Date(next).toISOString(), status: 503, ok: false });
        const afterMiss = planStaleIssue(issue, livenessReport(await collectConfirmations(missed, ["never-ok"], next), next), next);
        expect(afterMiss).toMatchObject({ kind: "update", number: 9, comment: null });
        expect(staleIdsFromBody(bodyOf(afterMiss))).toEqual(["never-ok"]);

        // A real confirmation is what recovers it.
        const later = next + 12 * HOUR;
        await missed.recordCheck("never-ok", { at: new Date(later).toISOString(), status: 200, ok: true });
        const closed = planStaleIssue(
          { number: 9, body: bodyOf(afterMiss) },
          livenessReport(await collectConfirmations(missed, ["never-ok"], later), later),
          later,
        );
        expect(closed).toMatchObject({ kind: "close", number: 9 });
        expect((closed as { comment: string }).comment).toContain("Recovered with a confirmed fetch: `never-ok`.");
      } finally {
        await rm(missRoot, { recursive: true, force: true });
      }
    });

    test("a corrupt failingSince restarts the streak instead of being carried forever", async () => {
      await Bun.write(join(root, "corrupt.state.json"), JSON.stringify({
        sourceId: "corrupt", lastCheckedAt: at(84), lastConfirmedAt: null, lastStatus: 503,
        consecutiveFailures: 1, failingSince: "", firstSeenAt: "",
      }));
      const store = new SnapshotStore(root);
      const start = NOW - 72 * HOUR;
      for (let i = 0; i <= 6; i++) {
        await store.recordCheck("corrupt", { at: new Date(start + i * 12 * HOUR).toISOString(), status: 503, ok: false });
      }
      const state = await store.readState("corrupt");
      expect(state).toMatchObject({
        consecutiveFailures: 8,
        failingSince: new Date(start).toISOString(),
        firstSeenAt: new Date(start).toISOString(),
      });
      const action = planStaleIssue(null, livenessReport(await collectConfirmations(store, ["corrupt"], NOW), NOW), NOW);
      expect(action.kind).toBe("open");
    });

    test("a future firstSeenAt or failingSince restarts the clock instead of freezing it", async () => {
      // A cached first sighting a week ahead used to survive every write, and was
      // discarded on every read, so the 48-hour count never began.
      await Bun.write(join(root, "ahead.state.json"), JSON.stringify({
        sourceId: "ahead", lastCheckedAt: null, lastConfirmedAt: null, lastStatus: null,
        consecutiveFailures: 0, firstSeenAt: at(-7 * 24),
      }));
      const store = new SnapshotStore(root);
      const start = NOW - 72 * HOUR;
      await store.recordSeen("ahead", new Date(start).toISOString());
      expect((await store.readState("ahead")).firstSeenAt).toBe(new Date(start).toISOString());
      const plan = async (when: number) =>
        planStaleIssue(null, livenessReport(await collectConfirmations(store, ["ahead"], when), when), when);
      expect(await plan(start + 48 * HOUR)).toEqual({ kind: "none" });
      expect((await plan(start + 48 * HOUR + 1)).kind).toBe("open");

      // The same for a failure streak dated in the future.
      await Bun.write(join(root, "streak.state.json"), JSON.stringify({
        sourceId: "streak", lastCheckedAt: at(80), lastConfirmedAt: null, lastStatus: 503,
        consecutiveFailures: 2, failingSince: at(-7 * 24), firstSeenAt: at(-7 * 24),
      }));
      await store.recordCheck("streak", { at: new Date(start).toISOString(), status: 503, ok: false });
      expect(await store.readState("streak")).toMatchObject({
        consecutiveFailures: 3,
        failingSince: new Date(start).toISOString(),
        firstSeenAt: new Date(start).toISOString(),
      });
    });

    test("the table says what the state shows: no request on record, or no HTTP response", async () => {
      // Cache lost, then this cycle's first sighting: the committed meta proves an
      // earlier request, so the row must not claim the source was never asked.
      await meta("cache-lost", at(100), at(100));
      const store = new SnapshotStore(root);
      await store.recordSeen("cache-lost", at(1));
      // Seven attempts that never got an HTTP response.
      for (let i = 0; i <= 6; i++) {
        await store.recordCheck("no-response", { at: at(72 - i * 12), status: null, ok: false });
      }
      const body = bodyOf(planStaleIssue(
        null, livenessReport(await collectConfirmations(store, ["cache-lost", "no-response"], NOW), NOW), NOW,
      ));
      expect(body).toContain(
        `| \`cache-lost\` | ${at(100)} | 4 d 4 h | no request on record | no request on record |`,
      );
      expect(body).toContain(`| \`no-response\` | never; failing since ${at(72)} | 3 d 0 h | no HTTP response | 7 |`);
      expect(body).not.toContain("no request yet");
      expect(body).not.toContain("| unknown |");
    });

    test("every source failing for days, with old confirmations, opens the issue", async () => {
      // The outage the issue exists for: the runner exits 1 on such a cycle, and
      // refresh.yml still runs this step because the cycle completed.
      for (const id of ["a", "b", "c"]) {
        await meta(id, at(60));
        await state(id, at(60), 5);
      }
      const confirmations = await collectConfirmations(new SnapshotStore(root), ["a", "b", "c"], NOW);
      const action = planStaleIssue(null, livenessReport(confirmations, NOW), NOW);
      expect(action.kind).toBe("open");
      expect(staleIdsFromBody(bodyOf(action))).toEqual(["a", "b", "c"]);
      expect(bodyOf(action)).toContain("| `a` | " + at(60) + " | 2 d 12 h | 503 | 5 |");
    });
  });
});

describe("the single stale-source issue", () => {
  test("nothing stale and no issue: nothing to do", () => {
    expect(planStaleIssue(null, report([]), NOW)).toEqual({ kind: "none" });
  });

  test("opens with a body that records which sources are stale", () => {
    const action = planStaleIssue(null, report(["endfield-wikigg-echoes"]), NOW);
    expect(action.kind).toBe("open");
    expect(staleIdsFromBody(bodyOf(action))).toEqual(["endfield-wikigg-echoes"]);
    expect(bodyOf(action)).toContain("| `endfield-wikigg-echoes` | " + at(100) + " | 4 d 4 h | 200 | 0 |");
  });

  test("an unchanged set updates the body silently; a changed set comments", () => {
    const open = { number: 7, body: staleIssueBody(stale(["a", "b"]), [], NOW - HOUR) };
    expect(planStaleIssue(open, report(["a", "b"]), NOW)).toMatchObject({ kind: "update", number: 7, comment: null });
    expect(planStaleIssue(open, report(["b", "c"]), NOW)).toMatchObject({
      kind: "update", number: 7, comment: "Now stale: `c`. Recovered with a confirmed fetch: `a`.",
    });
  });

  test("closes once every source recovers, claiming only what was checked", () => {
    const open = { number: 7, body: staleIssueBody(stale(["a"]), [], NOW) };
    const action = planStaleIssue(open, report([]), NOW);
    expect(action).toMatchObject({ kind: "close", number: 7 });
    const comment = (action as { comment: string }).comment;
    expect(comment).toStartWith("No monitored scheduled source is past 48 hours without a confirmed fetch");
    expect(comment).toContain("Recovered with a confirmed fetch: `a`.");
    expect(comment).not.toContain("Every scheduled source");
  });

  test("a close names sources still unjudged instead of vouching for them", () => {
    const open = { number: 7, body: staleIssueBody(stale(["a"]), [], NOW) };
    const comment = (planStaleIssue(open, report([], ["b"]), NOW) as { comment: string }).comment;
    expect(comment).toContain("Recovered with a confirmed fetch: `a`.");
    expect(comment).toContain("Not confirmed yet, under 48 hours or age unknown: `b`.");
  });

  test("a source taken off the schedule is no longer monitored, not recovered", () => {
    // The `endfield-wikigg-echoes` case: retired while another source stays stale.
    const open = { number: 7, body: staleIssueBody(stale(["a", "retired"]), [], NOW - HOUR) };
    expect(planStaleIssue(open, report(["a"], [], ["a", "b"]), NOW)).toMatchObject({
      kind: "update", comment: "No longer monitored (left the schedule): `retired`.",
    });
    const onlyRetired = { number: 8, body: staleIssueBody(stale(["retired"]), [], NOW - HOUR) };
    const close = planStaleIssue(onlyRetired, report([], [], ["a", "b"]), NOW) as { kind: string; comment: string };
    expect(close.kind).toBe("close");
    expect(close.comment).toContain("No longer monitored (left the schedule): `retired`.");
    expect(close.comment).not.toContain("Recovered");
  });

  test("a listed source whose age became unknown is not declared recovered", () => {
    const open = { number: 7, body: staleIssueBody(stale(["a", "b"]), [], NOW - HOUR) };
    const onlyUnknown = planStaleIssue(open, report([], ["a"]), NOW);
    expect(onlyUnknown).toMatchObject({ kind: "update", number: 7, comment: "Recovered with a confirmed fetch: `b`." });
    expect(staleIdsFromBody(bodyOf(onlyUnknown))).toEqual(["a"]);
    expect(bodyOf(onlyUnknown)).toContain("| `a` | no record in this run | not confirmed since | 200 | 0 |");
    // Still listed, still unknown: silent; and nothing closes on unknown alone.
    const next = { number: 7, body: bodyOf(onlyUnknown) };
    expect(planStaleIssue(next, report([], ["a"]), NOW)).toMatchObject({ kind: "update", comment: null });
    // An unknown source that was never listed is not added.
    expect(planStaleIssue(null, report([], ["z"]), NOW)).toEqual({ kind: "none" });
  });

  test("an open issue without a marker is treated as listing nothing", () => {
    expect(staleIdsFromBody("edited by hand")).toBeNull();
    expect(planStaleIssue({ number: 3, body: "edited by hand" }, report(["a"]), NOW))
      .toMatchObject({ kind: "update", comment: "Now stale: `a`." });
  });

  test("a failed comment leaves the transition unhandled, so the next run comments again", () => {
    // A fake GitHub holding one issue; `comment` can be made to fail.
    const issue: OpenIssue = { number: 7, body: staleIssueBody(stale(["a"]), [], NOW - HOUR) };
    const comments: string[] = [];
    let failComment = true;
    const client: StaleIssueClient = {
      create: () => { throw new Error("not expected"); },
      edit: (_n, body) => { issue.body = body; },
      comment: (_n, body) => {
        if (failComment) throw new Error("GitHub 502");
        comments.push(body);
      },
      close: () => { throw new Error("not expected"); },
    };
    const run = (): StaleIssueAction => planStaleIssue({ ...issue }, report(["a", "b"]), NOW);

    expect(() => applyStaleIssue(run(), client)).toThrow("GitHub 502");
    expect(staleIdsFromBody(issue.body)).toEqual(["a"]);

    failComment = false;
    expect(applyStaleIssue(run(), client)).toBe("updated #7 with a comment");
    expect(comments).toEqual(["Now stale: `b`."]);
    expect(staleIdsFromBody(issue.body)).toEqual(["a", "b"]);
    expect(applyStaleIssue(run(), client)).toBe("updated #7");
    expect(comments).toHaveLength(1);
  });
});

describe("dead-man heartbeat verdict", () => {
  // Combines accepted snapshot rows from the built feed with the raw snapshot
  // records: committed meta plus cached state whose contentHash matches meta.
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "heartbeat-")); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  const scheduled = ["genshin-kqm-ginews", "zzz-zenlessgg-banners", "endfield-wikigg-echoes"];
  const acceptedRow = (
    sourceId: string,
    overrides: Partial<SourceHealth> = {},
  ): SourceHealth => ({
    sourceId,
    game: "zzz",
    url: "https://example.test/",
    lastSuccessAt: at(2),
    lastConfirmedAt: at(2),
    contentChangedAt: at(500),
    eventCount: 1,
    parsedCount: 1,
    statesNoEvents: false,
    ...overrides,
  });
  const acceptedAll = scheduled.map((id) => acceptedRow(id));

  /** A stored snapshot: metadata and, unless `body` is false, the body the builder needs. */
  const meta = async (
    dir: string,
    sourceId: string,
    contentChangedAt: string,
    lastConfirmedAt: string | null,
    body: boolean | string = true,
    contentHash?: string,
  ) => {
    const html = typeof body === "string" ? body : "<html></html>";
    const resolvedHash = contentHash ?? hashBody(html);
    await Bun.write(
      join(dir, `${sourceId}.meta.json`),
      JSON.stringify({
        sourceId, url: "https://example.test/", contentHash: resolvedHash, bytes: html.length, etag: null,
        lastModified: null, contentChangedAt, lastConfirmedAt, eventCount: 1,
      }),
    );
    if (body !== false) await Bun.write(join(dir, `${sourceId}.html`), html);
  };

  test("pings only while an accepted scheduled snapshot was confirmed within 30 hours", async () => {
    await meta(root, "genshin-kqm-ginews", at(500), at(2));
    expect((await heartbeatVerdict(new SnapshotStore(root), scheduled, NOW, acceptedAll)).current).toBe(true);
    await meta(root, "genshin-kqm-ginews", at(500), at(31));
    expect((await heartbeatVerdict(new SnapshotStore(root), scheduled, NOW, acceptedAll)).current).toBe(false);
  });

  test("a real HTTP 304 survives a content-change date in the future", async () => {
    // The feed builder folds these into one row, where the future date displaced
    // the confirmation; the records keep both, and the future one is discarded.
    await meta(root, "zzz-zenlessgg-banners", at(-7 * 24), null);
    await new SnapshotStore(root).recordCheck("zzz-zenlessgg-banners", { at: at(2), status: 304, ok: true });
    const verdict = await heartbeatVerdict(new SnapshotStore(root), scheduled, NOW, acceptedAll);
    expect(verdict).toMatchObject({ current: true });
    expect(verdict.message).toContain(at(2));
  });

  test("a future date alone is not evidence of life; another fresh source still is", async () => {
    await meta(root, "zzz-zenlessgg-banners", at(-7 * 24), at(-7 * 24));
    expect((await heartbeatVerdict(new SnapshotStore(root), scheduled, NOW, acceptedAll)).current).toBe(false);
    await meta(root, "genshin-kqm-ginews", at(500), at(2));
    expect((await heartbeatVerdict(new SnapshotStore(root), scheduled, NOW, acceptedAll)).current).toBe(true);
  });

  test("fresh records beside a missing body published nothing fresh", async () => {
    // The builder reads a snapshot only through SnapshotStore.read, which needs the
    // body; without it the source falls back to a fixture, so the fresh dates in its
    // metadata and state never reached the feed.
    await meta(root, "genshin-kqm-ginews", at(500), at(2), false);
    await new SnapshotStore(root).recordCheck("genshin-kqm-ginews", { at: at(1), status: 304, ok: true });
    expect((await heartbeatVerdict(new SnapshotStore(root), scheduled, NOW, acceptedAll)).current).toBe(false);
    await Bun.write(join(root, "genshin-kqm-ginews.html"), "<html></html>");
    expect((await heartbeatVerdict(new SnapshotStore(root), scheduled, NOW, acceptedAll)).current).toBe(true);
  });

  test("only scheduled sources accepted by this build count; 0-event accepted sources stay eligible", async () => {
    // A fresh snapshot on disk that the builder skipped (absent from feed) or
    // rejected (null lastSuccessAt / parsedCount), or a fixture fallback (null
    // lastConfirmedAt), cannot keep the heartbeat going.
    await meta(root, "endfield-wikigg-echoes", at(500), at(2));
    await meta(root, "not-scheduled", at(500), at(1));

    // Absent from feed (e.g. Echoes skipped with no active/upcoming season).
    expect((await heartbeatVerdict(new SnapshotStore(root), scheduled, NOW, [])).current).toBe(false);
    // Rejected by builder (e.g. Echoes stale season URL, parse error, or out of window).
    expect((await heartbeatVerdict(
      new SnapshotStore(root),
      scheduled,
      NOW,
      [acceptedRow("endfield-wikigg-echoes", { lastSuccessAt: null, lastConfirmedAt: null, parsedCount: null, eventCount: 0 })],
    )).current).toBe(false);
    // Fixture fallback (lastConfirmedAt is null).
    expect((await heartbeatVerdict(
      new SnapshotStore(root),
      scheduled,
      NOW,
      [acceptedRow("endfield-wikigg-echoes", { lastConfirmedAt: null })],
    )).current).toBe(false);
    // Non-scheduled / reviewed row.
    expect(acceptedSnapshotIds([acceptedRow("not-scheduled"), acceptedRow("reviewed-zzz")], scheduled)).toEqual([]);
    expect((await heartbeatVerdict(new SnapshotStore(root), [], NOW, acceptedAll)).current).toBe(false);

    // Validly accepted snapshot with zero active events: either statesNoEvents
    // (parsedCount: 0) or all events ended (parsedCount > 0, eventCount: 0).
    expect((await heartbeatVerdict(
      new SnapshotStore(root),
      scheduled,
      NOW,
      [acceptedRow("endfield-wikigg-echoes", { eventCount: 0, parsedCount: 0, statesNoEvents: true })],
    )).current).toBe(true);
    expect((await heartbeatVerdict(
      new SnapshotStore(root),
      scheduled,
      NOW,
      [acceptedRow("endfield-wikigg-echoes", { eventCount: 0, parsedCount: 4, statesNoEvents: false })],
    )).current).toBe(true);
  });

  test("cached state only counts for heartbeat when its contentHash matches the published snapshot", async () => {
    const store = new SnapshotStore(root);
    const oldBody = "<html>old-bytes</html>";
    const oldHash = hashBody(oldBody);
    // Published snapshot is 96h old with intact body matching oldHash.
    await meta(root, "zzz-zenlessgg-banners", at(96), at(96), oldBody, oldHash);
    // Actions cache carries a 2h-old HTTP 200 confirmation for DIFFERENT bytes (unpushed refresh).
    await Bun.write(join(root, "zzz-zenlessgg-banners.state.json"), JSON.stringify({
      sourceId: "zzz-zenlessgg-banners",
      lastCheckedAt: at(2),
      lastConfirmedAt: at(2),
      lastConfirmedContentHash: "new-unpushed-bytes",
      lastStatus: 200,
      consecutiveFailures: 0,
    }));
    expect((await heartbeatVerdict(store, scheduled, NOW, acceptedAll)).current).toBe(false);

    // Legacy state format (no lastConfirmedContentHash): cannot prove match, falls back to meta.
    await Bun.write(join(root, "zzz-zenlessgg-banners.state.json"), JSON.stringify({
      sourceId: "zzz-zenlessgg-banners",
      lastCheckedAt: at(2),
      lastConfirmedAt: at(2),
      lastStatus: 304,
      consecutiveFailures: 0,
    }));
    expect((await heartbeatVerdict(store, scheduled, NOW, acceptedAll)).current).toBe(false);
    // With fresh published metadata, legacy state still falls back to that metadata.
    await meta(root, "zzz-zenlessgg-banners", at(96), at(2), oldBody, oldHash);
    expect((await heartbeatVerdict(store, scheduled, NOW, acceptedAll)).current).toBe(true);

    // Matching hash in cached state (e.g. 304 confirmation, preserved across a later failure) counts.
    await meta(root, "zzz-zenlessgg-banners", at(96), at(96), oldBody, oldHash);
    await store.recordCheck("zzz-zenlessgg-banners", { at: at(2), status: 304, ok: true });
    await store.recordCheck("zzz-zenlessgg-banners", { at: at(1), status: 503, ok: false });
    // Restore old meta so only cached state has the 2h-old confirmation.
    await meta(root, "zzz-zenlessgg-banners", at(96), at(96), oldBody, oldHash);
    expect((await heartbeatVerdict(store, scheduled, NOW, acceptedAll)).current).toBe(true);
  });

  test("partially written snapshot whose body bytes disagree with meta.contentHash cannot vouch for freshness", async () => {
    const store = new SnapshotStore(root);
    // Simulate a crash between writing body and metadata in SnapshotStore.save:
    // on-disk body has new bytes, while meta and fresh cached state still reference an older hash.
    const olderHash = hashBody("<html>older-version</html>");
    await meta(root, "zzz-zenlessgg-banners", at(96), at(2), "<html>newer-version</html>", olderHash);
    await Bun.write(join(root, "zzz-zenlessgg-banners.state.json"), JSON.stringify({
      sourceId: "zzz-zenlessgg-banners",
      lastCheckedAt: at(2),
      lastConfirmedAt: at(2),
      lastConfirmedContentHash: olderHash,
      lastStatus: 304,
      consecutiveFailures: 0,
    }));
    expect((await heartbeatVerdict(store, scheduled, NOW, acceptedAll)).current).toBe(false);

    // Another intact, freshly confirmed scheduled source still permits the heartbeat.
    await meta(root, "genshin-kqm-ginews", at(500), at(2), "<html>intact-genshin</html>");
    expect((await heartbeatVerdict(store, scheduled, NOW, acceptedAll)).current).toBe(true);
  });

  test("the real entrypoint writes the verdict the pages job reads", async () => {
    // End to end through the script the build job runs, on the real clock: a 304
    // two hours ago with a future content-change date pings; a future date alone does not.
    const writeFeed = async (dir: string, sources: SourceHealth[]) => {
      const feedPath = join(dir, "events.v1.json");
      await Bun.write(feedPath, JSON.stringify({ sources }));
      return feedPath;
    };
    const run = async (dir: string, feedPath: string, how: { flag?: string; env?: string } = { flag: join(dir, "snapshots") }) => {
      const output = join(dir, `github-output-${Math.random().toString(36).slice(2)}`);
      const env: Record<string, string | undefined> = { ...process.env, GITHUB_OUTPUT: output };
      delete env["SNAPSHOT_DIR"];
      if (how.env !== undefined) env["SNAPSHOT_DIR"] = how.env;
      const result = Bun.spawnSync(
        [
          process.execPath,
          "scripts/publication-liveness.ts",
          "--feed",
          feedPath,
          ...(how.flag === undefined ? [] : ["--snapshots", how.flag]),
        ],
        { env, stdout: "pipe", stderr: "pipe" },
      );
      expect(result.exitCode).toBe(0);
      return (await Bun.file(output).text()).trim();
    };
    const hoursAgo = (h: number) => new Date(Date.now() - h * HOUR).toISOString();

    const fresh = join(root, "fresh");
    await meta(join(fresh, "snapshots"), "zzz-zenlessgg-banners", hoursAgo(-7 * 24), null);
    await new SnapshotStore(join(fresh, "snapshots"))
      .recordCheck("zzz-zenlessgg-banners", { at: hoursAgo(2), status: 304, ok: true });
    const freshFeed = await writeFeed(fresh, [acceptedRow("zzz-zenlessgg-banners")]);
    expect(await run(fresh, freshFeed)).toBe("current=true");

    const future = join(root, "future");
    await meta(join(future, "snapshots"), "zzz-zenlessgg-banners", hoursAgo(-7 * 24), hoursAgo(-7 * 24));
    const futureFeed = await writeFeed(future, [acceptedRow("zzz-zenlessgg-banners")]);
    expect(await run(future, futureFeed)).toBe("current=false");

    // Fresh metadata and state, but no body: the builder published a fixture instead.
    const bodiless = join(root, "bodiless");
    await meta(join(bodiless, "snapshots"), "zzz-zenlessgg-banners", hoursAgo(500), hoursAgo(2), false);
    await new SnapshotStore(join(bodiless, "snapshots"))
      .recordCheck("zzz-zenlessgg-banners", { at: hoursAgo(1), status: 304, ok: true });
    const bodilessFeed = await writeFeed(bodiless, [acceptedRow("zzz-zenlessgg-banners", { lastConfirmedAt: null })]);
    expect(await run(bodiless, bodilessFeed)).toBe("current=false");

    // Missing built feed fails closed to current=false.
    expect(await run(fresh, join(fresh, "missing-feed.json"))).toBe("current=false");
  });

  test("the entrypoint reads the builder's directory: --snapshots, else SNAPSHOT_DIR", async () => {
    const hoursAgo = (h: number) => new Date(Date.now() - h * HOUR).toISOString();
    const fresh = join(root, "fresh");
    const old = join(root, "old");
    await meta(fresh, "zzz-zenlessgg-banners", hoursAgo(500), hoursAgo(2));
    await meta(old, "zzz-zenlessgg-banners", hoursAgo(500), hoursAgo(96));
    const feedPath = join(root, "events.v1.json");
    await Bun.write(feedPath, JSON.stringify({ sources: [acceptedRow("zzz-zenlessgg-banners")] }));
    const run = (how: { flag?: string; env?: string }) => {
      const output = join(root, `github-output-${Math.random().toString(36).slice(2)}`);
      const env: Record<string, string | undefined> = { ...process.env, GITHUB_OUTPUT: output };
      delete env["SNAPSHOT_DIR"];
      if (how.env !== undefined) env["SNAPSHOT_DIR"] = how.env;
      const result = Bun.spawnSync(
        [
          process.execPath,
          "scripts/publication-liveness.ts",
          "--feed",
          feedPath,
          ...(how.flag === undefined ? [] : ["--snapshots", how.flag]),
        ],
        { env, stdout: "pipe", stderr: "pipe" },
      );
      expect(result.exitCode).toBe(0);
      return Bun.file(output).text().then((text) => text.trim());
    };
    // Whatever the repository's own snapshots say, one of these two would disagree
    // with it if SNAPSHOT_DIR were ignored.
    expect(await run({ env: fresh })).toBe("current=true");
    expect(await run({ env: old })).toBe("current=false");
    // The flag wins over the environment.
    expect(await run({ flag: fresh, env: old })).toBe("current=true");
  });

  test("build:feed -> publication-liveness ignores skipped Echoes and mismatched cache hashes", async () => {
    const repoRoot = join(import.meta.dir, "..");
    const hoursAgo = (h: number) => new Date(Date.now() - h * HOUR).toISOString();

    const stageWorkspace = async (name: string) => {
      const dir = join(root, name);
      await mkdir(join(dir, "data"), { recursive: true });
      await mkdir(join(dir, "snapshots"), { recursive: true });
      for (const rel of ["fixtures", "data/reviewed", "data/presentation"]) {
        await cp(join(repoRoot, rel), join(dir, rel), { recursive: true });
      }
      return dir;
    };

    const runPipeline = async (dir: string) => {
      const output = join(dir, `github-output-${Math.random().toString(36).slice(2)}`);
      const env = { ...process.env, SNAPSHOT_DIR: join(dir, "snapshots"), GITHUB_OUTPUT: output };
      const built = Bun.spawnSync([process.execPath, join(repoRoot, "scripts/build-feed.ts")], {
        cwd: dir, env, stdout: "pipe", stderr: "pipe",
      });
      expect(built.exitCode, built.stderr.toString()).toBe(0);
      const checked = Bun.spawnSync([process.execPath, join(repoRoot, "scripts/publication-liveness.ts")], {
        cwd: dir, env, stdout: "pipe", stderr: "pipe",
      });
      expect(checked.exitCode, checked.stderr.toString()).toBe(0);
      const feed = (await Bun.file(join(dir, "public/data/events.v1.json")).json()) as { sources: SourceHealth[] };
      return { verdict: (await Bun.file(output).text()).trim(), feed };
    };

    // Case 1: Only Endfield Echoes has a fresh snapshot on disk, but the builder skips it
    // (no active/upcoming season on the Event page) — heartbeat must not ping.
    const skippedDir = await stageWorkspace("skipped-echoes");
    const echoesFixture = "test/fixtures/endfield/snapshots-418d518/endfield-wikigg-echoes";
    const echoesMeta = (await Bun.file(join(repoRoot, `${echoesFixture}.meta.json`)).json()) as SnapshotMeta;
    await Bun.write(
      join(skippedDir, "snapshots/endfield-wikigg-echoes.html"),
      await Bun.file(join(repoRoot, `${echoesFixture}.html`)).bytes(),
    );
    await Bun.write(
      join(skippedDir, "snapshots/endfield-wikigg-echoes.meta.json"),
      JSON.stringify({ ...echoesMeta, contentChangedAt: hoursAgo(2), lastConfirmedAt: hoursAgo(2) }),
    );
    const skipped = await runPipeline(skippedDir);
    expect(skipped.feed.sources.some((s) => s.sourceId === "endfield-wikigg-echoes")).toBe(false);
    expect(skipped.verdict).toBe("current=false");

    // Case 2: Published ZZZ snapshot is 96h old, while cached .state.json carries a 2h-old
    // HTTP 200 confirmation for DIFFERENT bytes (e.g. refresh cache saved before push failed).
    const mismatchDir = await stageWorkspace("mismatched-cache");
    const zzzFixture = "test/fixtures/zzz/snapshots-418d518/zzz-zenlessgg-banners";
    const zzzMeta = (await Bun.file(join(repoRoot, `${zzzFixture}.meta.json`)).json()) as SnapshotMeta;
    // The checked-out bytes as they are: `.gitattributes` keeps them byte-exact, and
    // this hash check is what fails if checkout converts line endings again.
    const zzzBytes = await Bun.file(join(repoRoot, `${zzzFixture}.json`)).bytes();
    expect(hashBody(zzzBytes)).toBe(zzzMeta.contentHash);
    await Bun.write(join(mismatchDir, "snapshots/zzz-zenlessgg-banners.json"), zzzBytes);
    await Bun.write(
      join(mismatchDir, "snapshots/zzz-zenlessgg-banners.meta.json"),
      JSON.stringify({ ...zzzMeta, contentChangedAt: hoursAgo(96), lastConfirmedAt: hoursAgo(96) }),
    );
    await Bun.write(
      join(mismatchDir, "snapshots/zzz-zenlessgg-banners.state.json"),
      JSON.stringify({
        sourceId: "zzz-zenlessgg-banners",
        lastCheckedAt: hoursAgo(2),
        lastConfirmedAt: hoursAgo(2),
        lastConfirmedContentHash: "different-bytes-hash",
        lastStatus: 200,
        consecutiveFailures: 0,
      }),
    );
    expect((await runPipeline(mismatchDir)).verdict).toBe("current=false");

    // Once the cached 304 confirmation matches the published contentHash — even with a
    // future contentChangedAt in metadata — the same pipeline allows the heartbeat.
    await Bun.write(
      join(mismatchDir, "snapshots/zzz-zenlessgg-banners.meta.json"),
      JSON.stringify({ ...zzzMeta, contentChangedAt: hoursAgo(-7 * 24), lastConfirmedAt: null }),
    );
    await new SnapshotStore(join(mismatchDir, "snapshots"))
      .recordCheck("zzz-zenlessgg-banners", { at: hoursAgo(2), status: 304, ok: true });
    expect((await runPipeline(mismatchDir)).verdict).toBe("current=true");

    // Case 3: Partial write — body bytes belong to a newer version while metadata and fresh
    // cached state still carry an older contentHash. The builder accepts the body, but
    // publication-liveness must reject the mismatched source; a second intact fresh source still pings.
    const partialDir = await stageWorkspace("partial-write");
    const olderHash = "143f4eb500000000000000000000000000000000000000000000000000000000";
    await Bun.write(join(partialDir, "snapshots/zzz-zenlessgg-banners.json"), zzzBytes);
    await Bun.write(
      join(partialDir, "snapshots/zzz-zenlessgg-banners.meta.json"),
      JSON.stringify({ ...zzzMeta, contentHash: olderHash, contentChangedAt: hoursAgo(2), lastConfirmedAt: hoursAgo(2) }),
    );
    await Bun.write(
      join(partialDir, "snapshots/zzz-zenlessgg-banners.state.json"),
      JSON.stringify({
        sourceId: "zzz-zenlessgg-banners",
        lastCheckedAt: hoursAgo(2),
        lastConfirmedAt: hoursAgo(2),
        lastConfirmedContentHash: olderHash,
        lastStatus: 304,
        consecutiveFailures: 0,
      }),
    );
    const partial = await runPipeline(partialDir);
    expect(partial.feed.sources.find((s) => s.sourceId === "zzz-zenlessgg-banners")?.parsedCount).toBeGreaterThan(0);
    expect(partial.verdict).toBe("current=false");

    // Adding an intact fresh snapshot lets the heartbeat proceed despite the mismatched one.
    const genshinFixture = "test/fixtures/genshin/snapshots-418d518/genshin-kqm-ginews";
    const genshinMeta = (await Bun.file(join(repoRoot, `${genshinFixture}.meta.json`)).json()) as SnapshotMeta;
    const genshinBytes = await Bun.file(join(repoRoot, `${genshinFixture}.md`)).bytes();
    expect(hashBody(genshinBytes)).toBe(genshinMeta.contentHash);
    await Bun.write(join(partialDir, "snapshots/genshin-kqm-ginews.md"), genshinBytes);
    await Bun.write(
      join(partialDir, "snapshots/genshin-kqm-ginews.meta.json"),
      JSON.stringify({ ...genshinMeta, contentChangedAt: hoursAgo(2), lastConfirmedAt: hoursAgo(2) }),
    );
    expect((await runPipeline(partialDir)).verdict).toBe("current=true");
  });
});

describe("the workflows that carry liveness", () => {
  const read = async (name: string) =>
    (await Bun.file(new URL(`../.github/workflows/${name}`, import.meta.url)).text()).replaceAll("\r\n", "\n");

  test("the ping runs after the Pages deploy, gated on the build's verdict, without checkout", async () => {
    const ci = await read("ci.yml");
    const build = ci.slice(ci.indexOf("\n  build:"), ci.indexOf("\n  pages:"));
    const pages = ci.slice(ci.indexOf("\n  pages:"));
    expect(build).toContain("publication_current: ${{ steps.liveness.outputs.current }}");
    expect(build).toContain("bun scripts/publication-liveness.ts");
    expect(pages).not.toContain("actions/checkout");
    expect(pages).not.toContain("setup-bun");
    const ping = pages.slice(pages.indexOf("Dead-man ping"));
    expect(pages.indexOf("Dead-man ping")).toBeGreaterThan(pages.indexOf("id: deploy_retry"));
    expect(ping).toContain("if: needs.build.outputs.publication_current == 'true'");
    expect(ping).toContain("continue-on-error: true");
    expect(ping).toContain("DEADMAN_PING_URL: ${{ secrets.DEADMAN_PING_URL }}");
  });

  test("the ping step skips cleanly without the secret", async () => {
    const ci = await read("ci.yml");
    const script = ci.slice(ci.indexOf("Dead-man ping")).split("run: |\n")[1]!
      .split("\n").map((line) => line.replace(/^ {10}/, "")).join("\n");
    const result = Bun.spawnSync([resolvePosixTool("bash"), "-e", "-c", script], {
      env: { ...process.env, DEADMAN_PING_URL: "" }, stdout: "pipe", stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toContain("no heartbeat sent");
  });

  test("the stale-source issue runs after any completed cycle, only on main, and never fails the refresh", async () => {
    const refresh = await read("refresh.yml");
    expect(refresh).toContain("issues: write");
    const step = refresh.slice(refresh.indexOf("- name: Stale-source issue"), refresh.indexOf("Report source health"));
    // Not `outcome == 'success'`: a cycle where every source failed exits 1 and is
    // exactly the outage to report. `attempted` is written only by a completed cycle.
    expect(step).not.toContain("steps.refresh.outcome == 'success'");
    expect(step).toContain("always() && steps.refresh.outputs.attempted != ''");
    expect(step).toContain("github.ref == 'refs/heads/main'");
    expect(step).toContain("inputs.dry_run != true");
    expect(step).toContain("continue-on-error: true");
    expect(step).toContain("bun scripts/stale-source-issue.ts");
  });
});

describe("snapshot bodies keep their bytes through checkout", () => {
  // `meta.contentHash` is the SHA-256 of the body as served, and the heartbeat refuses a
  // snapshot whose body no longer hashes to it. With `core.autocrlf` on Windows, checkout
  // used to rewrite LF to CRLF: 1 of 10 live snapshots still matched, and the heartbeat
  // reported a current publication as stalled.
  const repoRoot = join(import.meta.dir, "..");
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(["git", ...args], { cwd: repoRoot, stdout: "pipe", stderr: "pipe" });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString();
  };

  test("line-ending conversion is off for every live snapshot and pinned copy", () => {
    const paths = git("ls-files", "snapshots", "test/fixtures/*/snapshots-*/*").split("\n").filter(Boolean);
    expect(paths.length).toBeGreaterThan(20);
    const attrs = git("check-attr", "text", "--", ...paths).split("\n").filter(Boolean);
    expect(attrs.filter((line) => !line.endsWith(": text: unset"))).toEqual([]);
  });

  test("the verbatim pinned bodies, as checked out, hash to their metadata", async () => {
    // The four block extracts keep the full-body metadata on purpose (see each game's
    // README), so only the six verbatim copies can match, and all six must.
    const matching: string[] = [];
    for await (const metaPath of new Bun.Glob("test/fixtures/*/snapshots-418d518/*.meta.json").scan(repoRoot)) {
      const meta = (await Bun.file(join(repoRoot, metaPath)).json()) as SnapshotMeta;
      const base = join(repoRoot, metaPath.replace(/\.meta\.json$/, ""));
      for (const ext of [".html", ".md", ".json", ".xml"]) {
        const body = Bun.file(base + ext);
        if (await body.exists() && hashBody(await body.bytes()) === meta.contentHash) matching.push(meta.sourceId);
      }
    }
    expect(
      matching.sort(),
      "a verbatim fixture no longer hashes to its metadata: the checkout converted its line endings " +
        "(a clone made before .gitattributes keeps the converted files). Verify in a fresh clone.",
    ).toEqual([
      "genshin-kqm-ginews",
      "hsr-kqm-hsrnews",
      "nte-steamnews-official",
      "wuwa-kuro-mirror",
      "zzz-steam-events-official",
      "zzz-zenlessgg-banners",
    ]);
  });
});
