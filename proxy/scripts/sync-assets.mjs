import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

const root =
  process.env.IKANBAN_STATIC_ROOT ?? join(homedir(), ".local/share/ikanban/dist/ikanban")
const upstream = process.env.IKANBAN_UPSTREAM ?? "https://isomoes.github.io/ikanban/"
const assetsDir = join(root, "_assets")
const failed = new Set()
let refresh = process.argv.includes("--refresh")

async function referencedAssets() {
  const entries = await readdir(assetsDir)
  const refs = new Set()

  for (const entry of entries) {
    if (!/\.(js|css)$/.test(entry)) continue
    const text = await readFile(join(assetsDir, entry), "utf8")
    for (const match of text.matchAll(
      /_assets\/([A-Za-z0-9_.-]+\.(?:js|css|woff2?|ttf|otf|png|svg|webmanifest))/g,
    )) {
      refs.add(`_assets/${match[1]}`)
    }
  }

  return [...refs]
}

async function precacheAssets() {
  const sw = await readFile(join(root, "sw.js"), "utf8")
  return [...sw.matchAll(/url:"([^"]+)"/g)].map((match) => match[1])
}

async function allAssets() {
  return [...new Set([...(await referencedAssets()), ...(await precacheAssets())])]
}

async function fetchAsset(rel) {
  try {
    const url = new URL(rel, upstream)
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(30000) })
    if (!res.ok) {
      failed.add(rel)
      console.warn(`skip ${rel}: HTTP ${res.status}`)
      return
    }

    const target = join(root, rel)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, Buffer.from(await res.arrayBuffer()))
  } catch (error) {
    failed.add(rel)
    console.warn(`skip ${rel}: ${error.name}: ${error.message}`)
  }
}

for (let round = 0; round < 20; round += 1) {
  const assets = await allAssets()
  const missing = assets.filter((rel) => (refresh || !existsSync(join(root, rel))) && !failed.has(rel))
  if (missing.length === 0) break

  console.log(`round ${round + 1}: ${missing.length} missing of ${assets.length}`)
  let fetched = 0
  for (let index = 0; index < missing.length; index += 4) {
    const batch = missing.slice(index, index + 4)
    await Promise.allSettled(batch.map(fetchAsset))
    fetched += batch.length
  }
  console.log(`round ${round + 1}: attempted ${fetched}, failed ${failed.size}`)
  refresh = false
}

const remaining = (await allAssets()).filter((rel) => !existsSync(join(root, rel)))
if (remaining.length > 0) {
  console.error(`still missing: ${remaining.join(", ")}`)
  process.exitCode = 1
} else {
  console.log("iKanban asset graph complete")
}
