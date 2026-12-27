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
import {
  TurnoverRunReportSchema,
  type TurnoverRunReport,
} from "../src/ingest/turnover-continuity.ts";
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

export function buildListBotCommentsArgs(number: number): string[] {
  return [
    "api",
    "--method",
    "GET",
    "--paginate",
    "--slurp",
    `repos/{owner}/{repo}/issues/${number}/comments`,
    "-f",
    "per_page=100",
  ];
}

export function createGhTurnoverClient(
  runGh: (args: string[], input?: string) => string = gh,
): TurnoverIssueClient {
  return {
    create(title, body) {
      runGh([
        "label",
        "create",
        TURNOVER_ISSUE_LABEL,
        "--color",
        "D93F0B",
        "--force",
        "--description",
        "Managed by refresh.yml: report-only turnover continuity findings (close manually)",
      ]);
      return runGh(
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
      runGh(["issue", "edit", String(number), "--body-file", "-"], body);
    },
    comment(number, body) {
      runGh(["issue", "comment", String(number), "--body-file", "-"], body);
    },
    listBotComments(number) {
      const raw = runGh(buildListBotCommentsArgs(number));
      const pages = JSON.parse(raw) as Array<
        Array<{ body: string | null; user: { login: string } | null }>
      >;
      return pages
        .flat()
        .filter((c) => c.user?.login === BOT_LOGIN)
        .map((c) => c.body ?? "");
    },
  };
}

const client: TurnoverIssueClient = createGhTurnoverClient();

function sanitizeSingleLine(text: string): string {
  return text.replace(/[\r\n]+/g, " ").trim();
}

function escapeWorkflowCommand(text: string): string {
  return text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

export interface TurnoverIssueCliOptions {
  reportPath: string | undefined;
  dryRun?: boolean;
  runUrl?: string | null;
  outputPath?: string | undefined;
  isGitHubActions?: boolean;
  findOpenIssue?: () => OpenIssue | null;
  client?: TurnoverIssueClient;
  log?: (line: string) => void;
  error?: (line: string) => void;
}

export async function runTurnoverIssueCli(
  options: TurnoverIssueCliOptions,
): Promise<number> {
  const log = options.log ?? ((line: string) => console.log(line));
  const errorLog = options.error ?? ((line: string) => console.error(line));
  const onActions = options.isGitHubActions ?? process.env["GITHUB_ACTIONS"] === "true";

  const emitDiagnosticError = (title: string, rawMsg: string): void => {
    const msg = sanitizeSingleLine(rawMsg);
    if (onActions) {
      log(`::error title=${escapeWorkflowCommand(title)}::${escapeWorkflowCommand(msg)}`);
    }
    errorLog(msg);
  };

  if (!options.reportPath) {
    errorLog(
      "usage: bun scripts/turnover-continuity-issue.ts <report.json> [--dry-run]",
    );
    return 2;
  }

  const file = Bun.file(options.reportPath);
  if (!(await file.exists())) {
    emitDiagnosticError(
      "Turnover continuity report missing",
      `expected turnover continuity report missing at ${options.reportPath}`,
    );
    return 1;
  }

  let parsedJson: unknown;
  try {
    parsedJson = await file.json();
  } catch (err) {
    emitDiagnosticError(
      "Turnover continuity report unreadable",
      `could not read turnover continuity report at ${options.reportPath}: ${String(err)}`,
    );
    return 1;
  }

  const validated = TurnoverRunReportSchema.safeParse(parsedJson);
  if (!validated.success) {
    const summary = validated.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    emitDiagnosticError(
      "Turnover continuity report invalid",
      `malformed turnover continuity report at ${options.reportPath}: ${summary}`,
    );
    return 1;
  }

  const report: TurnoverRunReport = validated.data;
  const items = itemsFromTurnoverReport(report);
  log(
    `turnover continuity: ${report.winnerLosses.length} winner loss(es), ` +
      `${report.coveredLosses.length} covered (diagnostic), ` +
      `${items.filter((i) => i.kind === "skip").length} escalated skip(s)`,
  );

  if (options.outputPath) {
    await appendFile(options.outputPath, `turnoverItems=${items.length}\n`);
  }

  const runUrl = options.runUrl ?? null;
  if (options.dryRun) {
    log(
      `dry run: would ${planTurnoverIssue(null, report, { runUrl }).kind} (open issue not looked up)`,
    );
    return 0;
  }

  if (items.length === 0) {
    log("no new turnover continuity findings");
    return 0;
  }

  const lookup = options.findOpenIssue ?? findOpenIssue;
  const issueClient = options.client ?? client;
  try {
    const action = planTurnoverIssue(lookup(), report, { runUrl });
    log(applyTurnoverIssue(action, issueClient));
    return 0;
  } catch (err) {
    emitDiagnosticError(
      "Turnover continuity issue delivery failed",
      `could not deliver turnover continuity issue (${items.length} item(s)): ${String(err)}`,
    );
    for (const item of items) {
      errorLog(`  undelivered: ${sanitizeSingleLine(item.line)}`);
    }
    return 1;
  }
}

async function main(): Promise<number> {
  const args = Bun.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const reportPath =
    args.find((a) => !a.startsWith("-")) ?? process.env["TURNOVER_REPORT_PATH"];

  return runTurnoverIssueCli({
    reportPath,
    dryRun,
    runUrl: process.env["GITHUB_RUN_URL"] ?? null,
    outputPath: process.env["GITHUB_OUTPUT"],
  });
}

if (import.meta.main) {
  process.exit(await main());
}
