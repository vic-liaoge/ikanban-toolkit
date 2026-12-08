import { test } from "node:test"
import assert from "node:assert/strict"
import http from "node:http"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createIkanbanProxy, startIkanbanProxy } from "../server.mjs"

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

async function request(port, path, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path, method: options.method ?? "GET", headers: options.headers ?? {} },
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
    if (options.body) req.write(options.body)
    req.end()
  })
}

async function withProxy(run, { onUpgrade } = {}) {
  const staticRoot = await mkdtemp(join(tmpdir(), "ikanban-proxy-test-"))
  await mkdir(join(staticRoot, "_assets"), { recursive: true })
  await writeFile(join(staticRoot, "index.html"), "<html>iKanban test index</html>")
  await writeFile(join(staticRoot, "_assets", "app.js"), "console.log('asset')")

  let receivedAuthorization = null
  let abortClosed = false
  const backend = http.createServer((req, res) => {
    if (req.url === "/api/ping") {
      res.writeHead(207, { "content-type": "application/json", "x-backend": "yes" })
      res.end(JSON.stringify({ ok: true }))
      return
    }
    if (req.url === "/api/event") {
      res.writeHead(200, { "content-type": "text/event-stream", "x-backend": "sse" })
      res.write("data: 1\n\n")
      setTimeout(() => res.write("data: 2\n\n"), 20)
      setTimeout(() => res.end(), 40)
      return
    }
    if (req.url === "/api/headers") {
      receivedAuthorization = req.headers.authorization ?? null
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ authorization: receivedAuthorization }))
      return
    }
    if (req.url === "/api/abort") {
      res.writeHead(200, { "content-type": "text/event-stream" })
      res.write("data: first\n\n")
      res.on("close", () => {
        abortClosed = true
      })
      return
    }
    if (req.url?.startsWith("/api/pty/") && req.url.endsWith("/connect-token")) {
      const origin = req.headers.origin ?? null
      res.writeHead(origin ? 403 : 200, { "content-type": "application/json" })
      res.end(
        JSON.stringify({
          origin,
          ticket: req.headers["x-opencode-ticket"] ?? null,
        }),
      )
      return
    }
    if (req.url?.startsWith("/api/echo")) {
      const chunks = []
      req.on("data", (chunk) => chunks.push(chunk))
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(
          JSON.stringify({
            method: req.method,
            url: req.url,
            body: Buffer.concat(chunks).toString(),
          }),
        )
      })
      return
    }
    res.writeHead(404)
    res.end("backend 404")
  })
  if (onUpgrade) backend.on("upgrade", onUpgrade)

  const backendPort = await listen(backend)
  const proxy = createIkanbanProxy({
    staticRoot,
    backendUrl: `http://127.0.0.1:${backendPort}`,
    port: 0,
  })
  const proxyPort = await listen(proxy)

  try {
    await run({
      proxyPort,
      getReceivedAuthorization: () => receivedAuthorization,
      getAbortClosed: () => abortClosed,
    })
  } finally {
    await close(proxy)
    await close(backend)
  }
}

test("GET / redirects to /ikanban/", async () => {
  await withProxy(async ({ proxyPort }) => {
    const res = await request(proxyPort, "/")
    assert.equal(res.status, 302)
    assert.equal(res.headers.location, "/ikanban/")
  })
})

test("GET /ikanban/ serves index.html", async () => {
  await withProxy(async ({ proxyPort }) => {
    const res = await request(proxyPort, "/ikanban/")
    assert.equal(res.status, 200)
    assert.match(res.body, /iKanban test index/)
  })
})

test("GET /ikanban/_assets/app.js has JavaScript MIME", async () => {
  await withProxy(async ({ proxyPort }) => {
    const res = await request(proxyPort, "/ikanban/_assets/app.js")
    assert.equal(res.status, 200)
    assert.match(res.headers["content-type"] ?? "", /javascript/)
    assert.match(res.body, /console\.log/)
  })
})

test("GET /ikanban/session/abc falls back to index.html", async () => {
  await withProxy(async ({ proxyPort }) => {
    const res = await request(proxyPort, "/ikanban/session/abc")
    assert.equal(res.status, 200)
    assert.match(res.body, /iKanban test index/)
  })
})

test("GET /api/ping proxies status, headers and body from backend", async () => {
  await withProxy(async ({ proxyPort }) => {
    const res = await request(proxyPort, "/api/ping")
    assert.equal(res.status, 207)
    assert.equal(res.headers["x-backend"], "yes")
    assert.deepEqual(JSON.parse(res.body), { ok: true })
  })
})

test("SSE /api/event streams chunks without buffering", async () => {
  await withProxy(async ({ proxyPort }) => {
    const chunks = []
    await new Promise((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port: proxyPort, path: "/api/event" }, (res) => {
          assert.equal(res.headers["x-backend"], "sse")
          res.on("data", (chunk) => chunks.push(chunk.toString()))
          res.on("end", resolve)
        })
        .on("error", reject)
    })
    assert.equal(chunks.length, 2)
    assert.equal(chunks.join(""), "data: 1\n\ndata: 2\n\n")
  })
})

test("WebSocket upgrade reaches backend and pipes frames", async () => {
  const onUpgrade = (req, socket) => {
    assert.equal(req.url, "/pty/ws")
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
    socket.once("data", (data) => {
      socket.write(`echo:${data.toString()}`)
      socket.end()
    })
  }

  await withProxy(
    async ({ proxyPort }) => {
      const reply = await new Promise((resolve, reject) => {
        const req = http.request({
          host: "127.0.0.1",
          port: proxyPort,
          path: "/pty/ws",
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

test("WebSocket upgrade non-101 response is relayed and closed", async () => {
  const onUpgrade = (_req, socket) => {
    socket.end(
      "HTTP/1.1 401 Unauthorized\r\nContent-Type: text/plain\r\nContent-Length: 12\r\n\r\nunauthorized",
    )
  }

  await withProxy(
    async ({ proxyPort }) => {
      const result = await new Promise((resolve, reject) => {
        const req = http.request({
          host: "127.0.0.1",
          port: proxyPort,
          path: "/pty/ws",
          headers: { Connection: "Upgrade", Upgrade: "websocket" },
        })
        const timer = setTimeout(() => reject(new Error("proxy did not relay upgrade failure")), 1000)

        req.on("response", (res) => {
          let body = ""
          res.on("data", (chunk) => {
            body += chunk.toString()
          })
          res.on("end", () => {
            clearTimeout(timer)
            resolve({ status: res.statusCode, body })
          })
        })
        req.on("upgrade", () => {
          clearTimeout(timer)
          reject(new Error("proxy unexpectedly upgraded"))
        })
        req.on("error", (error) => {
          clearTimeout(timer)
          reject(error)
        })
        req.end()
      })

      assert.equal(result.status, 401)
      assert.match(result.body, /unauthorized/)
    },
    { onUpgrade },
  )
})

test("client abort closes upstream SSE request", async () => {
  await withProxy(async ({ proxyPort, getAbortClosed }) => {
    await new Promise((resolve, reject) => {
      const req = http.get({ host: "127.0.0.1", port: proxyPort, path: "/api/abort" }, (res) => {
        res.once("data", () => {
          req.destroy()
          resolve()
        })
      })
      req.on("error", reject)
    })

    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(getAbortClosed(), true)
  })
})

test("POST query and body are forwarded", async () => {
  await withProxy(async ({ proxyPort }) => {
    const res = await request(proxyPort, "/api/echo?x=1&y=2", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "hello",
    })

    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(res.body), {
      method: "POST",
      url: "/api/echo?x=1&y=2",
      body: "hello",
    })
  })
})

test("PTY WebSocket connect strips browser Origin before forwarding", async () => {
  const onUpgrade = (req, socket) => {
    if (req.headers.origin) {
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
      return
    }
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
    socket.once("data", (data) => {
      socket.write(`echo:${data.toString()}`)
      socket.end()
    })
  }

  await withProxy(
    async ({ proxyPort }) => {
      const reply = await new Promise((resolve, reject) => {
        const req = http.request({
          host: "127.0.0.1",
          port: proxyPort,
          path: "/api/pty/pty_test/connect?ticket=test",
          headers: {
            Connection: "Upgrade",
            Upgrade: "websocket",
            Origin: "https://macbook-pro.taild5adee.ts.net:8443",
          },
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
        req.on("response", (res) => reject(new Error(`unexpected ${res.statusCode}`)))
        req.on("error", reject)
        req.end()
      })

      assert.match(reply, /echo:hello/)
    },
    { onUpgrade },
  )
})

test("PTY connect-token strips browser Origin before forwarding", async () => {
  await withProxy(async ({ proxyPort }) => {
    const res = await request(proxyPort, "/api/pty/pty_test/connect-token", {
      method: "POST",
      headers: {
        Origin: "https://macbook-pro.taild5adee.ts.net:8443",
        "x-opencode-ticket": "1",
      },
    })

    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(res.body), { origin: null, ticket: "1" })
  })
})

test("proxy does not inject or echo Authorization headers", async () => {
  const logs = []
  const originalLog = console.log
  const originalWrite = process.stdout.write.bind(process.stdout)
  console.log = (...args) => logs.push(args.join(" "))
  process.stdout.write = (chunk, ...args) => {
    logs.push(String(chunk))
    return true
  }

  try {
    await withProxy(async ({ proxyPort, getReceivedAuthorization }) => {
      const res = await request(proxyPort, "/api/headers", {
        headers: { Authorization: "Basic client-secret" },
      })
      assert.equal(res.status, 200)
      assert.equal(getReceivedAuthorization(), "Basic client-secret")
      assert.deepEqual(JSON.parse(res.body), { authorization: "Basic client-secret" })
      assert.ok(!logs.some((line) => line.includes("client-secret")), "Authorization leaked to logs")
    })
  } finally {
    console.log = originalLog
    process.stdout.write = originalWrite
  }
})

test("startIkanbanProxy exposes close()", async () => {
  const staticRoot = await mkdtemp(join(tmpdir(), "ikanban-start-test-"))
  await writeFile(join(staticRoot, "index.html"), "<html>iKanban start</html>")
  const started = await startIkanbanProxy({
    staticRoot,
    backendUrl: "http://127.0.0.1:9",
    port: 0,
    host: "127.0.0.1",
  })
  assert.equal(typeof started.close, "function")
  await started.close()
})
