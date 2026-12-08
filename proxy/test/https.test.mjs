import { test } from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import https from "node:https"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { startIkanbanProxy } from "../server.mjs"

const execFileAsync = promisify(execFile)

async function makeCertificates() {
  const dir = await mkdtemp(join(tmpdir(), "ikanban-tls-test-"))
  const key = join(dir, "key.pem")
  const cert = join(dir, "cert.pem")
  await execFileAsync("openssl", [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    key,
    "-out",
    cert,
    "-days",
    "1",
    "-subj",
    "/CN=localhost",
  ])
  return { key, cert }
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  return server.address().port
}

async function close(server) {
  if (!server?.listening) return
  await new Promise((resolve) => server.close(resolve))
}

async function httpsRequest(port, path, host = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host,
        port,
        path,
        method: "GET",
        rejectUnauthorized: false,
      },
      (res) => {
        const chunks = []
        res.on("data", (chunk) => chunks.push(chunk))
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
          })
        })
      },
    )
    req.on("error", reject)
    req.end()
  })
}

async function withHttpsProxy(run, { onUpgrade } = {}) {
  const staticRoot = await mkdtemp(join(tmpdir(), "ikanban-https-static-"))
  await mkdir(join(staticRoot, "_assets"), { recursive: true })
  await writeFile(join(staticRoot, "index.html"), "<html>iKanban HTTPS test</html>")

  const backend = http.createServer((req, res) => {
    if (req.url === "/api/ping") {
      res.writeHead(200, { "content-type": "application/json", "x-backend": "https-test" })
      res.end(JSON.stringify({ ok: true }))
      return
    }
    if (req.url === "/api/event") {
      res.writeHead(200, { "content-type": "text/event-stream", "x-backend": "https-sse" })
      res.write("data: 1\n\n")
      setTimeout(() => res.write("data: 2\n\n"), 20)
      setTimeout(() => res.end(), 40)
      return
    }
    res.writeHead(404)
    res.end("backend 404")
  })
  if (onUpgrade) backend.on("upgrade", onUpgrade)

  const backendPort = await listen(backend)
  const tls = await makeCertificates()

  const started = await startIkanbanProxy({
    staticRoot,
    backendUrl: `http://127.0.0.1:${backendPort}`,
    port: 0,
    httpsPort: 0,
    httpsHost: "127.0.0.1",
    tlsCert: tls.cert,
    tlsKey: tls.key,
  })

  try {
    await run({ httpsPort: started.httpsServer.address().port })
  } finally {
    await started.close()
    await close(backend)
  }
}

test("HTTPS listener serves iKanban index", async () => {
  await withHttpsProxy(async ({ httpsPort }) => {
    const res = await httpsRequest(httpsPort, "/ikanban/")
    assert.equal(res.status, 200)
    assert.match(res.headers["content-type"] ?? "", /text\/html/)
    assert.match(res.body, /iKanban HTTPS test/)
  })
})

test("HTTPS listener proxies API requests to the backend", async () => {
  await withHttpsProxy(async ({ httpsPort }) => {
    const res = await httpsRequest(httpsPort, "/api/ping")
    assert.equal(res.status, 200)
    assert.equal(res.headers["x-backend"], "https-test")
    assert.deepEqual(JSON.parse(res.body), { ok: true })
  })
})

test("HTTPS listener streams SSE", async () => {
  await withHttpsProxy(async ({ httpsPort }) => {
    const chunks = []
    await new Promise((resolve, reject) => {
      const req = https.request(
        {
          host: "127.0.0.1",
          port: httpsPort,
          path: "/api/event",
          rejectUnauthorized: false,
        },
        (res) => {
          assert.equal(res.headers["x-backend"], "https-sse")
          res.on("data", (chunk) => chunks.push(chunk.toString()))
          res.on("end", resolve)
        },
      )
      req.on("error", reject)
      req.end()
    })

    assert.equal(chunks.length, 2)
    assert.equal(chunks.join(""), "data: 1\n\ndata: 2\n\n")
  })
})

test("HTTPS listener upgrades WebSocket connections", async () => {
  const onUpgrade = (req, socket) => {
    assert.equal(req.url, "/pty/ws")
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
    socket.once("data", (data) => {
      socket.write(`echo:${data.toString()}`)
      socket.end()
    })
  }

  await withHttpsProxy(
    async ({ httpsPort }) => {
      const reply = await new Promise((resolve, reject) => {
        const req = https.request({
          host: "127.0.0.1",
          port: httpsPort,
          path: "/pty/ws",
          rejectUnauthorized: false,
          headers: { Connection: "Upgrade", Upgrade: "websocket" },
        })
        req.on("upgrade", (_res, socket) => {
          let data = ""
          socket.on("data", (chunk) => {
            data += chunk.toString()
            if (data.includes("echo:hello")) {
              socket.destroy()
              resolve(data)
            }
          })
          socket.on("error", reject)
          socket.write("hello")
        })
        req.on("error", reject)
        req.end()
      })

      assert.match(reply, /echo:hello/)
    },
    { onUpgrade },
  )
})

test("HTTPS bind failure leaves the HTTP listener running", async () => {
  const staticRoot = await mkdtemp(join(tmpdir(), "ikanban-https-bind-"))
  await writeFile(join(staticRoot, "index.html"), "<html>iKanban bind test</html>")
  const occupied = http.createServer((_req, res) => res.end("occupied"))
  const occupiedPort = await listen(occupied)
  const tls = await makeCertificates()

  const started = await startIkanbanProxy({
    staticRoot,
    backendUrl: "http://127.0.0.1:9",
    port: 0,
    httpsPort: occupiedPort,
    httpsHost: "127.0.0.1",
    tlsCert: tls.cert,
    tlsKey: tls.key,
  })

  try {
    assert.equal(started.httpsServer, null)
    assert.ok(started.httpsError)

    const body = await new Promise((resolve, reject) => {
      http
        .get(
          { host: "127.0.0.1", port: started.server.address().port, path: "/ikanban/" },
          (res) => {
            const chunks = []
            res.on("data", (chunk) => chunks.push(chunk))
            res.on("end", () => resolve(Buffer.concat(chunks).toString()))
          },
        )
        .on("error", reject)
    })

    assert.match(body, /iKanban bind test/)
  } finally {
    await started.close()
    await close(occupied)
  }
})

test("HTTPS listener also serves IPv6 when configured", async () => {
  const staticRoot = await mkdtemp(join(tmpdir(), "ikanban-https-ipv6-"))
  await writeFile(join(staticRoot, "index.html"), "<html>iKanban IPv6 test</html>")
  const backend = http.createServer((_req, res) => res.end("backend"))
  const backendPort = await listen(backend)
  const tls = await makeCertificates()

  const started = await startIkanbanProxy({
    staticRoot,
    backendUrl: `http://127.0.0.1:${backendPort}`,
    port: 0,
    httpsPort: 0,
    httpsHosts: ["127.0.0.1", "::1"],
    tlsCert: tls.cert,
    tlsKey: tls.key,
  })

  try {
    const v4 = started.httpsServers.find((server) => server.address().family === "IPv4")
    const v6 = started.httpsServers.find((server) => server.address().family === "IPv6")
    assert.ok(v4, "IPv4 HTTPS listener missing")
    assert.ok(v6, "IPv6 HTTPS listener missing")

    const res = await httpsRequest(v6.address().port, "/ikanban/", "::1")
    assert.equal(res.status, 200)
    assert.match(res.body, /iKanban IPv6 test/)
  } finally {
    await started.close()
    await close(backend)
  }
})

test("startIkanbanProxy rejects incomplete TLS configuration", async () => {
  const staticRoot = await mkdtemp(join(tmpdir(), "ikanban-https-incomplete-"))
  await writeFile(join(staticRoot, "index.html"), "<html>iKanban</html>")

  await assert.rejects(
    startIkanbanProxy({
      staticRoot,
      backendUrl: "http://127.0.0.1:9",
      port: 0,
      httpsPort: 0,
      httpsHost: "127.0.0.1",
    }),
    /IKANBAN_TLS_CERT and IKANBAN_TLS_KEY are required/,
  )
})
