import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PNG } from "pngjs";

import { checkPricing } from "../../examples/pricing-overflow/check.js";
import { browserProbe } from "../helpers/browser-probe.js";

const page = await readFile(
  new URL("../../examples/pricing-overflow/pricing.html", import.meta.url),
  "utf8",
);
const withWidth = (width: string) => page.replace("</style>", `table { width: ${width}; }</style>`);
const broken = withWidth("407px");
const fixed = withWidth("100%");

const browserTest = browserProbe.available ? test : test.skip;

describe("pricing overflow check", () => {
  let workDir: string;

  beforeEach(async () => {
    workDir = await mkdtemp(join(tmpdir(), "visual-qa-pricing-test-"));
  });

  afterEach(async () => {
    await rm(workDir, { recursive: true, force: true });
  });

  async function check(before: string, after: string) {
    const beforeFile = join(workDir, "before.html");
    const afterFile = join(workDir, "after.html");
    const evidence = join(workDir, "evidence");
    await Promise.all([writeFile(beforeFile, before), writeFile(afterFile, after)]);
    const exitCode = await checkPricing(beforeFile, afterFile, evidence);
    const summary = await readFile(join(evidence, "summary.md"), "utf8");
    return { exitCode, summary, evidence };
  }

  browserTest(
    "accepts a measured fix with a screenshot from each revision",
    async () => {
      const result = await check(broken, fixed);
      expect(result.exitCode).toBe(0);
      expect(result.summary).toContain("Visual QA · Fixed");
      expect(result.summary).toContain("48 px → 0 px");
      for (const file of ["before.png", "after.png"]) {
        const image = PNG.sync.read(await readFile(join(result.evidence, file)));
        expect([image.width, image.height]).toEqual([375, 812]);
      }
    },
    20_000,
  );

  browserTest(
    "does not claim a fix when the bug is absent on the base revision",
    async () => {
      const result = await check(fixed, fixed);
      expect(result.exitCode).toBe(1);
      expect(result.summary).toContain("Visual QA · Not reproducible");
      expect(result.summary).toContain("0 px → 0 px");
    },
    20_000,
  );

  browserTest(
    "does not claim a fix when overflow remains",
    async () => {
      const result = await check(broken, broken);
      expect(result.exitCode).toBe(1);
      expect(result.summary).toContain("Visual QA · Still present");
      expect(result.summary).toContain("48 px → 48 px");
    },
    20_000,
  );

  browserTest(
    "does not mistake a missing pricing table for a fix",
    async () => {
      const withoutTable = fixed.replace(/<table\b[\s\S]*?<\/table>/, "");
      const result = await check(broken, withoutTable);
      expect(result.exitCode).toBe(1);
      expect(result.summary).toContain("Visual QA · Recheck failed");
      expect(result.summary).toContain("48 px → not measured");
      expect(await Bun.file(join(result.evidence, "after.png")).exists()).toBe(false);
    },
    20_000,
  );
});
