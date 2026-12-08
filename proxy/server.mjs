import http from "node:http"
import https from "node:https"
import { execFileSync } from "node:child_process"
import { createReadStream, readFileSync } from "node:fs"
import { stat } from "node:fs/promises"
import { extname, join, normalize, resolve, sep } from "node:path"
import { pathToFileURL } from "node:url"

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".aac": "audio/aac",
  ".map": "application/json; charset=utf-8",
}

function contentType(path) {
  return MIME[extname(path).toLowerCase()] ?? "application/octet-stream"
}

function staticPath(staticRoot, pathname) {
  const relative = decodeURIComponent(pathname).replace(/^\/ikanban\/?/, "")
  const normalized = normalize(relative).replace(/^(\.\.(\/|\\|$))+/, "")
  const root = resolve(staticRoot)
  const target = resolve(root, normalized)

  if (target !== root && !target.startsWith(root + sep)) return null
  return target
}

async function serveStatic(req, res, staticRoot, pathname) {
  const index = join(resolve(staticRoot), "index.html")
  let target = staticPath(staticRoot, pathname) ?? index

  try {
    const info = await stat(target)
    if (info.isDirectory()) target = index
  } catch {
    target = index
  }

  let info
  try {
    info = await stat(target)
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" })
    res.end("iKanban static root missing index.html")
    return
  }

  if (req.method === "HEAD") {
    res.writeHead(200, {
      "content-type": contentType(target),
      "content-length": info.size,
      "cache-control": "no-cache",
    })
    res.end()
    return
  }

  res.writeHead(200, {
    "content-type": contentType(target),
    "content-length": info.size,
    "cache-control": "no-cache",
  })
  createReadStream(target).pipe(res)
}

function proxyTarget(backendUrl, pathname) {
  const base = new URL(backendUrl)
  const target = new URL(pathname, base)
  target.host = base.host
  return target
}

function proxyRequest(req, res, backendUrl) {
  const target = proxyTarget(backendUrl, req.url)
  const headers = { ...req.headers, host: target.host }

  // OpenCode requires a same-origin browser Origin for PTY connect-token.
  // The proxy already authenticates the request and forwards it from the
  // same-origin UI, so omit the upstream Origin for this one endpoint.
  if (/^\/api\/(?:experimental\/persistent-pty|pty)\/[^/]+\/connect-token$/.test(target.pathname)) {
    delete headers.origin
  }

  const upstream = http.request(
    {
      hostname: target.hostname,
      port: target.port || 80,
      path: target.pathname + target.search,
      method: req.method,
      headers,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers)
      upstreamRes.pipe(res)
    },
  )

  const abortUpstream = () => {
    if (!upstream.destroyed) upstream.destroy()
  }

  req.on("aborted", abortUpstream)
  req.on("error", abortUpstream)
  res.on("close", () => {
    if (!res.writableEnded) abortUpstream()
  })
  upstream.on("error", () => {
    abortUpstream()
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain; charset=utf-8" })
    if (!res.writableEnded) res.end("OpenCode upstream unavailable")
  })

  req.pipe(upstream)
}

function upgradeResponse(res) {
  let raw = `HTTP/1.1 ${res.statusCode} ${res.statusMessage ?? ""}\r\n`
  for (const [name, value] of Object.entries(res.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) raw += `${name}: ${item}\r\n`
    } else if (value !== undefined) {
      raw += `${name}: ${value}\r\n`
    }
  }
  return raw + "\r\n"
}

function proxyUpgrade(req, socket, head, backendUrl) {
  const target = proxyTarget(backendUrl, req.url)
  let timer = setTimeout(() => {
    upstream.destroy()
    socket.destroy()
  }, 15000)
  timer.unref?.()

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  const headers = { ...req.headers, host: target.host }
  if (
    /^\/api\/(?:experimental\/persistent-pty|pty)\/[^/]+\/connect$/.test(target.pathname)
  ) {
    delete headers.origin
  }

  const upstream = http.request({
    hostname: target.hostname,
    port: target.port || 80,
    path: target.pathname + target.search,
    method: req.method,
    headers,
  })

  upstream.on("upgrade", (upstreamRes, upstreamSocket, upstreamHead) => {
    clearTimer()
    socket.write(upgradeResponse(upstreamRes))
    if (upstreamHead.length > 0) socket.write(upstreamHead)
    if (head.length > 0) upstreamSocket.write(head)
    upstreamSocket.pipe(socket)
    socket.pipe(upstreamSocket)
    upstreamSocket.on("error", () => socket.destroy())
    upstreamSocket.on("close", () => socket.destroy())
    socket.on("error", () => upstreamSocket.destroy())
    socket.on("close", () => upstreamSocket.destroy())
  })

  upstream.on("response", (upstreamRes) => {
    clearTimer()
    socket.write(upgradeResponse(upstreamRes))
    upstreamRes.pipe(socket)
    upstreamRes.on("end", () => socket.end())
    upstreamRes.on("error", () => socket.destroy())
  })

  upstream.on("error", () => {
    clearTimer()
    socket.destroy()
  })
  socket.on("error", () => {
    clearTimer()
    upstream.destroy()
  })
  socket.on("close", () => {
    clearTimer()
    upstream.destroy()
  })
  upstream.end()
}

function createHandler({ staticRoot, backendUrl }) {
  return (req, res) => {
    if (process.env.IKANBAN_ACCESS_LOG === "1") {
      const startedAt = Date.now()
      res.on("close", () => {
        console.log(
          `${new Date().toISOString()} ${req.method} ${req.url} ${res.statusCode ?? "-"} ${Date.now() - startedAt}ms`,
        )
      })
    }

    let pathname
    try {
      pathname = new URL(req.url, "http://localhost").pathname
    } catch {
      res.writeHead(400, { "content-type": "text/plain; charset=utf-8" })
      res.end("bad request")
      return
    }

    if (pathname === "/") {
      res.writeHead(302, { location: "/ikanban/" })
      res.end()
      return
    }

    if (pathname === "/ikanban" || pathname.startsWith("/ikanban/")) {
      serveStatic(req, res, staticRoot, pathname).catch(() => {
        if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain; charset=utf-8" })
        res.end("static file error")
      })
      return
    }

    proxyRequest(req, res, backendUrl)
  }
}

function attachUpgrade(server, backendUrl) {
  server.on("upgrade", (req, socket, head) => proxyUpgrade(req, socket, head, backendUrl))
  server.on("error", () => {})
}

export function createIkanbanProxy({
  staticRoot = process.env.IKANBAN_STATIC_ROOT,
  backendUrl = process.env.IKANBAN_BACKEND ?? "http://127.0.0.1:4096",
  port = Number(process.env.IKANBAN_PORT ?? 8082),
  host = "127.0.0.1",
} = {}) {
  if (!staticRoot) throw new Error("IKANBAN_STATIC_ROOT is required")

  const server = http.createServer(createHandler({ staticRoot, backendUrl }))
  attachUpgrade(server, backendUrl)
  server.listenPort = port
  server.listenHost = host
  return server
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, host, () => {
      server.removeListener("error", reject)
      resolve()
    })
  })
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server?.listening) {
      resolve()
      return
    }
    server.close(resolve)
  })
}

function resolveHttpsHosts(host) {
  if (host !== "auto") return [host]

  const hosts = []
  const binary = process.env.IKANBAN_TAILSCALE_BIN ?? "/usr/local/bin/tailscale"
  for (const family of ["-4", "-6"]) {
    try {
      const output = execFileSync(binary, ["ip", family], { encoding: "utf8", timeout: 5000 })
      const ip = output.split(/\s+/).find(Boolean)
      if (ip && !hosts.includes(ip)) hosts.push(ip)
    } catch {
      // Try the other family; one healthy listener is better than none.
    }
  }
  return hosts.length > 0 ? hosts : ["127.0.0.1"]
}

export async function startIkanbanProxy(options = {}) {
  const staticRoot = options.staticRoot ?? process.env.IKANBAN_STATIC_ROOT
  const backendUrl = options.backendUrl ?? process.env.IKANBAN_BACKEND ?? "http://127.0.0.1:4096"
  const httpsPort =
    options.httpsPort ?? (process.env.IKANBAN_HTTPS_PORT ? Number(process.env.IKANBAN_HTTPS_PORT) : undefined)
  const httpsHost = options.httpsHost ?? process.env.IKANBAN_HTTPS_HOST ?? "127.0.0.1"
  const httpsHosts = options.httpsHosts ?? resolveHttpsHosts(httpsHost)
  const tlsCert = options.tlsCert ?? process.env.IKANBAN_TLS_CERT
  const tlsKey = options.tlsKey ?? process.env.IKANBAN_TLS_KEY
  const httpsEnabled = httpsPort !== undefined && httpsPort !== null

  if (httpsEnabled && (!tlsCert || !tlsKey)) {
    throw new Error("IKANBAN_TLS_CERT and IKANBAN_TLS_KEY are required when IKANBAN_HTTPS_PORT is set")
  }

  const server = createIkanbanProxy(options)
  const httpsServers = []
  let httpsError = null

  await listen(server, server.listenPort, server.listenHost)

  if (httpsEnabled) {
    const tlsOptions = { cert: readFileSync(tlsCert), key: readFileSync(tlsKey) }
    for (const host of httpsHosts) {
      const candidate = https.createServer(tlsOptions, createHandler({ staticRoot, backendUrl }))
      attachUpgrade(candidate, backendUrl)
      try {
        const listenPort =
          httpsPort === 0 && httpsServers.length > 0 ? httpsServers[0].address().port : httpsPort
        await listen(candidate, listenPort, host)
        httpsServers.push(candidate)
      } catch (error) {
        httpsError = error
        await closeServer(candidate)
      }
    }
  }

  return {
    server,
    httpsServer: httpsServers[0] ?? null,
    httpsServers,
    httpsError,
    close: async () => {
      await Promise.all([
        closeServer(server),
        ...httpsServers.map((httpsServer) => closeServer(httpsServer)),
      ])
    },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startIkanbanProxy()
    .then(({ server, httpsServers, httpsError }) => {
      const httpAddress = server.address()
      console.log(`ikanban-proxy listening on http://${httpAddress.address}:${httpAddress.port}`)
      for (const httpsServer of httpsServers) {
        const httpsAddress = httpsServer.address()
        console.log(`ikanban-proxy listening on https://${httpsAddress.address}:${httpsAddress.port}`)
      }
      if (httpsError) {
        console.error(`ikanban-proxy HTTPS listener warning: ${httpsError.code ?? httpsError.message}`)
      }
    })
    .catch((error) => {
      console.error(`ikanban-proxy failed to start: ${error.code ?? error.message}`)
      process.exitCode = 1
    })
}
