#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { renderInstallerScript } from "../src/auth/installerScript.ts";

// Run the same standalone module served at /install.mjs.
const script = renderInstallerScript("https://zenith-mcp.zeian.cc/mcp", "https://zenith-auth.zeian.cc");
const child = spawnSync(process.execPath, ["--input-type=module", "-", ...process.argv.slice(2)], {
  input: script,
  stdio: ["pipe", "inherit", "inherit"],
});
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
