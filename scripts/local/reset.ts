// Deletes the local database and saved 3D points so `npm run local` starts fresh.
import fs from "fs";
import path from "path";
import { stopStalePostgres } from "./stale-postgres";

async function main() {
  await stopStalePostgres(path.join(process.cwd(), ".local-db"));
  for (const dir of [".local-db", path.join("data", "3d-model-points")]) {
    try {
      fs.rmSync(path.join(process.cwd(), dir), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
      console.log(`✓ Removed ${dir}`);
    } catch (error) {
      console.error(`✗ Could not remove ${dir}: ${error instanceof Error ? error.message : error}`);
      if (process.platform === "win32") console.error("  Close anything using it, or run:  taskkill /IM postgres.exe /F  and try again.");
      process.exitCode = 1;
    }
  }
}

void main();
