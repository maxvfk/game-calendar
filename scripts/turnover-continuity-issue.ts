// Maintain one durable bot-authored GitHub issue for actionable turnover
// continuity findings (`unexplained` and `replaced` winner losses, plus
// low-priority baseline read/parse skips). Mirrors scripts/stale-source-issue.ts
// except that this issue is never auto-closed — an agent or the operator closes
// it after verifying a correction, expiry across all regions, or withdrawal.
//
// Usage:
//   bun scripts/turnover-continuity-issue.ts <report.json> [--dry-run]
import { appendFile } from "node:fs/promises";
import type { OpenIssue } from "../src/ingest/liveness.ts";
import type { TurnoverRunReport } from "../src/ingest/turnover-continuity.ts";
import {
  applyTurnoverIssue,
  itemsFromTurnoverReport,
  planTurnoverIssue,
  TURNOVER_ISSUE_LABEL,
  type TurnoverIssueClient,
} from "../src/ingest/turnover-issue.ts";

/** The login GitHub gives issues created with the workflow's GITHUB_TOKEN. */
const BOT_LOGIN = "github-actions[bot]";

function gh(args: string[], input?: string): string {
  const result = Bun.spawnSync(["gh", ...args], {
    stdin: input === undefined ? "ignore" : new TextEncoder().encode(input),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    throw new Error(
      `gh ${args.slice(0, 2).join(" ")} failed: ${result.stderr.toString().trim()}`,
    );
  }
  return result.stdout.toString();
}

/**
 * The bot's open issue carrying the turnover-continuity label. Found by label
 * and author rather than by title, so a person's issue is never edited.
 */
function findOpenIssue(): OpenIssue | null {
  const issues = JSON.parse(
    gh([
      "api",
      "--method",
      "GET",
      "repos/{owner}/{repo}/issues",
      "-f",
      "state=open",
      "-f",
      `labels=${TURNOVER_ISSUE_LABEL}`,
      "-f",
      `creator=${BOT_LOGIN}`,
      "-f",
      "per_page=100",
    ]),
  ) as {
    number: number;
    body: string | null;
    pull_request?: unknown;
    user: { login: string };
  }[];
  const ours = issues
    .filter(
      (issue) =>
        issue.pull_request === undefined && issue.user.login === BOT_LOGIN,
    )
    .sort((a, b) => a.number - b.number);
  if (ours.length > 1) {
    console.log(
      `::warning::several open turnover-continuity issues (${ours.map((i) => `#${i.number}`).join(", ")}); updating the oldest`,
    );
  }
  const issue = ours[0];
  return issue === undefined
    ? null
    : { number: issue.number, body: issue.body ?? "" };
}

const client: TurnoverIssueClient = {
  create(title, body) {
    gh([
      "label",
      "create",
      TURNOVER_ISSUE_LABEL,
      "--color",
      "D93F0B",
      "--force",
      "--description",
      "Managed by refresh.yml: report-only turnover continuity findings (close manually)",
    ]);
    return gh(
      [
        "issue",
        "create",
        "--title",
        title,
        "--label",
        TURNOVER_ISSUE_LABEL,
        "--body-file",
        "-",
      ],
      body,
    ).trim();
  },
  edit(number, body) {
    gh(["issue", "edit", String(number), "--body-file", "-"], body);
  },
  comment(number, body) {
    gh(["issue", "comment", String(number), "--body-file", "-"], body);
  },
};

async function main(): Promise<number> {
  const args = Bun.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const reportPath =
    args.find((a) => !a.startsWith("-")) ?? process.env["TURNOVER_REPORT_PATH"];

  if (!reportPath) {
    console.error(
      "usage: bun scripts/turnover-continuity-issue.ts <report.json> [--dry-run]",
    );
    return 2;
  }

  const file = Bun.file(reportPath);
  if (!(await file.exists())) {
    console.log(`no turnover continuity report at ${reportPath}; skipping`);
    return 0;
  }

  const report = (await file.json()) as TurnoverRunReport;
  const items = itemsFromTurnoverReport(report);
  console.log(
    `turnover continuity: ${report.winnerLosses.length} winner loss(es), ` +
      `${report.coveredLosses.length} covered (diagnostic), ` +
      `${items.filter((i) => i.kind === "skip").length} escalated skip(s)`,
  );

  const outputPath = process.env["GITHUB_OUTPUT"];
  if (outputPath) {
    await appendFile(outputPath, `turnoverItems=${items.length}\n`);
  }

  const runUrl = process.env["GITHUB_RUN_URL"] ?? null;
  if (dryRun) {
    console.log(
      `dry run: would ${planTurnoverIssue(null, report, { runUrl }).kind} (open issue not looked up)`,
    );
    return 0;
  }

  if (items.length === 0) {
    console.log("no new turnover continuity findings");
    return 0;
  }

  const action = planTurnoverIssue(findOpenIssue(), report, { runUrl });
  console.log(applyTurnoverIssue(action, client));
  return 0;
}

if (import.meta.main) {
  process.exit(await main());
}
