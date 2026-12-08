import { test } from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createIkanbanProxy } from "../server.mjs"

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => resolve(server.address().port))
  })
}

function request(port, path) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path }, (res) => {
        const chunks = []
        res.on("data", (chunk) => chunks.push(chunk))
        res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }))
      })
      .on("error", reject)
  })
}

test("path traversal cannot escape static root", async () => {
  const staticRoot = await mkdtemp(join(tmpdir(), "ikanban-traversal-test-"))
  await writeFile(join(staticRoot, "index.html"), "<html>iKanban traversal test</html>")

  const proxy = createIkanbanProxy({
    staticRoot,
    backendUrl: "http://127.0.0.1:9",
    port: 0,
  })
  const port = await listen(proxy)

  try {
    const res = await request(port, "/ikanban/..%2f..%2f..%2fetc/passwd")
    assert.equal(res.status, 200)
    assert.match(res.body, /iKanban traversal test/)
    assert.doesNotMatch(res.body, /root:/)
  } finally {
    await new Promise((resolve) => proxy.close(resolve))
  }
})
