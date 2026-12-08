import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { readdir, readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"

function extractLocalAssetPaths(html) {
  const refs = []
  const pattern = /(?:src|href)=["']([^"']+)["']/g
  for (const match of html.matchAll(pattern)) {
    const ref = match[1]
    if (ref.startsWith("/ikanban/") || ref.startsWith("./_assets/") || ref.startsWith("_assets/")) {
      refs.push(ref.replace(/^\.\//, ""))
    }
  }
  return refs
}

async function extractReferencedAssets(root) {
  const assetsDir = join(root, "_assets")
  const entries = await readdir(assetsDir)
  const refs = new Set()

  for (const entry of entries) {
    if (!/\.(js|css)$/.test(entry)) continue
    const text = await readFile(join(assetsDir, entry), "utf8")
    for (const match of text.matchAll(
      /_assets\/([A-Za-z0-9_.-]+\.(?:js|css|woff2?|ttf|otf|png|svg|webmanifest))/g,
    )) {
      refs.add(match[1])
    }
  }

  return [...refs]
}

test("iKanban static root contains index, manifest and local assets", async () => {
  const root = process.env.IKANBAN_STATIC_ROOT ?? join(homedir(), ".local/share/ikanban/dist/ikanban")

  const index = await readFile(join(root, "index.html"), "utf8")
  assert.match(index, /iKanban/)
  assert.match(index, /_assets|index-.*\.js/)

  const manifest = await stat(join(root, "site.webmanifest"))
  assert.ok(manifest.isFile())

  const referenced = extractLocalAssetPaths(index)
  assert.ok(referenced.length > 0)

  for (const ref of referenced) {
    const localPath = join(root, ref.replace(/^\/ikanban\//, ""))
    assert.ok(existsSync(localPath), `missing ${ref}`)
  }
})

test("service worker is present for installable PWA", async () => {
  const root = process.env.IKANBAN_STATIC_ROOT ?? join(homedir(), ".local/share/ikanban/dist/ikanban")
  const sw = await readFile(join(root, "sw.js"), "utf8")

  assert.match(sw, /workbox|self\.addEventListener/)
})

test("all service worker precache URLs exist", async () => {
  const root = process.env.IKANBAN_STATIC_ROOT ?? join(homedir(), ".local/share/ikanban/dist/ikanban")
  const sw = await readFile(join(root, "sw.js"), "utf8")
  const urls = [...sw.matchAll(/url:"([^"]+)"/g)].map((match) => match[1])

  assert.ok(urls.length > 100)
  const missing = urls.filter((url) => !existsSync(join(root, url)))
  assert.deepEqual(missing, [], `missing service worker assets: ${missing.join(", ")}`)
})

test("service worker precache assets match integrity hashes", async () => {
  const root = process.env.IKANBAN_STATIC_ROOT ?? join(homedir(), ".local/share/ikanban/dist/ikanban")
  const sw = await readFile(join(root, "sw.js"), "utf8")
  const entries = [...sw.matchAll(/\{url:"([^"]+)",revision:[^,]+,integrity:"([^"]+)"\}/g)]
  const mismatches = []

  for (const [, url, integrity] of entries) {
    if (!integrity.startsWith("sha256-")) continue
    const file = join(root, url)
    if (!existsSync(file)) {
      mismatches.push(`${url}: missing`)
      continue
    }
    const digest = createHash("sha256").update(await readFile(file)).digest("base64")
    if (`sha256-${digest}` !== integrity) mismatches.push(`${url}: hash mismatch`)
  }

  assert.deepEqual(mismatches, [], `service worker integrity mismatches: ${mismatches.join(", ")}`)
})

test("index.html uses absolute /ikanban/ asset and PWA paths", async () => {
  const root = process.env.IKANBAN_STATIC_ROOT ?? join(homedir(), ".local/share/ikanban/dist/ikanban")
  const index = await readFile(join(root, "index.html"), "utf8")

  assert.match(index, /src="\/ikanban\/_assets\//)
  assert.doesNotMatch(index, /(?:src|href)="(?:_assets|icons\/|site\.webmanifest)/)
})

test("all _assets references in local JS/CSS exist", async () => {
  const root = process.env.IKANBAN_STATIC_ROOT ?? join(homedir(), ".local/share/ikanban/dist/ikanban")
  const referenced = await extractReferencedAssets(root)
  assert.ok(referenced.length > 0)

  const missing = referenced.filter((ref) => !existsSync(join(root, "_assets", ref)))
  assert.deepEqual(missing, [], `missing iKanban assets: ${missing.join(", ")}`)
})
