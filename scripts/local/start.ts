// One command to run NuvaLyf on a laptop with no Docker and no PostgreSQL install:
//
//   npm run local
//
// 1. Starts a private PostgreSQL 16 (from the embedded-postgres npm package)
//    with its data in .local-db/, on port LOCAL_DB_PORT (default 54329) or the
//    next free port if that one is taken.
// 2. Creates roles, tables and policies, and the Super Admin (db:bootstrap).
// 3. Starts the app at http://localhost:3000. Ctrl+C stops both.
//
// The database starts empty: no clinic, staff or patients. `npm run local:demo`
// (--demo) also seeds a demo clinic, staff, patients and today's queue (first
// run only; today's consultation is re-created on every demo start).
//
// `npm run local:reset` deletes .local-db/ and data/3d-model-points/ to start over.
import "./ensure-env"; // must run before dotenv reads .env
import { spawn, type ChildProcess } from "child_process";
import fs from "fs";
import net from "net";
import path from "path";
import dotenv from "dotenv";
import EmbeddedPostgres from "embedded-postgres";
import postgres from "postgres";
import { stopStalePostgres } from "./stale-postgres";

dotenv.config({ path: [".env.local", ".env"], quiet: true });

const root = process.cwd();
const dataDir = path.join(root, ".local-db");
const preferredPort = Number(process.env.LOCAL_DB_PORT || 54329);
const ownerPassword = process.env.POSTGRES_PASSWORD || "local-owner-password";
const dbName = process.env.POSTGRES_DB || "medflow";
const isWindows = process.platform === "win32";

/** True when nothing is listening on 127.0.0.1:port. */
function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

async function choosePort(): Promise<number> {
  for (let port = preferredPort; port < preferredPort + 20; port++) {
    if (await portFree(port)) {
      if (port !== preferredPort) {
        console.log(`• Port ${preferredPort} is in use (often a PostgreSQL left running by an earlier run). Using ${port} instead.`);
        if (isWindows) console.log("  To stop the old one: taskkill /IM postgres.exe /F");
      }
      return port;
    }
  }
  throw new Error(`No free port between ${preferredPort} and ${preferredPort + 19}. Set LOCAL_DB_PORT in .env to a free port.`);
}

/** Same users and passwords as .env, pointed at the embedded server. */
function buildEnv(port: number): NodeJS.ProcessEnv {
  const localUrl = (envName: string, fallbackUser: string, fallbackPassword: string) => {
    const url = new URL(process.env[envName] || `postgres://${fallbackUser}:${fallbackPassword}@localhost/${dbName}`);
    url.hostname = "127.0.0.1";
    url.port = String(port);
    return url.toString();
  };
  return {
    ...process.env,
    DATABASE_OWNER_URL: localUrl("DATABASE_OWNER_URL", "postgres", ownerPassword),
    DATABASE_URL: localUrl("DATABASE_URL", "medflow_app", process.env.APP_DB_PASSWORD || "local-app-password"),
    PLATFORM_DATABASE_URL: localUrl("PLATFORM_DATABASE_URL", "medflow_platform", process.env.PLATFORM_DB_PASSWORD || "local-platform-password"),
    PROVISIONER_DATABASE_URL: localUrl("PROVISIONER_DATABASE_URL", "medflow_provisioner", process.env.PROVISIONER_DB_PASSWORD || "local-prov-password"),
    DATABASE_SSL: "disable",
  };
}

function run(env: NodeJS.ProcessEnv, command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: "inherit", shell: isWindows });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(command)} ${args.join(" ")} exited with ${code}`))));
    child.on("error", reject);
  });
}

/** Whether the cluster (template1, which new databases copy) is UTF-8. */
async function isUtf8(env: NodeJS.ProcessEnv): Promise<boolean> {
  const url = new URL(env.DATABASE_OWNER_URL!);
  url.pathname = "/postgres";
  const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
  try {
    const rows = await sql<{ enc: string }[]>`select pg_encoding_to_char(encoding) as enc from pg_database where datname in ('template1', ${dbName})`;
    return rows.every((r) => r.enc === "UTF8");
  } finally {
    await sql.end();
  }
}

const bin = (name: string) => path.join(root, "node_modules", ".bin", isWindows ? `${name}.cmd` : name);

/** A rejection from embedded-postgres can be undefined; make it readable. */
function describe(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error === undefined || error === null) return "PostgreSQL stopped before it was ready (see the log above).";
  return String(error);
}

async function main() {
  await stopStalePostgres(dataDir);
  const port = await choosePort();
  const env = buildEnv(port);
  const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
  const log: string[] = [];
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: ownerPassword,
    port,
    persistent: true,
    createPostgresUser: isRoot, // only needed when run as root (Linux containers)
    // Always UTF-8: on Windows initdb otherwise follows the system code page
    // (WIN1252), which cannot hold the medicine list's characters.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    postgresFlags: ["-c", "listen_addresses=127.0.0.1"],
    onLog: (message) => {
      log.push(String(message));
      if (log.length > 60) log.shift();
    },
    onError: (message) => log.push(`[ERROR] ${String(message)}`),
  });
  const showLog = () => {
    const tail = log.join("").trim().split(/\r?\n/).slice(-25).join("\n");
    if (tail) console.error(`\n--- PostgreSQL log ---\n${tail}\n----------------------`);
  };

  let started = false;
  let app: ChildProcess | null = null;
  let stopping = false;
  const stop = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    app?.kill();
    if (started) {
      console.log("\n• Stopping PostgreSQL ...");
      await pg.stop().catch(() => {});
    }
    process.exit(code);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());

  try {
    if (fs.existsSync(path.join(dataDir, "PG_VERSION"))) {
      await pg.start();
      started = true;
      if (!(await isUtf8(env))) {
        // Made by an earlier version of this script with the Windows code page;
        // setup could never finish on it, so there is no data to keep.
        console.log("• The local database is not UTF-8 (Windows code page). Rebuilding .local-db/ ...");
        await pg.stop();
        started = false;
        fs.rmSync(dataDir, { recursive: true, force: true });
      }
    } else if (fs.existsSync(dataDir)) {
      // Left half-made by a run that failed: initdb needs an empty folder.
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
    if (!fs.existsSync(path.join(dataDir, "PG_VERSION"))) {
      console.log("• First run: creating the local database in .local-db/ ...");
      try {
        await pg.initialise();
      } catch (error) {
        fs.rmSync(dataDir, { recursive: true, force: true });
        throw error;
      }
      await pg.start();
      started = true;
    }
  } catch (error) {
    showLog();
    console.error("✗ Could not start the local database:", describe(error));
    if (isWindows) {
      console.error("  If an old PostgreSQL is still running, stop it with:  taskkill /IM postgres.exe /F");
      console.error("  then run:  npm run local:reset  and  npm run local");
    }
    await stop(1);
    return;
  }
  console.log(`✓ PostgreSQL running on 127.0.0.1:${port}`);

  try {
    await run(env, bin("tsx"), ["scripts/db/bootstrap.ts"]);
    if (process.argv.includes("--demo")) {
      await run(env, bin("tsx"), ["--conditions=react-server", "scripts/local/seed-demo.ts"]);
    } else {
      console.log("✓ No demo data added. Sign in as the Super Admin to create a clinic:");
      console.log("  http://localhost:3000/platform/login (PLATFORM_ADMIN_EMAIL / PLATFORM_ADMIN_PASSWORD in .env)");
    }
  } catch (error) {
    console.error("✗", describe(error));
    await stop(1);
    return;
  }

  if (process.argv.includes("--no-app")) {
    console.log("✓ Database ready (--no-app). Ctrl+C to stop.");
    return;
  }

  app = spawn(bin("next"), ["dev"], { env, stdio: "inherit", shell: isWindows });
  app.on("exit", (code) => void stop(code ?? 0));
}

main().catch((error) => {
  console.error("✗ Local start failed:", describe(error));
  process.exit(1);
});
