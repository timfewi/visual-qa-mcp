import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runCli } from "../../src/cli/main.js";
import type { VisualQaConfigInput } from "../../src/config/schema.js";
import type { RunResult } from "../../src/service.js";
import { RunStore } from "../../src/storage/run-store.js";

const ROUTE = "/pricing";
const VIEWPORT = { name: "mobile", width: 375, height: 812, isMobile: true, hasTouch: true };
const TABLE = "table#pricing-table:has(tbody td:visible)";

interface Measurement {
  readonly overflowPx: number;
  readonly screenshot: Uint8Array;
}

async function measure(file: string, workDir: string): Promise<Measurement> {
  const html = await readFile(file, "utf8");
  const preview = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    routes: {
      [ROUTE]: new Response(html, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
        },
      }),
    },
    fetch: () => new Response(null, { status: 404 }),
  });

  try {
    const store = new RunStore(join(workDir, "runs"));
    const config: VisualQaConfigInput = {
      baseUrl: preview.url.href,
      routes: [{ path: ROUTE, scenarios: [{ name: "pricing-table", readySelector: TABLE }] }],
      viewports: [VIEWPORT],
      browser: { navigationTimeoutMs: 5_000 },
      capture: { fullPage: false, ariaSnapshot: false, axe: false },
      storage: { root: store.paths.root },
    };
    const configPath = join(workDir, "visual-qa.config.json");
    await writeFile(configPath, JSON.stringify(config));

    let output = "";
    let diagnostics = "";
    const exit = await runCli(
      ["inspect", "--config", configPath, "--json", "--log-level", "silent"],
      {
        stdout: (text) => {
          output += text;
        },
        stderr: (text) => {
          diagnostics += text;
        },
      },
    );
    if (exit !== 0 && output === "") {
      throw new Error(diagnostics.trim() || `visual-qa-mcp inspect exited with code ${exit}`);
    }

    const run = JSON.parse(output) as RunResult;
    const [capture] = await store.readCaptures(run.runId);
    if (exit !== 0 || run.status !== "completed" || capture?.status !== "captured") {
      throw new Error(capture?.error ?? "No successful capture of the pricing table.");
    }
    const doc = capture.semantics?.document;
    const image = capture.artifacts.find((artifact) => artifact.kind === "screenshot_viewport");
    if (
      !capture.stability.stable ||
      doc?.clientWidth !== VIEWPORT.width ||
      image?.width !== VIEWPORT.width ||
      image.height !== VIEWPORT.height
    ) {
      throw new Error("Expected a stable pricing page with a 375 × 812 px viewport screenshot.");
    }
    return {
      overflowPx: Math.max(0, doc.scrollWidth - doc.clientWidth),
      screenshot: await store.readArtifactFile(run.runId, image.path),
    };
  } finally {
    await preview.stop(true);
  }
}

export async function checkPricing(
  beforeFile: string,
  afterFile: string,
  results: string,
): Promise<number> {
  const workDir = await mkdtemp(join(tmpdir(), "visual-qa-pricing-"));
  let phase = "Before";
  let beforePx: number | undefined;
  let afterPx: number | undefined;
  let status: string;
  try {
    await mkdir(results);
    const before = await measure(beforeFile, workDir);
    await writeFile(join(results, "before.png"), before.screenshot);
    beforePx = before.overflowPx;

    phase = "After";
    const after = await measure(afterFile, workDir);
    await writeFile(join(results, "after.png"), after.screenshot);
    afterPx = after.overflowPx;

    status = beforePx === 0 ? "Not reproducible" : afterPx === 0 ? "Fixed" : "Still present";
  } catch (error) {
    status = "Recheck failed";
    console.error(`${phase}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }

  const summary = [
    `### Visual QA · ${status}`,
    "",
    `\`${ROUTE}\` · ${VIEWPORT.width} × ${VIEWPORT.height} px · Pricing table`,
    "",
    `Document horizontal overflow: **${beforePx === undefined ? "not measured" : `${beforePx} px`} → ${afterPx === undefined ? "not measured" : `${afterPx} px`}**.`,
  ].join("\n");
  await writeFile(join(results, "summary.md"), `${summary}\n`);
  console.log(summary);
  return status === "Fixed" ? 0 : 1;
}

if (import.meta.main) {
  const [beforeFile, afterFile, results] = process.argv.slice(2);
  if (!beforeFile || !afterFile || !results) {
    console.error(
      "Usage: bun run examples/pricing-overflow/check.ts BEFORE.html AFTER.html NEW_RESULTS_DIR",
    );
    process.exitCode = 2;
  } else {
    process.exitCode = await checkPricing(beforeFile, afterFile, results);
  }
}
