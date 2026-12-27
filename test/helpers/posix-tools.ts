import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Resolve a POSIX CLI tool (`bash`, `openssl`) across Linux/macOS and Windows.
 * On non-Windows hosts this returns the bare command name verbatim.
 * On Windows it prefers `$PATH`, then falls back to Git for Windows' bundled
 * utilities (`Git/bin` and `Git/usr/bin`) discovered relative to `git`.
 */
export function resolvePosixTool(tool: "bash" | "openssl"): string {
  if (process.platform !== "win32") return tool;
  const onPath = Bun.which(tool);
  if (onPath) return onPath;

  const gitRoots = new Set<string>();
  const gitExe = Bun.which("git");
  if (gitExe) gitRoots.add(dirname(dirname(gitExe)));
  for (const base of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]) {
    if (base) gitRoots.add(join(base, "Git"));
  }

  const exe = `${tool}.exe`;
  for (const root of gitRoots) {
    for (const rel of [join("bin", exe), join("usr", "bin", exe)]) {
      const candidate = join(root, rel);
      if (existsSync(candidate)) return candidate;
    }
  }
  return tool;
}
