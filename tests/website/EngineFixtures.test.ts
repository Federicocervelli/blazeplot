import { describe, expect, it } from "bun:test";
import { Glob } from "bun";

describe("engine browser fixtures", () => {
  // CI skips the engine browser suites for website-only pull requests. Any website file a fixture
  // imports has to be listed in the `changes` job of .github/workflows/ci.yml as well.
  it("import only the website file that CI knows about", async () => {
    const imported = new Set<string>();
    for await (const path of new Glob("tests/browser/**/*.{ts,html,css}").scan(".")) {
      for (const match of (await Bun.file(path).text()).matchAll(/["'](?:\.\.\/)+(website\/[^"']+)["']/g)) imported.add(match[1]!);
    }
    expect([...imported]).toEqual(["website/src/ProceduralLineDataset.ts"]);
    expect(await Bun.file(".github/workflows/ci.yml").text()).toContain("ENGINE_WEBSITE_FILE='website/src/ProceduralLineDataset.ts'");
  });
});
