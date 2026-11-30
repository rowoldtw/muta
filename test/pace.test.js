const { test, expect } = require("bun:test")
const fs = require("fs")
const path = require("path")

// Settings → Animation speed scales every animation in styles.css through
// --muta-pace; only loops and the agent's status flash keep their own time.
test("every animation length in styles.css follows the speed setting", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8")
  const loose = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => /(?<![\w.-])\d+(\.\d+)?ms\b/.test(line))
    .filter((line) => !/calc\(\d+(\.\d+)?ms \* var\(--muta-pace, 1\)\)/.test(line))
    .filter((line) => !/muta-flash(-still)? 1600ms/.test(line))
  expect(loose).toEqual([])
})
