// Builds FreightBid for Vercel using the Build Output API:
// static site in .vercel/output/static, the whole API as one Node function at /api.
import { build } from "esbuild";
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, ".vercel/output");
const run = (cmd, env = {}) => execSync(cmd, { stdio: "inherit", cwd: root, env: { ...process.env, ...env } });

rmSync(out, { recursive: true, force: true });

if (process.env.DATABASE_URL) {
  console.log("Applying database schema…");
  run("pnpm --filter @workspace/db run push-force");
} else {
  console.warn("DATABASE_URL is not set; skipping schema push.");
}

console.log("Building web app…");
run("pnpm --filter @workspace/freightbid run build", { PORT: "3000", BASE_PATH: "/", NODE_ENV: "production", VITE_DEMO_MODE: process.env.DEMO_MODE === "true" ? "true" : "false" });
mkdirSync(path.join(out, "static"), { recursive: true });
cpSync(path.join(root, "artifacts/freightbid/dist/public"), path.join(out, "static"), { recursive: true });

console.log("Bundling API function…");
const fnDir = path.join(out, "functions/api.func");
mkdirSync(fnDir, { recursive: true });
globalThis.require = createRequire(import.meta.url);
await build({
  entryPoints: [path.join(root, "artifacts/api-server/src/vercel.ts")],
  absWorkingDir: path.join(root, "artifacts/api-server"),
  platform: "node",
  target: "node22",
  bundle: true,
  format: "esm",
  outfile: path.join(fnDir, "index.mjs"),
  external: ["pg-native", "pino-pretty"],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "info",
});
writeFileSync(path.join(fnDir, ".vc-config.json"), JSON.stringify({ runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 30 }, null, 2));
writeFileSync(path.join(fnDir, "package.json"), JSON.stringify({ type: "module" }));

writeFileSync(path.join(out, "config.json"), JSON.stringify({
  version: 3,
  routes: [
    { src: "^/api(?:/.*)?$", dest: "/api" },
    { handle: "filesystem" },
    { src: "/(.*)", dest: "/index.html" },
  ],
}, null, 2));
console.log("Vercel output ready.");
