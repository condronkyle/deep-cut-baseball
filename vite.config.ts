import vinext from "vinext";
import { defineConfig } from "vite";
import { readExecutionProfile } from "./scripts/execution-profile.mjs";
import { configureToolEnvironment } from "./scripts/tool-environment.mjs";
import { sites } from "./scripts/vite/sites-vite-plugin";
import { existsSync, readFileSync } from "node:fs";

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";
const managedLinux = readExecutionProfile() === "managed-linux";
const deploymentConfig = existsSync("wrangler.d1.json") ? JSON.parse(readFileSync("wrangler.d1.json", "utf8")) : null;
const deploymentDatabase = deploymentConfig?.d1_databases?.find((database: { binding: string }) => database.binding === "DB");

export default defineConfig(async () => {
  configureToolEnvironment(process.cwd());

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    server: {
      host: managedLinux ? "0.0.0.0" : "127.0.0.1",
      ...(managedLinux ? { allowedHosts: ["terminal.local"] } : {}),
      strictPort: true,
      fs: {
        deny: [
          ".env",
          ".env.*",
          "*.{crt,pem}",
          "**/.git/**",
          "**/.sites-runtime/**",
        ],
      },
      watch: {
        ignored: ["**/.sites-runtime/**"],
        ...(isCodexSeatbeltSandbox
          ? { useFsEvents: false, usePolling: true }
          : {}),
      },
    },
    plugins: [
      vinext(),
      sites({ portable: !managedLinux }),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        inspectorPort: false,
        config: {
          name: "deep-cut-baseball",
          ...(deploymentConfig?.account_id ? { account_id: deploymentConfig.account_id } : {}),
          main: "./worker/index.ts",
          compatibility_flags: ["nodejs_compat"],
          d1_databases: [{ binding: "DB", database_name: deploymentDatabase?.database_name ?? "local", database_id: deploymentDatabase?.database_id ?? "00000000-0000-4000-8000-000000000000" }],
          ...(deploymentConfig?.durable_objects ? { durable_objects: deploymentConfig.durable_objects } : {}),
          ...(deploymentConfig?.migrations ? { migrations: deploymentConfig.migrations } : {}),
          ...(deploymentConfig?.send_email ? { send_email: deploymentConfig.send_email } : {}),
          ...(deploymentConfig?.vars?.EMAIL_FROM ? { vars: { EMAIL_FROM: deploymentConfig.vars.EMAIL_FROM } } : {}),
        },
      }),
    ],
  };
});
