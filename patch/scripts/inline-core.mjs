import { readFileSync, writeFileSync } from "node:fs"

const [corePath, mainPath, outPath] = process.argv.slice(2)
if (!corePath || !mainPath || !outPath) {
  console.error("usage: inline-core.mjs <core.js> <main.js> <out.js>")
  process.exit(2)
}

const core = readFileSync(corePath, "utf8")
  .replace(/^export\s+/gm, "")
  .trim()
const main = readFileSync(mainPath, "utf8")
const marker = "  /* __IKANBAN_CORE__ */"
if (!main.includes(marker)) {
  console.error("inline-core: marker not found in main script")
  process.exit(1)
}

const indented = core
  .split("\n")
  .map((line) => (line ? `  ${line}` : line))
  .join("\n")
const output = main.replace(marker, `  // Inlined from ikanban-enhancements-core.js\n${indented}`)
writeFileSync(outPath, output)
