// Stops a PostgreSQL left running from an earlier run on this folder's
// .local-db (its process id is the first line of postmaster.pid). Only that
// process is touched, and only if it really is a postgres process.
import { execSync } from "child_process";
import fs from "fs";
import path from "path";

function isPostgres(pid: number): boolean {
  try {
    if (process.platform === "win32") {
      const out = execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`, { encoding: "utf8" });
      return /postgres\.exe/i.test(out);
    }
    return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("postgres");
  } catch {
    try {
      return execSync(`ps -p ${pid} -o comm=`, { encoding: "utf8" }).includes("postgres");
    } catch {
      return false;
    }
  }
}

export async function stopStalePostgres(dataDir: string): Promise<boolean> {
  const pidFile = path.join(dataDir, "postmaster.pid");
  if (!fs.existsSync(pidFile)) return false;
  const pid = Number(fs.readFileSync(pidFile, "utf8").split(/\r?\n/)[0]);
  if (!Number.isInteger(pid) || pid <= 0 || !isPostgres(pid)) {
    fs.rmSync(pidFile, { force: true }); // stale lock from a crash
    return false;
  }
  console.log(`• Stopping a PostgreSQL left running by an earlier run (pid ${pid}) ...`);
  try {
    if (process.platform === "win32") execSync(`taskkill /pid ${pid} /f /t`, { stdio: "ignore" });
    else process.kill(pid, "SIGINT");
  } catch {
    // already gone
  }
  for (let i = 0; i < 30 && isPostgres(pid); i++) await new Promise((r) => setTimeout(r, 300));
  if (process.platform === "win32") fs.rmSync(pidFile, { force: true });
  return true;
}
