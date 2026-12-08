;(async () => {
  /* __IKANBAN_CORE__ */

  if (window.__ikanbanEnhancementsLoaded) throw new Error("ikanban enhancements already loaded")
  window.__ikanbanEnhancementsLoaded = true

const SERVER_KEY = "ikanban.v2.global.dat:server"
const PREVIEW_CACHE_LIMIT = 20
const PREVIEW_PAGE_LIMIT = 3

const state = {
  sessionID: null,
  messages: [],
  activeId: null,
  locatingId: null,
  locateStartedAt: 0,
  loading: false,
  error: false,
  request: 0,
  source: "api",
  view: "list",
  preview: null,
  previewController: null,
  previewTimer: null,
  previewToken: 0,
  previewCache: new Map(),
  loadAll: null,
  revertID: undefined,
  notice: "",
  noticeUntil: 0,
}

let turnsRefreshTimer = null
let turnsRefreshSessionID = null
let turnsRefreshSignature = ""

const root = document.createElement("div")
root.id = "ikanban-enhancements"
root.dataset.active = "false"
root.innerHTML = `
  <button id="ikanban-turns-toggle" type="button" title="对话轮次">轮次</button>
  <aside id="ikanban-turns-panel" aria-label="对话轮次">
    <header>
      <strong>对话轮次</strong>
      <span id="ikanban-turns-count"></span>
      <button id="ikanban-turns-refresh" type="button" title="刷新轮次">↻</button>
      <button id="ikanban-turns-close" type="button" title="关闭">×</button>
    </header>
    <div id="ikanban-turns-status"></div>
    <button id="ikanban-turns-action" type="button" hidden></button>
    <ol id="ikanban-turns-list"></ol>
    <section id="ikanban-turn-preview" hidden>
      <div id="ikanban-preview-head">
        <button id="ikanban-preview-back" type="button">← 返回轮次</button>
        <span id="ikanban-preview-index"></span>
      </div>
      <div id="ikanban-preview-body"></div>
      <div id="ikanban-preview-actions">
        <button id="ikanban-preview-locate" type="button">在时间线中定位</button>
      </div>
    </section>
  </aside>
  <button id="ikanban-terminal-button" type="button" title="打开终端">&gt;_</button>
`
document.body.append(root)

const list = root.querySelector("#ikanban-turns-list")
const count = root.querySelector("#ikanban-turns-count")
const status = root.querySelector("#ikanban-turns-status")
const action = root.querySelector("#ikanban-turns-action")
const toggle = root.querySelector("#ikanban-turns-toggle")
const close = root.querySelector("#ikanban-turns-close")
const refresh = root.querySelector("#ikanban-turns-refresh")
const terminal = root.querySelector("#ikanban-terminal-button")
const previewEl = root.querySelector("#ikanban-turn-preview")
const previewIndex = root.querySelector("#ikanban-preview-index")
const previewBody = root.querySelector("#ikanban-preview-body")
const previewBack = root.querySelector("#ikanban-preview-back")
const previewLocate = root.querySelector("#ikanban-preview-locate")

const isMobile = () => window.matchMedia("(max-width: 767px)").matches
const previewMode = () =>
  isPreviewMode({
    coarse: window.matchMedia("(pointer: coarse)").matches,
    width: window.innerWidth,
  })
const openStorageKey = "ikanban.enhancements.turns.open"

function setOpen(open) {
  root.dataset.open = String(open)
  toggle.dataset.on = String(open)
  syncRootPadding()
  try {
    localStorage.setItem(openStorageKey, String(open))
  } catch {}
}

function syncRootPadding() {
  document.documentElement.dataset.turnsOpen = String(
    rootHasTurns({
      open: root.dataset.open === "true",
      active: root.dataset.active === "true",
    }),
  )
}

function initialOpen() {
  try {
    const value = localStorage.getItem(openStorageKey)
    if (value === "true") return true
    if (value === "false") return false
  } catch {}
  return !isMobile()
}

function sessionIDFromPath() {
  const match = location.pathname.match(/\/session\/(ses_[^/?#]+)/)
  return match ? decodeURIComponent(match[1]) : null
}

function storeTurns(sessionID) {
  const store = window.__ikanbanTurns
  const turns = store && store[sessionID]
  if (!Array.isArray(turns)) return null
  return turns.map((turn) => ({ id: turn.id, text: normalize(turn.text), rawText: turn.text }))
}

function domTurns() {
  return Array.from(document.querySelectorAll('[data-timeline-row="UserMessage"]'))
    .map((element) => ({
      id: element.getAttribute("data-message-id"),
      text: normalize(element.innerText),
      rawText: element.innerText,
    }))
    .filter((turn) => turn.id && turn.text)
}

function revertedID(sessionID) {
  try {
    return window.__ikanbanRevert?.(sessionID)
  } catch {
    return undefined
  }
}

function serverConfig() {
  try {
    const data = JSON.parse(localStorage.getItem(SERVER_KEY) || "{}")
    const entries = Array.isArray(data.list) ? data.list : []
    for (const entry of entries) {
      const http = entry && entry.http ? entry.http : entry
      if (!http || typeof http !== "object") continue
      const raw = http.url
      if (!raw) continue
      try {
        if (new URL(raw).origin === location.origin) return http
      } catch {}
    }
  } catch {}
  return null
}

function authHeaders() {
  const config = serverConfig()
  if (!config || !config.password) return {}
  const bytes = new TextEncoder().encode(`${config.username || "opencode"}:${config.password}`)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return { Authorization: `Basic ${btoa(binary)}` }
}

function messageURL(sessionID, cursor) {
  const params = new URLSearchParams()
  params.set("type", "user")
  params.set("limit", "200")
  if (cursor) params.set("cursor", cursor)
  else params.set("order", "asc")
  return `/api/session/${encodeURIComponent(sessionID)}/message?${params.toString()}`
}

async function fetchTurns(sessionID) {
  const headers = authHeaders()
  const messages = []
  let cursor = null
  for (let page = 0; page < 25; page += 1) {
    const response = await fetch(messageURL(sessionID, cursor), { headers })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const body = await response.json()
    const data = Array.isArray(body && body.data) ? body.data : []
    for (const message of data) {
      if (message && message.type === "user") {
        messages.push({ id: message.id, text: normalize(message.text), rawText: message.text })
      }
    }
    cursor = body && body.cursor && body.cursor.next
    if (!cursor) break
  }
  return messages
}

function showView() {
  const preview = state.view === "preview"
  list.hidden = preview
  previewEl.hidden = !preview
  status.hidden = preview
  action.hidden = preview
  if (preview) {
    previewIndex.textContent =
      state.preview && state.preview.index >= 0 ? `第 ${state.preview.index + 1} 轮` : "轮次预览"
    previewLocate.disabled = Boolean(state.preview && state.preview.reverted)
    previewLocate.title =
      state.preview && state.preview.reverted ? "该轮已回退，无法在时间线定位" : ""
  }
}

function render(force = false) {
  if (state.activeId && !state.messages.some((turn) => turn.id === state.activeId)) state.activeId = null
  list.textContent = ""
  count.textContent = state.messages.length ? String(state.messages.length) : ""
  const revertID = revertedID(sessionIDFromPath())
  state.revertID = revertID
  for (const [index, message] of state.messages.entries()) {
    const item = document.createElement("li")
    const button = document.createElement("button")
    const reverted = isReverted(message.id, revertID)
    button.type = "button"
    button.className = "ikanban-turn-main"
    button.dataset.turnId = message.id
    button.dataset.reverted = String(reverted)
    button.title = message.text
    button.innerHTML =
      '<span class="ikanban-turn-index"></span><span class="ikanban-turn-text"></span><span class="ikanban-turn-badge" hidden>已回退</span>'
    button.querySelector(".ikanban-turn-index").textContent = String(index + 1)
    button.querySelector(".ikanban-turn-text").textContent = message.text
    button.querySelector(".ikanban-turn-badge").hidden = !reverted
    button.addEventListener("click", () => goToTurn(message, index))
    const interpret = document.createElement("button")
    const interpretLabel = turnInterpretLabel(index)
    interpret.type = "button"
    interpret.className = "ikanban-turn-interpret"
    interpret.textContent = "解读"
    interpret.title = interpretLabel
    interpret.setAttribute("aria-label", interpretLabel)
    interpret.addEventListener("click", () => {
      const open = window.__ikanbanOpenInterpretation
      if (interpretationAction(typeof open === "function") === "open") {
        open(sessionIDFromPath(), message.id)
      } else {
        showNotice("解读组件未加载，请刷新页面")
      }
    })
    item.append(button, interpret)
    list.append(item)
  }
  showView()
  updateStatus()
  markActive()
}

function showNotice(text, duration = 3000) {
  state.notice = text
  state.noticeUntil = Date.now() + duration
  updateStatus()
}

const INTERPRETATION_CACHE_LIMIT = 20
const INTERPRETATION_PAGE_LIMIT = 3
const roundCache = new Map()

const interpretation = {
  open: false,
  sessionID: null,
  messageID: null,
  index: -1,
  userText: "",
  round: null,
  loading: false,
  error: false,
  tab: "timeline",
  expanded: new Set(),
  focusStep: -1,
  subagentState: new Map(),
  showInferred: false,
  fishbonePreview: null,
  fishboneNotice: "",
  fishboneLocating: false,
  request: 0,
  controller: null,
  analysisData: null,
  analysisMeta: null,
  analysisLoading: false,
  analysisStarting: false,
  analysisError: "",
  analysisNotice: "",
  analysisController: null,
  analysisRequest: 0,
  analysisPrompt: "",
  analysisKey: "",
  analysisBlocked: false,
  analysisBlockReason: "",
  analysisFromCache: false,
  analysisContextTokens: 0,
  analysisContextSource: "",
  analysisContextError: "",
  analysisContextLoaded: false,
  analysisContextRequest: 0,
  analysisContextController: null,
  analysisContextPromise: null,
  overlay: null,
  previousFocus: null,
  previousOverflow: "",
  stack: [],
  visited: new Set(),
  childDepth: 0,
  childTitle: "",
  childSessionID: null,
  childTarget: null,
  childLoading: false,
  childError: "",
  childNotice: "",
  childRequest: 0,
  childController: null,
}

function intFirstLine(text) {
  const line = String(text == null ? "" : text)
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find(Boolean)
  return line || ""
}

function intShorten(text, max) {
  const chars = Array.from(String(text == null ? "" : text))
  if (chars.length <= max) return chars.join("")
  return `${chars.slice(0, max).join("")}…`
}

function intStringify(value) {
  if (typeof value === "string") return value
  if (value == null) return ""
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function intInputSummary(input) {
  if (input == null) return "（无参数）"
  if (typeof input === "string") return intShorten(input, 120)
  if (typeof input === "object") {
    for (const key of ["description", "command", "path", "file", "query", "prompt"]) {
      const value = input[key]
      if (typeof value === "string" && value) return intShorten(value, 120)
    }
  }
  return intShorten(intStringify(input).replace(/\s+/g, " "), 120) || "（无参数）"
}

function intStatusText(status) {
  const raw = String(status == null ? "" : status).trim()
  if (!raw) return "未知"
  const labels = {
    completed: "已完成",
    success: "已完成",
    succeeded: "已完成",
    done: "已完成",
    ok: "已完成",
    running: "运行中",
    streaming: "生成中",
    pending: "等待中",
    queued: "排队中",
    error: "失败",
    failed: "失败",
    cancelled: "已取消",
    canceled: "已取消",
    aborted: "已中止",
    timeout: "超时",
    timedout: "超时",
  }
  const label = labels[raw.toLowerCase()]
  if (label) return label
  return /[a-z]/i.test(raw) ? "未知" : raw
}

function intTokenTotal(tokens) {
  return tokenTotal(tokens)
}

function intFormatTokenCount(value) {
  const number = typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
  return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
}

function intFormatCost(cost) {
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost <= 0) return "$0"
  return `$${cost.toFixed(cost < 0.01 ? 4 : 2)}`
}

function intFormatDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return ""
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s`
}

const ANALYSIS_DB_NAME = "ikanban-interpretation"
const ANALYSIS_STORE_NAME = "analyses"
const analysisMemoryCache = new Map()
let analysisDBPromise = null

function analysisDatabase() {
  if (analysisDBPromise) return analysisDBPromise
  analysisDBPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("indexedDB unavailable"))
      return
    }
    let request
    try {
      request = indexedDB.open(ANALYSIS_DB_NAME, 1)
    } catch (error) {
      reject(error)
      return
    }
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(ANALYSIS_STORE_NAME)) {
        db.createObjectStore(ANALYSIS_STORE_NAME, { keyPath: "key" })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error("indexedDB open failed"))
    request.onblocked = () => reject(new Error("indexedDB blocked"))
  })
  analysisDBPromise.catch(() => {
    analysisDBPromise = null
  })
  return analysisDBPromise
}

async function analysisStore(mode, operation) {
  const db = await analysisDatabase()
  return new Promise((resolve, reject) => {
    let transaction
    try {
      transaction = db.transaction(ANALYSIS_STORE_NAME, mode)
    } catch (error) {
      reject(error)
      return
    }
    let request
    try {
      request = operation(transaction.objectStore(ANALYSIS_STORE_NAME))
    } catch (error) {
      reject(error)
      return
    }
    transaction.oncomplete = () => resolve(request ? request.result : undefined)
    transaction.onerror = () => reject(transaction.error || new Error("indexedDB transaction failed"))
    transaction.onabort = () => reject(transaction.error || new Error("indexedDB transaction aborted"))
  })
}

async function analysisCacheGet(key) {
  if (!key) return undefined
  if (analysisMemoryCache.has(key)) return analysisMemoryCache.get(key)
  try {
    const entry = await analysisStore("readonly", (store) => store.get(key))
    if (entry) analysisMemoryCache.set(key, entry)
    return entry
  } catch {
    return undefined
  }
}

async function analysisCachePut(entry) {
  if (!entry || !entry.key) return
  analysisMemoryCache.set(entry.key, entry)
  try {
    await analysisStore("readwrite", (store) => store.put(entry))
  } catch {}
}

async function analysisCacheDeleteSession(sessionID) {
  if (!sessionID) return
  for (const [key, entry] of analysisMemoryCache) {
    if (entry && entry.sessionID === sessionID) analysisMemoryCache.delete(key)
  }
  try {
    const db = await analysisDatabase()
    await new Promise((resolve, reject) => {
      let transaction
      try {
        transaction = db.transaction(ANALYSIS_STORE_NAME, "readwrite")
      } catch (error) {
        reject(error)
        return
      }
      const store = transaction.objectStore(ANALYSIS_STORE_NAME)
      const all = store.getAll()
      all.onsuccess = () => {
        for (const entry of all.result || []) {
          if (entry && entry.sessionID === sessionID) store.delete(entry.key)
        }
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } catch {}
}

function intAnalysisModel(round) {
  const model = round && round.model && typeof round.model === "object" ? round.model : null
  if (!model) return "模型未知"
  return model.name || model.modelID || model.providerID || "模型未知"
}

function intContextLimit(round) {
  const candidates = [round && round.contextLimit, window.__ikanbanContextLimit]
  for (const value of candidates) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value
  }
  return DEFAULT_CONTEXT_LIMIT
}

function intAnalysisAnchor(round) {
  const ids = round && Array.isArray(round.assistantMessageIDs) ? round.assistantMessageIDs.filter(Boolean) : []
  const last = ids.length ? ids[ids.length - 1] : ""
  const steps = round && Array.isArray(round.steps) ? round.steps.length : 0
  return `${last}:${steps}:${tokenTotal(round && round.tokens)}`
}

function intAnalysisCost(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (value && typeof value === "object") {
    const amount = typeof value.total === "number" ? value.total : value.cost
    if (typeof amount === "number" && Number.isFinite(amount)) return amount
  }
  return undefined
}

function intAnalysisTime(timestamp) {
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp <= 0) return ""
  try {
    return new Date(timestamp).toLocaleString("zh-CN", { hour12: false })
  } catch {
    return ""
  }
}

function intAnalysisErrorText(error) {
  const message = error && typeof error.message === "string" ? error.message : ""
  if (message && /[\u4e00-\u9fff]/.test(message)) return message
  return "分析失败，请稍后重试。"
}

function intAnalysisKey(round) {
  const prompt = buildAnalysisPrompt(round)
  interpretation.analysisPrompt = prompt
  const model = round && round.model && typeof round.model === "object" ? round.model : {}
  const roundID = (round && (round.id || round.userMessageID)) || interpretation.messageID || ""
  const key = analysisCacheKey(
    interpretation.sessionID,
    roundID,
    model.providerID || "",
    model.modelID || "",
    intAnalysisAnchor(round),
    prompt,
  )
  interpretation.analysisKey = key
  return key
}

function intApplyAnalysis(entry) {
  if (!entry || !entry.analysis) return
  interpretation.analysisData = entry.analysis
  interpretation.analysisMeta = {
    model: entry.model || intAnalysisModel(interpretation.round),
    createdAt: entry.createdAt || 0,
    tokens: entry.tokens,
    cost: entry.cost,
    fromCache: Boolean(entry.fromCache),
  }
  interpretation.analysisFromCache = Boolean(entry.fromCache)
  interpretation.analysisError = ""
}

function resetAnalysisState() {
  const controller = interpretation.analysisController
  interpretation.analysisRequest += 1
  interpretation.analysisController = null
  if (controller) {
    try {
      controller.abort()
    } catch {}
  }
  const contextController = interpretation.analysisContextController
  interpretation.analysisContextRequest += 1
  interpretation.analysisContextController = null
  interpretation.analysisContextPromise = null
  if (contextController) {
    try {
      contextController.abort()
    } catch {}
  }
  interpretation.analysisData = null
  interpretation.analysisMeta = null
  interpretation.analysisLoading = false
  interpretation.analysisStarting = false
  interpretation.analysisError = ""
  interpretation.analysisNotice = ""
  interpretation.analysisPrompt = ""
  interpretation.analysisKey = ""
  interpretation.analysisBlocked = false
  interpretation.analysisBlockReason = ""
  interpretation.analysisFromCache = false
  interpretation.analysisContextTokens = 0
  interpretation.analysisContextSource = ""
  interpretation.analysisContextError = ""
  interpretation.analysisContextLoaded = false
}

async function restoreAnalysisCache() {
  const round = interpretation.round
  if (!round) return
  const token = interpretation.analysisRequest
  const key = intAnalysisKey(round)
  const cached = await analysisCacheGet(key)
  if (token !== interpretation.analysisRequest) return
  if (interpretation.round !== round) return
  if (interpretation.analysisData || interpretation.analysisLoading) return
  if (!cached || !cached.analysis) {
    renderInterpretation()
    return
  }
  intApplyAnalysis({ ...cached, fromCache: true })
  interpretation.analysisNotice = cached.notice || ""
  renderInterpretation()
}

function intAnalysisContext(round) {
  if (interpretation.analysisContextLoaded && interpretation.analysisContextSource === "session") {
    return { tokens: interpretation.analysisContextTokens, source: "session", warning: "" }
  }
  const tokens = contextTokenCount(round)
  if (!interpretation.analysisContextLoaded) {
    return { tokens, source: "round", warning: "正在读取会话上下文…" }
  }
  return {
    tokens,
    source: "round",
    warning: interpretation.analysisContextError || "按当前轮估算",
  }
}

function ensureAnalysisContext(round) {
  if (!round) return Promise.resolve()
  if (interpretation.analysisContextLoaded && interpretation.analysisContextSource) return Promise.resolve()
  if (interpretation.analysisContextPromise) return interpretation.analysisContextPromise
  const sessionID = interpretation.sessionID
  if (!sessionID) return Promise.resolve()
  const token = ++interpretation.analysisContextRequest
  const controller = new AbortController()
  interpretation.analysisContextController = controller
  const promise = (async () => {
    try {
      const response = await fetch(`/api/session/${encodeURIComponent(sessionID)}/context`, {
        headers: authHeaders(),
        signal: controller.signal,
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      let body
      try {
        body = await response.json()
      } catch {
        throw new Error("invalid context response")
      }
      const tokens = sessionContextTokens(body)
      if (!(tokens > 0)) throw new Error("empty context")
      if (token !== interpretation.analysisContextRequest) return
      interpretation.analysisContextTokens = tokens
      interpretation.analysisContextSource = "session"
      interpretation.analysisContextError = ""
      interpretation.analysisContextLoaded = true
    } catch (error) {
      if (token !== interpretation.analysisContextRequest) return
      if (error && error.name === "AbortError") return
      interpretation.analysisContextTokens = contextTokenCount(round)
      interpretation.analysisContextSource = "round"
      interpretation.analysisContextError = "按当前轮估算"
      interpretation.analysisContextLoaded = true
    } finally {
      if (interpretation.analysisContextController === controller) interpretation.analysisContextController = null
    }
    if (token !== interpretation.analysisContextRequest) return
    if (interpretation.open && interpretation.overlay) renderInterpretation()
  })()
  interpretation.analysisContextPromise = promise
  promise.finally(() => {
    if (interpretation.analysisContextPromise === promise) interpretation.analysisContextPromise = null
  })
  return promise
}

function analysisRequestCurrent(request, round) {
  return (
    request === interpretation.analysisRequest &&
    interpretation.round === round &&
    interpretation.open === true &&
    Boolean(interpretation.overlay)
  )
}

function cancelAnalysis() {
  const controller = interpretation.analysisController
  interpretation.analysisRequest += 1
  interpretation.analysisController = null
  if (controller) {
    try {
      controller.abort()
    } catch {}
  }
  interpretation.analysisLoading = false
  interpretation.analysisStarting = false
  interpretation.analysisError = ""
  interpretation.analysisNotice = "已取消；若已产生费用会计入本会话"
  renderInterpretation()
}

async function clearSessionAnalysisCache() {
  const sessionID = interpretation.sessionID
  if (!sessionID) return
  const controller = interpretation.analysisController
  interpretation.analysisRequest += 1
  interpretation.analysisController = null
  if (controller) {
    try {
      controller.abort()
    } catch {}
  }
  await analysisCacheDeleteSession(sessionID)
  interpretation.analysisData = null
  interpretation.analysisMeta = null
  interpretation.analysisFromCache = false
  interpretation.analysisLoading = false
  interpretation.analysisStarting = false
  interpretation.analysisError = ""
  interpretation.analysisNotice = "已清除本会话分析缓存"
  renderInterpretation()
}

function analysisHasToolCalls(data) {
  if (!data || typeof data !== "object") return false
  if (Array.isArray(data.toolCalls) && data.toolCalls.length) return true
  if (Array.isArray(data.tool_calls) && data.tool_calls.length) return true
  if (Array.isArray(data.parts)) {
    for (const part of data.parts) {
      if (!part || typeof part !== "object") continue
      if (part.type === "tool" || part.type === "tool-call" || part.type === "tool_call") return true
      if (part.kind === "tool") return true
      if (part.function && typeof part.function === "object") return true
    }
  }
  return false
}

async function postAnalysisRequest(sessionID, prompt, signal) {
  const headers = { ...authHeaders(), "Content-Type": "application/json" }
  const response = await fetch(`/api/session/${encodeURIComponent(sessionID)}/generate`, {
    method: "POST",
    headers,
    body: JSON.stringify({ prompt }),
    signal,
  })
  if (!response.ok) throw new Error(`分析请求失败（HTTP ${response.status}）`)
  let body
  try {
    body = await response.json()
  } catch {
    throw new Error("分析接口返回内容无法解析。")
  }
  const data = body && body.data && typeof body.data === "object" ? body.data : null
  const toolCalls = analysisHasToolCalls(data)
  const text = toolCalls ? "" : data && typeof data.text === "string" ? data.text : ""
  return { text, tokens: data ? data.tokens : undefined, cost: data ? data.cost : undefined, toolCalls }
}

async function runAnalysis(force = false) {
  if (interpretation.stack.length > 0) {
    interpretation.childNotice = "子会话只读，不在此处分析"
    renderInterpretation()
    return
  }
  if (interpretation.childLoading) return
  if (interpretation.analysisLoading || interpretation.analysisStarting) return
  const round = interpretation.round
  if (!round) return
  const sessionID = interpretation.sessionID
  const request = ++interpretation.analysisRequest
  interpretation.analysisStarting = true
  let controller = null
  try {
    await ensureAnalysisContext(round)
    if (!analysisRequestCurrent(request, round)) return
    const prompt = buildAnalysisPrompt(round)
    interpretation.analysisPrompt = prompt
    const contextTokens = intAnalysisContext(round).tokens
    const estimatedInput = analysisEstimatedInput(contextTokens, prompt)
    const block = shouldBlockAnalysis(contextTokens, intContextLimit(round), estimatedInput)
    if (block.blocked) {
      interpretation.analysisBlocked = true
      interpretation.analysisBlockReason = block.reason || ""
      interpretation.analysisError = ""
      interpretation.analysisNotice = block.reason || "长会话保护已启用，暂不分析。"
      renderInterpretation()
      return
    }
    const key = intAnalysisKey(round)
    if (!force) {
      const cached = await analysisCacheGet(key)
      if (!analysisRequestCurrent(request, round)) return
      if (cached && cached.analysis) {
        intApplyAnalysis({ ...cached, fromCache: true })
        interpretation.analysisNotice = cached.notice || ""
        renderInterpretation()
        return
      }
    }
    if (!analysisRequestCurrent(request, round)) return
    controller = new AbortController()
    interpretation.analysisController = controller
    interpretation.analysisLoading = true
    interpretation.analysisStarting = false
    interpretation.analysisError = ""
    interpretation.analysisNotice = ""
    renderInterpretation()
    let result = await postAnalysisRequest(sessionID, prompt, controller.signal)
    if (!analysisRequestCurrent(request, round)) return
    let parsed = parseAnalysis(result.text)
    if (!parsed) {
      const strictPrompt = buildAnalysisPrompt(round, { strict: true })
      result = await postAnalysisRequest(sessionID, strictPrompt, controller.signal)
      if (!analysisRequestCurrent(request, round)) return
      parsed = parseAnalysis(result.text)
    }
    if (!parsed) throw new Error("分析结果不是有效 JSON，请重试。")
    const validated = validateAnalysis(parsed, round)
    if (!validated.analysis || !validated.analysis.nodes.length) {
      throw new Error("分析结果没有通过当前轮证据校验，请重试。")
    }
    if (!analysisRequestCurrent(request, round)) return
    const model = round.model && typeof round.model === "object" ? round.model : {}
    const entry = {
      key,
      sessionID,
      roundID: round.id || round.userMessageID || interpretation.messageID || "",
      providerID: model.providerID || "",
      modelID: model.modelID || "",
      historyAnchor: intAnalysisAnchor(round),
      analysis: validated.analysis,
      createdAt: Date.now(),
      model: intAnalysisModel(round),
      tokens: result.tokens,
      cost: intAnalysisCost(result.cost),
      rejected: validated.rejected,
      notice: validated.rejected > 0 ? `已丢弃 ${validated.rejected} 个缺少当前轮证据的节点。` : "",
    }
    await analysisCachePut(entry)
    if (!analysisRequestCurrent(request, round)) return
    intApplyAnalysis({ ...entry, fromCache: false })
    interpretation.analysisLoading = false
    interpretation.analysisError = ""
    interpretation.analysisNotice = entry.notice
    renderInterpretation()
  } catch (error) {
    if (!analysisRequestCurrent(request, round)) return
    interpretation.analysisLoading = false
    if (error && error.name === "AbortError") {
      interpretation.analysisError = ""
      interpretation.analysisNotice = "已取消；若已产生费用会计入本会话"
    } else {
      interpretation.analysisError = intAnalysisErrorText(error)
      interpretation.analysisNotice = ""
    }
    renderInterpretation()
  } finally {
    if (controller && interpretation.analysisController === controller) interpretation.analysisController = null
    if (request === interpretation.analysisRequest) interpretation.analysisStarting = false
  }
}

function openAnalysisEvidence(evidenceID) {
  if (!evidenceID) return
  const resolved = resolveEvidence(interpretation.round, evidenceID)
  interpretation.tab = "fishbone"
  interpretation.fishbonePreview = {
    evidenceID,
    messageID: resolved ? resolved.messageID : undefined,
    partID: resolved ? resolved.partID : null,
  }
  interpretation.fishboneNotice = ""
  renderInterpretation()
}

function updateAnalysisChrome() {
  const overlay = interpretation.overlay
  if (!overlay) return
  const hint = overlay.querySelector("#ikanban-analysis-hint")
  const run = overlay.querySelector("#ikanban-analysis-run")
  const cancel = overlay.querySelector("#ikanban-analysis-cancel")
  const regen = overlay.querySelector("#ikanban-analysis-regen")
  const clear = overlay.querySelector("#ikanban-analysis-clear")
  const noticeEl = overlay.querySelector("#ikanban-analysis-notice")
  if (!hint || !run || !cancel || !regen || !clear || !noticeEl) return
  if (interpretation.stack.length > 0) {
    hint.textContent = "子会话只读，不在此处分析"
    run.hidden = false
    run.disabled = true
    run.textContent = "分析本轮"
    run.title = "子会话只读，不在此处分析"
    cancel.hidden = true
    regen.hidden = true
    clear.hidden = true
    noticeEl.hidden = true
    noticeEl.textContent = ""
    return
  }
  if (interpretation.childLoading) {
    hint.textContent = "正在读取子会话…"
    run.hidden = false
    run.disabled = true
    run.textContent = "分析本轮"
    run.title = "正在读取子会话，请稍后再试"
    cancel.hidden = true
    regen.hidden = true
    clear.hidden = true
    noticeEl.hidden = true
    noticeEl.textContent = ""
    return
  }
  run.title = ""
  const round = interpretation.round
  if (!round) {
    hint.textContent = ""
    run.disabled = true
    run.hidden = false
    run.textContent = "分析本轮"
    cancel.hidden = true
    regen.hidden = true
    clear.hidden = true
    noticeEl.hidden = true
    noticeEl.textContent = ""
    return
  }
  const prompt = interpretation.analysisPrompt || buildAnalysisPrompt(round)
  interpretation.analysisPrompt = prompt
  const context = intAnalysisContext(round)
  const contextTokens = context.tokens
  const limit = intContextLimit(round)
  const estimatedInput = analysisEstimatedInput(contextTokens, prompt)
  const block = shouldBlockAnalysis(contextTokens, limit, estimatedInput)
  interpretation.analysisBlocked = block.blocked
  interpretation.analysisBlockReason = block.reason || ""
  const model = intAnalysisModel(round)
  const usage = context.warning
    ? `上下文约 ${contextTokens}/${limit}（${context.warning}）`
    : `上下文 ${contextTokens}/${limit}`
  if (block.blocked) {
    hint.textContent = `${model} · ${usage} · 分析费用计入本会话统计 · ${block.reason}`
  } else {
    hint.textContent = `${model} · ${usage} · 分析费用计入本会话统计 · 费用以实际为准`
  }
  const hasData = Boolean(interpretation.analysisData)
  if (interpretation.analysisLoading) {
    run.hidden = false
    run.disabled = true
    run.textContent = "分析中…"
    cancel.hidden = false
    regen.hidden = true
    clear.hidden = !hasData
  } else {
    run.hidden = hasData
    run.disabled = block.blocked
    run.textContent = "分析本轮"
    cancel.hidden = true
    regen.hidden = !hasData
    regen.disabled = block.blocked
    clear.hidden = !hasData
  }
  const notice = interpretation.analysisError || interpretation.analysisNotice
  noticeEl.hidden = !notice
  noticeEl.textContent = notice
  noticeEl.dataset.tone = interpretation.analysisError ? "error" : "info"
}

function intStepKey(step) {
  return `${step.messageID || ""}:${step.id || step.kind}`
}

function intTarget(sessionID, messageID) {
  let turns = state.sessionID === sessionID ? state.messages : []
  let index = turns.findIndex((turn) => turn && turn.id === messageID)
  if (index < 0) {
    turns = domTurns()
    index = turns.findIndex((turn) => turn && turn.id === messageID)
  }
  const turn = index >= 0 ? turns[index] : null
  return {
    index,
    userText: turn ? turn.rawText || turn.text || "" : "",
  }
}

function cacheRound(key, round) {
  if (roundCache.has(key)) roundCache.delete(key)
  if (roundCache.size >= INTERPRETATION_CACHE_LIMIT) {
    const first = roundCache.keys().next().value
    if (first) roundCache.delete(first)
  }
  roundCache.set(key, round)
}

function createInterpretationOverlay() {
  const overlay = document.createElement("div")
  overlay.id = "ikanban-interpretation-overlay"
  overlay.setAttribute("role", "dialog")
  overlay.setAttribute("aria-modal", "true")
  overlay.setAttribute("aria-labelledby", "ikanban-interpretation-title")
  overlay.innerHTML = `
    <div class="ikanban-int-backdrop"></div>
    <section class="ikanban-int-panel">
      <header class="ikanban-int-head">
        <div class="ikanban-int-heading">
          <div id="ikanban-interpretation-breadcrumb" class="ikanban-int-breadcrumb" hidden></div>
          <strong id="ikanban-interpretation-title">解读</strong>
          <span id="ikanban-interpretation-meta"></span>
        </div>
        <button id="ikanban-interpretation-back" type="button" hidden>← 返回父轮次</button>
        <button id="ikanban-interpretation-close" type="button" aria-label="关闭解读" title="关闭">×</button>
      </header>
      <div class="ikanban-int-tabs" role="tablist" aria-label="解读视图">
        <button type="button" role="tab" data-int-tab="timeline" aria-selected="true">时间线</button>
        <button type="button" role="tab" data-int-tab="mindmap" aria-selected="false">脑图</button>
        <button type="button" role="tab" data-int-tab="fishbone" aria-selected="false">鱼骨图</button>
      </div>
      <div class="ikanban-int-body" id="ikanban-interpretation-body"></div>
      <footer class="ikanban-int-analysis">
        <div class="ikanban-int-analysis-row">
          <span id="ikanban-analysis-hint" class="ikanban-int-analysis-hint"></span>
          <div class="ikanban-int-analysis-actions">
            <button id="ikanban-analysis-run" type="button">分析本轮</button>
            <button id="ikanban-analysis-cancel" type="button" hidden>取消</button>
            <button id="ikanban-analysis-regen" type="button" hidden>重新生成</button>
            <button id="ikanban-analysis-clear" type="button" hidden>清除本会话分析缓存</button>
          </div>
        </div>
        <div id="ikanban-analysis-notice" class="ikanban-int-analysis-notice" hidden></div>
      </footer>
    </section>
  `
  overlay.querySelector("#ikanban-interpretation-back").addEventListener("click", () => closeChildSession())
  overlay.querySelector("#ikanban-interpretation-close").addEventListener("click", () => closeInterpretation())
  overlay.querySelector(".ikanban-int-backdrop").addEventListener("click", () => closeInterpretation())
  overlay.querySelector("#ikanban-analysis-run").addEventListener("click", () => runAnalysis(false))
  overlay.querySelector("#ikanban-analysis-regen").addEventListener("click", () => runAnalysis(true))
  overlay.querySelector("#ikanban-analysis-cancel").addEventListener("click", () => cancelAnalysis())
  overlay.querySelector("#ikanban-analysis-clear").addEventListener("click", () => clearSessionAnalysisCache())
  for (const button of overlay.querySelectorAll("[data-int-tab]")) {
    button.addEventListener("click", () => {
      if (interpretation.tab !== button.dataset.intTab) {
        interpretation.fishbonePreview = null
        interpretation.fishboneNotice = ""
      }
      interpretation.tab = button.dataset.intTab
      renderInterpretation()
    })
  }
  return overlay
}

function updateInterpretationChrome() {
  const overlay = interpretation.overlay
  if (!overlay) return
  const title = overlay.querySelector("#ikanban-interpretation-title")
  const meta = overlay.querySelector("#ikanban-interpretation-meta")
  const crumb = overlay.querySelector("#ikanban-interpretation-breadcrumb")
  const back = overlay.querySelector("#ikanban-interpretation-back")
  const inChild = interpretation.stack.length > 0
  if (title) {
    title.textContent = inChild
      ? "解读 · 子会话"
      : interpretation.index >= 0
        ? `解读 · 第 ${interpretation.index + 1} 轮`
        : "解读 · 当前轮"
  }
  if (crumb) {
    crumb.hidden = !inChild
    crumb.textContent = inChild
      ? ["父轮次", ...interpretation.stack.map((entry) => entry.title || "子会话")].join(" / ")
      : ""
  }
  if (back) {
    back.hidden = !inChild
    back.disabled = !inChild
  }
  if (meta) {
    const round = interpretation.round
    if (round) {
      const contextTokens = roundContextTokens(round)
      meta.textContent = `${round.steps.length} 步 · 上下文 ${intFormatTokenCount(contextTokens)} Token`
    } else {
      meta.textContent = ""
    }
  }
  for (const tab of overlay.querySelectorAll("[data-int-tab]")) {
    const selected = tab.dataset.intTab === interpretation.tab
    tab.dataset.active = String(selected)
    tab.setAttribute("aria-selected", String(selected))
  }
  updateAnalysisChrome()
}

function renderAnalysisNode(node) {
  const item = document.createElement("li")
  item.className = "ikanban-int-analysis-node"
  const head = document.createElement("div")
  head.className = "ikanban-int-analysis-node-head"
  const title = document.createElement("strong")
  title.textContent = node.title || "分析节点"
  const branch = ANALYSIS_BRANCHES.find((entry) => entry.key === node.branch)
  const badge = document.createElement("span")
  badge.className = "ikanban-int-analysis-badge"
  badge.textContent = branch ? branch.label : "证据"
  const confidence = document.createElement("span")
  confidence.className = "ikanban-int-analysis-confidence"
  confidence.textContent = `置信度 ${Math.round((node.confidence || 0) * 100)}%`
  head.append(title, badge, confidence)
  item.append(head)
  if (node.detail) {
    const detail = document.createElement("p")
    detail.className = "ikanban-int-analysis-detail"
    detail.textContent = node.detail
    item.append(detail)
  }
  const evidence = document.createElement("div")
  evidence.className = "ikanban-int-analysis-evidence"
  for (const id of node.evidence || []) {
    const button = document.createElement("button")
    button.type = "button"
    button.textContent = `证据 ${id}`
    button.title = "在鱼骨图中查看该证据"
    button.addEventListener("click", () => openAnalysisEvidence(id))
    evidence.append(button)
  }
  item.append(evidence)
  return item
}

function renderAnalysisResult() {
  const data = interpretation.analysisData
  if (!data) return null
  const meta = interpretation.analysisMeta || {}
  const result = document.createElement("section")
  result.className = "ikanban-int-analysis-result"
  const head = document.createElement("div")
  head.className = "ikanban-int-analysis-result-head"
  const title = document.createElement("strong")
  title.textContent = "AI 分析"
  const metaEl = document.createElement("span")
  metaEl.className = "ikanban-int-analysis-meta"
  const bits = []
  if (meta.model) bits.push(meta.model)
  const time = intAnalysisTime(meta.createdAt)
  if (time) bits.push(`${meta.fromCache ? "缓存于" : "生成于"} ${time}`)
  if (meta.tokens != null) bits.push(`${tokenTotal(meta.tokens)} Token`)
  bits.push(typeof meta.cost === "number" && Number.isFinite(meta.cost) ? `费用 ${intFormatCost(meta.cost)}` : "费用以实际为准")
  metaEl.textContent = bits.join(" · ")
  head.append(title, metaEl)
  if (meta.fromCache) {
    const badge = document.createElement("span")
    badge.className = "ikanban-int-analysis-cache"
    badge.textContent = "缓存"
    head.append(badge)
  }
  result.append(head)

  if (data.summary) {
    const summary = document.createElement("p")
    summary.className = "ikanban-int-analysis-summary"
    summary.textContent = data.summary
    result.append(summary)
  }

  if (!data.nodes || !data.nodes.length) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = "分析结果没有通过当前轮证据校验的节点。"
    result.append(note)
    return result
  }

  const { high, low } = partitionAnalysisNodes(data.nodes)
  if (high.length) {
    const list = document.createElement("ol")
    list.className = "ikanban-int-analysis-nodes"
    for (const node of high) list.append(renderAnalysisNode(node))
    result.append(list)
  }
  if (low.length) {
    if (!high.length) {
      const note = document.createElement("div")
      note.className = "ikanban-int-note"
      note.textContent = "当前结果均为低置信度推断，请结合下方证据判断。"
      result.append(note)
    }
    const details = document.createElement("details")
    details.className = "ikanban-int-low-confidence"
    const summary = document.createElement("summary")
    summary.textContent = `低置信度推断 (${low.length})`
    const lowList = document.createElement("ol")
    lowList.className = "ikanban-int-analysis-nodes"
    for (const node of low) lowList.append(renderAnalysisNode(node))
    details.append(summary, lowList)
    result.append(details)
  }

  const branchSection = document.createElement("div")
  branchSection.className = "ikanban-int-analysis-branches"
  const branchTitle = document.createElement("div")
  branchTitle.className = "ikanban-int-analysis-branch-title"
  branchTitle.textContent = "鱼骨分支"
  branchSection.append(branchTitle)
  const grid = document.createElement("div")
  grid.className = "ikanban-int-analysis-branch-grid"
  let branchCount = 0
  for (const branch of ANALYSIS_BRANCHES) {
    const items = data.nodes.filter((node) => node.branch === branch.key)
    if (!items.length) continue
    branchCount += 1
    const block = document.createElement("div")
    block.className = "ikanban-int-analysis-branch"
    const label = document.createElement("div")
    label.className = "ikanban-int-analysis-branch-label"
    label.textContent = `${branch.label}（${items.length}）`
    block.append(label)
    for (const node of items) {
      const button = document.createElement("button")
      button.type = "button"
      button.className = "ikanban-int-analysis-branch-item"
      button.textContent = node.title
      button.title = node.detail || node.title
      button.addEventListener("click", () => openAnalysisEvidence((node.evidence || [])[0]))
      block.append(button)
    }
    grid.append(block)
  }
  if (branchCount) {
    branchSection.append(grid)
  } else {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = "暂无可归入鱼骨分支的节点。"
    branchSection.append(note)
  }
  result.append(branchSection)
  return result
}

function renderInterpretation() {
  updateInterpretationChrome()
  const overlay = interpretation.overlay
  if (!overlay) return
  const body = overlay.querySelector("#ikanban-interpretation-body")
  if (!body) return
  body.textContent = ""
  if (interpretation.childLoading) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = "正在读取子会话…"
    body.append(note)
    return
  }
  if (interpretation.childError) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note ikanban-int-error"
    note.textContent = interpretation.childError
    const target = interpretation.childTarget
    if (target && target.sessionID) {
      const retry = document.createElement("button")
      retry.type = "button"
      retry.textContent = "重试"
      retry.addEventListener("click", () => openChildSession(target.sessionID, target.title))
      note.append(retry)
    }
    body.append(note)
    return
  }
  if (interpretation.loading) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = "正在加载该轮内容…"
    body.append(note)
    return
  }
  if (interpretation.error) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note ikanban-int-error"
    note.textContent = "该轮加载失败。"
    const retry = document.createElement("button")
    retry.type = "button"
    retry.textContent = "重试"
    retry.addEventListener("click", () => loadInterpretationRound(true))
    note.append(retry)
    body.append(note)
    return
  }
  const round = interpretation.round
  if (!round) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = "暂无可展示的内容。"
    body.append(note)
    return
  }
  const analysis = renderAnalysisResult()
  if (analysis) body.append(analysis)
  if (interpretation.childNotice) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = interpretation.childNotice
    body.insertBefore(note, body.firstChild)
  }
  body.append(
    interpretation.tab === "mindmap"
      ? renderMindmap(round)
      : interpretation.tab === "fishbone"
        ? renderFishbone(round)
        : renderTimeline(round),
  )
}

function openInterpretation(sessionID, messageID) {
  if (!sessionID || !messageID) {
    showNotice("无法定位该轮")
    return
  }
  const target = intTarget(sessionID, messageID)
  interpretation.sessionID = sessionID
  interpretation.messageID = messageID
  interpretation.index = target.index
  interpretation.userText = target.userText
  interpretation.round = null
  interpretation.loading = true
  interpretation.error = false
  interpretation.tab = "timeline"
  interpretation.expanded = new Set()
  interpretation.focusStep = -1
  interpretation.subagentState = new Map()
  interpretation.showInferred = false
  interpretation.fishbonePreview = null
  interpretation.fishboneNotice = ""
  interpretation.fishboneLocating = false
  resetAnalysisState()
  interpretation.stack = []
  interpretation.visited = new Set(sessionID ? [sessionID] : [])
  interpretation.childDepth = 0
  interpretation.childTitle = ""
  interpretation.childSessionID = null
  interpretation.childTarget = null
  interpretation.childLoading = false
  interpretation.childError = ""
  interpretation.childNotice = ""
  interpretation.childRequest += 1
  if (interpretation.childController) {
    try {
      interpretation.childController.abort()
    } catch {}
    interpretation.childController = null
  }

  const existing = document.getElementById("ikanban-interpretation-overlay")
  if (existing) {
    interpretation.overlay = existing
  } else {
    interpretation.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    interpretation.previousOverflow = document.body.style.overflow
    interpretation.overlay = createInterpretationOverlay()
    document.body.append(interpretation.overlay)
    document.body.style.overflow = "hidden"
    interpretation.open = true
  }
  renderInterpretation()
  const closeButton = interpretation.overlay.querySelector("#ikanban-interpretation-close")
  if (closeButton) closeButton.focus()
  loadInterpretationRound(false)
}

function closeInterpretation(options = {}) {
  if (!interpretation.open && !interpretation.overlay) return
  interpretation.open = false
  interpretation.request += 1
  if (interpretation.controller) {
    try {
      interpretation.controller.abort()
    } catch {}
    interpretation.controller = null
  }
  interpretation.analysisRequest += 1
  if (interpretation.analysisController) {
    try {
      interpretation.analysisController.abort()
    } catch {}
    interpretation.analysisController = null
  }
  interpretation.analysisContextRequest += 1
  if (interpretation.analysisContextController) {
    try {
      interpretation.analysisContextController.abort()
    } catch {}
    interpretation.analysisContextController = null
  }
  interpretation.analysisContextPromise = null
  interpretation.analysisLoading = false
  interpretation.analysisStarting = false
  interpretation.childRequest += 1
  if (interpretation.childController) {
    try {
      interpretation.childController.abort()
    } catch {}
    interpretation.childController = null
  }
  interpretation.stack = []
  interpretation.visited = new Set()
  interpretation.childDepth = 0
  interpretation.childTitle = ""
  interpretation.childSessionID = null
  interpretation.childTarget = null
  interpretation.childLoading = false
  interpretation.childError = ""
  interpretation.childNotice = ""
  if (interpretation.overlay) {
    interpretation.overlay.remove()
    interpretation.overlay = null
  }
  document.body.style.overflow = interpretation.previousOverflow || ""
  if (options.restoreFocus !== false) {
    const previous = interpretation.previousFocus
    if (previous && document.contains(previous) && typeof previous.focus === "function") previous.focus()
  }
  interpretation.previousFocus = null
}

async function loadInterpretationRound(force = false) {
  const sessionID = interpretation.sessionID
  const messageID = interpretation.messageID
  if (!sessionID || !messageID) return
  const key = `${sessionID}:${messageID}`
  if (!force && roundCache.has(key)) {
    interpretation.round = roundCache.get(key)
    interpretation.loading = false
    interpretation.error = false
    renderInterpretation()
    void restoreAnalysisCache()
    void ensureAnalysisContext(interpretation.round)
    return
  }
  if (interpretation.controller) {
    try {
      interpretation.controller.abort()
    } catch {}
  }
  const token = ++interpretation.request
  const controller = new AbortController()
  interpretation.controller = controller
  interpretation.loading = true
  interpretation.error = false
  renderInterpretation()
  try {
    const headers = authHeaders()
    const messages = [
      { id: messageID, type: "user", content: [{ type: "text", text: interpretation.userText || "" }] },
    ]
    let cursor = buildAscCursor(messageID)
    let sawNextUser = false
    for (let page = 0; page < INTERPRETATION_PAGE_LIMIT; page += 1) {
      const response = await fetch(
        `/api/session/${encodeURIComponent(sessionID)}/message?limit=200&cursor=${encodeURIComponent(cursor)}`,
        { headers, signal: controller.signal },
      )
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const result = await response.json()
      const data = Array.isArray(result && result.data) ? result.data : []
      for (const message of data) {
        if (!message || typeof message !== "object") continue
        if (message.type === "user") {
          if (message.id === messageID) continue
          sawNextUser = true
          break
        }
        messages.push(message)
      }
      if (sawNextUser) break
      const next = result && result.cursor && result.cursor.next
      if (!next) {
        sawNextUser = true
        break
      }
      cursor = next
    }
    if (token !== interpretation.request) return
    const round = buildRound(messages, messageID)
    if (!round) throw new Error("round not found")
    if (!sawNextUser) round.truncated = true
    cacheRound(key, round)
    interpretation.round = round
    interpretation.loading = false
    interpretation.error = false
    renderInterpretation()
    void restoreAnalysisCache()
    void ensureAnalysisContext(round)
  } catch (error) {
    if (token !== interpretation.request) return
    if (error && error.name === "AbortError") return
    interpretation.loading = false
    interpretation.error = true
    renderInterpretation()
  } finally {
    if (interpretation.controller === controller) interpretation.controller = null
  }
}

function renderTimeline(round) {
  const wrap = document.createElement("div")
  wrap.className = "ikanban-int-timeline"

  const user = document.createElement("section")
  user.className = "ikanban-int-user"
  const userLabel = document.createElement("div")
  userLabel.className = "ikanban-int-user-label"
  userLabel.textContent = "本轮问题"
  const userText = document.createElement("div")
  userText.className = "ikanban-int-user-text"
  userText.textContent = round.user && round.user.text ? round.user.text : "（无文本）"
  user.append(userLabel, userText)
  wrap.append(user)

  if (round.truncated) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = "该轮较长，仅显示前 3 页内容。"
    wrap.append(note)
  }
  if (!round.steps.length) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = "该轮暂无助手步骤。"
    wrap.append(note)
    return wrap
  }

  for (const step of round.steps) {
    if (step.kind === "reasoning") wrap.append(renderReasoningStep(step))
    else if (step.kind === "tool") {
      if (step.subagent) wrap.append(renderSubagentStep(step))
      else wrap.append(renderToolStep(step))
    } else if (step.kind === "text") wrap.append(renderTextStep(step))
  }
  return wrap
}

function createStepBlock(kind) {
  const block = document.createElement("section")
  block.className = `ikanban-int-step ikanban-int-${kind}`
  return block
}

function createStepHead(block, titleText, previewText, metaText) {
  const head = document.createElement("button")
  head.type = "button"
  head.className = "ikanban-int-step-head"
  const title = document.createElement("span")
  title.className = "ikanban-int-step-title"
  title.textContent = titleText
  const preview = document.createElement("span")
  preview.className = "ikanban-int-step-preview"
  preview.textContent = previewText
  const meta = document.createElement("span")
  meta.className = "ikanban-int-step-meta"
  meta.textContent = metaText
  const chevron = document.createElement("span")
  chevron.className = "ikanban-int-chevron"
  chevron.setAttribute("aria-hidden", "true")
  chevron.textContent = "›"
  head.append(title, preview, meta, chevron)
  block.append(head)
  return head
}

function bindStepToggle(block, step) {
  const key = intStepKey(step)
  if (interpretation.expanded.has(key)) block.dataset.open = "true"
  const head = block.querySelector(".ikanban-int-step-head")
  if (head) {
    head.addEventListener("click", () => {
      const open = !interpretation.expanded.has(key)
      if (open) interpretation.expanded.add(key)
      else interpretation.expanded.delete(key)
      block.dataset.open = String(open)
    })
  }
}

function renderReasoningStep(step) {
  const block = createStepBlock("reasoning")
  const chars = typeof step.chars === "number" ? step.chars : Array.from(step.text || "").length
  createStepHead(block, "思考", intShorten(intFirstLine(step.text), 90) || "（空）", `${chars} 字`)
  const body = document.createElement("div")
  body.className = "ikanban-int-step-body"
  const pre = document.createElement("pre")
  pre.className = "ikanban-int-pre"
  pre.textContent = step.text || "（空）"
  body.append(pre)
  block.append(body)
  bindStepToggle(block, step)
  return block
}

function renderTextStep(step) {
  const block = createStepBlock("text")
  const chars = Array.from(step.text || "").length
  createStepHead(block, "回答", intShorten(intFirstLine(step.text), 90) || "（空）", `${chars} 字`)
  const body = document.createElement("div")
  body.className = "ikanban-int-step-body"
  const pre = document.createElement("pre")
  pre.className = "ikanban-int-pre"
  pre.textContent = step.text || "（空）"
  body.append(pre)
  block.append(body)
  bindStepToggle(block, step)
  return block
}

function renderToolStep(step) {
  const block = createStepBlock("tool")
  const head = createStepHead(block, `工具 · ${step.name || "tool"}`, intInputSummary(step.input), "")
  const badge = document.createElement("span")
  badge.className = "ikanban-int-status"
  badge.dataset.status = step.status || "unknown"
  badge.textContent = intStatusText(step.status)
  head.querySelector(".ikanban-int-step-meta").append(badge)
  const summary = document.createElement("div")
  summary.className = "ikanban-int-tool-summary"
  summary.textContent = `结果：${intShorten(intFirstLine(step.output), 90) || "（无输出）"}`
  const body = document.createElement("div")
  body.className = "ikanban-int-step-body"
  const inputLabel = document.createElement("div")
  inputLabel.className = "ikanban-int-sub-label"
  inputLabel.textContent = "参数"
  const inputPre = document.createElement("pre")
  inputPre.className = "ikanban-int-pre"
  inputPre.textContent = intStringify(step.input) || "（无参数）"
  const outputLabel = document.createElement("div")
  outputLabel.className = "ikanban-int-sub-label"
  outputLabel.textContent = "结果"
  const outputPre = document.createElement("pre")
  outputPre.className = "ikanban-int-pre"
  outputPre.textContent = step.output || "（无输出）"
  body.append(inputLabel, inputPre, outputLabel, outputPre)
  block.append(summary, body)
  bindStepToggle(block, step)
  return block
}

function renderSubagentStep(step) {
  const sub = step.subagent
  const block = createStepBlock("subagent")
  const head = createStepHead(block, `子代理 · ${sub.agent || "subagent"}`, sub.description || "（无描述）", "")
  const badge = document.createElement("span")
  badge.className = "ikanban-int-status"
  badge.dataset.status = sub.status || "unknown"
  badge.textContent = intStatusText(sub.status)
  head.querySelector(".ikanban-int-step-meta").append(badge)
  const body = document.createElement("div")
  body.className = "ikanban-int-step-body ikanban-int-subagent-body"
  block.append(body)
  fillSubagentBody(block, body, sub)
  bindStepToggle(block, step)
  head.addEventListener("click", () => {
    if (!sub.sessionID) return
    if (block.dataset.open !== "true") return
    ensureSubagentLoaded(sub.sessionID, body, block)
  })
  if (interpretation.expanded.has(intStepKey(step)) && sub.sessionID) {
    ensureSubagentLoaded(sub.sessionID, body, block)
  }
  return block
}

function fillSubagentBody(block, body, sub) {
  body.textContent = ""
  if (!sub.sessionID) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = "该子代理没有可读取的会话 ID。"
    body.append(note)
    return
  }
  const state = interpretation.subagentState.get(sub.sessionID)
  const title =
    (state && state.data && (state.data.title || state.data.id)) ||
    sub.description ||
    sub.agent ||
    sub.sessionID
  if (!state || state.status === "loading") {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = state && state.status === "loading" ? "正在读取子会话…" : "点击卡片加载子会话信息。"
    body.append(note)
    if (state && state.status === "loading") return
    appendChildOpenButton(body, sub, title)
    return
  }
  if (state.status === "error") {
    const note = document.createElement("div")
    note.className = "ikanban-int-note ikanban-int-error"
    note.textContent = "子会话加载失败。"
    const retry = document.createElement("button")
    retry.type = "button"
    retry.textContent = "重试"
    retry.addEventListener("click", () => {
      interpretation.subagentState.delete(sub.sessionID)
      loadSubagent(sub.sessionID, body, block)
    })
    note.append(retry)
    body.append(note)
    appendChildOpenButton(body, sub, title)
    return
  }
  const info = state.data || {}
  const grid = document.createElement("div")
  grid.className = "ikanban-int-subagent-grid"
  const rows = [
    ["标题", info.title || info.id || sub.sessionID],
    ["代理", info.agent || sub.agent || "—"],
    ["Token", intTokenTotal(info.tokens) ? String(intTokenTotal(info.tokens)) : "—"],
    ["成本", typeof info.cost === "number" ? intFormatCost(info.cost) : "—"],
    ["耗时", intFormatDuration(intDurationMs(info.time)) || "—"],
  ]
  for (const [label, value] of rows) {
    const cell = document.createElement("div")
    cell.className = "ikanban-int-subagent-cell"
    const key = document.createElement("span")
    key.textContent = label
    const val = document.createElement("strong")
    val.textContent = value
    cell.append(key, val)
    grid.append(cell)
  }
  body.append(grid)
  appendChildOpenButton(body, sub, title)
}

function appendChildOpenButton(body, sub, title) {
  if (!body || !sub || !sub.sessionID) return
  const wrap = document.createElement("div")
  wrap.className = "ikanban-int-subagent-actions"
  const button = document.createElement("button")
  button.type = "button"
  button.className = "ikanban-int-subagent-open"
  button.textContent = "打开子会话解读"
  button.title = "只读打开该子代理的会话"
  button.addEventListener("click", () =>
    openChildSession(sub.sessionID, title || sub.description || sub.agent || sub.sessionID),
  )
  wrap.append(button)
  body.append(wrap)
}

function intDurationMs(time) {
  if (!time || typeof time !== "object") return undefined
  if (typeof time.duration === "number") return time.duration
  if (typeof time.created === "number" && typeof time.updated === "number") {
    return Math.max(0, time.updated - time.created)
  }
  return undefined
}

function ensureSubagentLoaded(sessionID, body, block) {
  const state = interpretation.subagentState.get(sessionID)
  if (state) {
    fillSubagentBody(block, body, { sessionID })
    return
  }
  loadSubagent(sessionID, body, block)
}

async function loadSubagent(sessionID, body, block) {
  if (!sessionID) return
  interpretation.subagentState.set(sessionID, { status: "loading" })
  fillSubagentBody(block, body, { sessionID })
  try {
    const response = await fetch(`/api/session/${encodeURIComponent(sessionID)}`, { headers: authHeaders() })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const result = await response.json()
    const data = result && typeof result === "object" && result.data && typeof result.data === "object" ? result.data : result
    interpretation.subagentState.set(sessionID, { status: "done", data: data || {} })
    fillSubagentBody(block, body, { sessionID })
  } catch {
    interpretation.subagentState.set(sessionID, { status: "error" })
    fillSubagentBody(block, body, { sessionID })
  }
}

function childSessionMessages(payload) {
  if (!payload) return null
  const data = payload.data !== undefined ? payload.data : payload
  if (Array.isArray(data)) return data
  if (data && typeof data === "object" && Array.isArray(data.messages)) return data.messages
  if (Array.isArray(payload.messages)) return payload.messages
  return null
}

async function fetchChildMessages(sessionID, signal) {
  try {
    const response = await fetch(`/api/session/${encodeURIComponent(sessionID)}/context`, {
      headers: authHeaders(),
      signal,
    })
    if (response.ok) {
      let body = null
      try {
        body = await response.json()
      } catch {}
      const messages = childSessionMessages(body)
      if (messages && messages.length) return { messages, truncated: false }
    }
  } catch (error) {
    if (error && error.name === "AbortError") throw error
  }
  const messages = []
  let cursor = null
  let next = null
  let pages = 0
  for (; pages < INTERPRETATION_PAGE_LIMIT; pages += 1) {
    const params = new URLSearchParams()
    params.set("limit", "200")
    if (cursor) params.set("cursor", cursor)
    else params.set("order", "asc")
    const response = await fetch(
      `/api/session/${encodeURIComponent(sessionID)}/message?${params.toString()}`,
      { headers: authHeaders(), signal },
    )
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    let body = null
    try {
      body = await response.json()
    } catch {
      throw new Error("invalid message response")
    }
    const data = Array.isArray(body && body.data) ? body.data : []
    messages.push(...data)
    next = body && body.cursor && body.cursor.next ? body.cursor.next : null
    if (!next) break
    cursor = next
  }
  if (!messages.length) throw new Error("empty child session")
  return { messages, truncated: Boolean(next) && pages >= INTERPRETATION_PAGE_LIMIT }
}

function pushChildSnapshot(title, scrollTop) {
  return {
    round: interpretation.round,
    index: interpretation.index,
    messageID: interpretation.messageID,
    userText: interpretation.userText,
    analysisData: interpretation.analysisData,
    analysisMeta: interpretation.analysisMeta,
    analysisNotice: interpretation.analysisNotice,
    analysisError: interpretation.analysisError,
    analysisFromCache: interpretation.analysisFromCache,
    analysisPrompt: interpretation.analysisPrompt,
    analysisKey: interpretation.analysisKey,
    analysisBlocked: interpretation.analysisBlocked,
    analysisBlockReason: interpretation.analysisBlockReason,
    analysisContextTokens: interpretation.analysisContextTokens,
    analysisContextSource: interpretation.analysisContextSource,
    analysisContextError: interpretation.analysisContextError,
    analysisContextLoaded: interpretation.analysisContextLoaded,
    tab: interpretation.tab,
    expanded: new Set(interpretation.expanded),
    focusStep: interpretation.focusStep,
    fishbonePreview: interpretation.fishbonePreview,
    fishboneNotice: interpretation.fishboneNotice,
    showInferred: interpretation.showInferred,
    parentChildSessionID: interpretation.childSessionID,
    scrollTop,
    title,
  }
}

function restoreChildSnapshot(snapshot) {
  interpretation.round = snapshot.round
  interpretation.index = snapshot.index
  interpretation.messageID = snapshot.messageID
  interpretation.userText = snapshot.userText
  interpretation.analysisData = snapshot.analysisData
  interpretation.analysisMeta = snapshot.analysisMeta
  interpretation.analysisNotice = snapshot.analysisNotice
  interpretation.analysisError = snapshot.analysisError
  interpretation.analysisFromCache = Boolean(snapshot.analysisFromCache)
  interpretation.analysisPrompt = snapshot.analysisPrompt || ""
  interpretation.analysisKey = snapshot.analysisKey || ""
  interpretation.analysisBlocked = Boolean(snapshot.analysisBlocked)
  interpretation.analysisBlockReason = snapshot.analysisBlockReason || ""
  interpretation.analysisContextTokens = snapshot.analysisContextTokens || 0
  interpretation.analysisContextSource = snapshot.analysisContextSource || ""
  interpretation.analysisContextError = snapshot.analysisContextError || ""
  interpretation.analysisContextLoaded = Boolean(snapshot.analysisContextLoaded)
  interpretation.tab = snapshot.tab || "timeline"
  interpretation.expanded = new Set(snapshot.expanded || [])
  interpretation.focusStep = typeof snapshot.focusStep === "number" ? snapshot.focusStep : -1
  interpretation.fishbonePreview = snapshot.fishbonePreview || null
  interpretation.fishboneNotice = snapshot.fishboneNotice || ""
  interpretation.showInferred = Boolean(snapshot.showInferred)
  interpretation.childSessionID = snapshot.parentChildSessionID || null
}

async function openChildSession(sessionID, title) {
  if (!interpretation.open || !interpretation.overlay) return
  const label = typeof title === "string" && title.trim() ? title.trim() : "子代理"
  if (!sessionID) {
    interpretation.childNotice = "该子代理没有可读取的会话 ID。"
    renderInterpretation()
    return
  }
  if (!canOpenChild(interpretation.childDepth, interpretation.visited, sessionID)) {
    const visited = interpretation.visited && typeof interpretation.visited.has === "function"
      ? interpretation.visited.has(sessionID)
      : false
    interpretation.childNotice = visited
      ? "该子会话已在当前下钻路径中，已阻止循环打开。"
      : "已达到最多 3 层子会话下钻限制，无法继续打开。"
    renderInterpretation()
    return
  }
  if (interpretation.analysisLoading || interpretation.analysisStarting) {
    interpretation.childNotice = "分析进行中，请等待完成或取消后再打开子会话。"
    renderInterpretation()
    return
  }
  const body = interpretation.overlay.querySelector("#ikanban-interpretation-body")
  const parentScroll = body ? body.scrollTop : 0
  const request = ++interpretation.childRequest
  if (interpretation.childController) {
    try {
      interpretation.childController.abort()
    } catch {}
    interpretation.childController = null
  }
  const controller = new AbortController()
  interpretation.childController = controller
  interpretation.childTarget = { sessionID, title: label }
  interpretation.childLoading = true
  interpretation.childError = ""
  interpretation.childNotice = ""
  renderInterpretation()
  try {
    const { messages, truncated } = await fetchChildMessages(sessionID, controller.signal)
    if (request !== interpretation.childRequest || !interpretation.open) return
    const childRound = buildSessionRound(messages, label)
    if (!childRound) throw new Error("empty child round")
    if (truncated) childRound.truncated = true
    interpretation.stack.push(pushChildSnapshot(label, parentScroll))
    interpretation.childDepth = interpretation.stack.length
    interpretation.visited.add(sessionID)
    interpretation.childSessionID = sessionID
    interpretation.childTitle = label
    interpretation.round = childRound
    interpretation.loading = false
    interpretation.error = false
    interpretation.expanded = new Set()
    interpretation.focusStep = -1
    interpretation.fishbonePreview = null
    interpretation.fishboneNotice = ""
    interpretation.showInferred = false
    interpretation.tab = "timeline"
    interpretation.childLoading = false
    interpretation.childError = ""
    interpretation.childNotice = ""
    resetAnalysisState()
    renderInterpretation()
    const nextBody = interpretation.overlay ? interpretation.overlay.querySelector("#ikanban-interpretation-body") : null
    if (nextBody) nextBody.scrollTop = 0
  } catch (error) {
    if (request !== interpretation.childRequest) return
    if (error && error.name === "AbortError") return
    interpretation.childLoading = false
    interpretation.childError = "子会话加载失败，请稍后重试。"
    renderInterpretation()
  } finally {
    if (interpretation.childController === controller) interpretation.childController = null
  }
}

function closeChildSession() {
  if (!interpretation.stack.length) return
  interpretation.childRequest += 1
  if (interpretation.childController) {
    try {
      interpretation.childController.abort()
    } catch {}
    interpretation.childController = null
  }
  const snapshot = interpretation.stack.pop()
  const leaving = interpretation.childSessionID
  if (leaving && interpretation.visited && typeof interpretation.visited.delete === "function") {
    interpretation.visited.delete(leaving)
  }
  interpretation.childDepth = interpretation.stack.length
  restoreChildSnapshot(snapshot)
  interpretation.childTitle = interpretation.stack.length
    ? interpretation.stack[interpretation.stack.length - 1].title || ""
    : ""
  interpretation.childLoading = false
  interpretation.childError = ""
  interpretation.childNotice = ""
  interpretation.childTarget = null
  interpretation.loading = false
  interpretation.error = false
  renderInterpretation()
  if (!interpretation.analysisContextLoaded && interpretation.round) {
    void ensureAnalysisContext(interpretation.round)
  }
  const body = interpretation.overlay ? interpretation.overlay.querySelector("#ikanban-interpretation-body") : null
  if (!body) return
  const top = typeof snapshot.scrollTop === "number" ? snapshot.scrollTop : 0
  body.scrollTop = top
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      if (body.isConnected) body.scrollTop = top
    })
  }
}

function renderMindmap(round) {
  const wrap = document.createElement("div")
  wrap.className = "ikanban-int-mindmap"
  const { rows, overflow } = mindmapRows(round, 40)
  const rootLabel = intFirstLine(round.user && round.user.text) || "本轮目标"

  const detailHost = document.createElement("div")
  detailHost.className = "ikanban-int-mindmap-detail-host"
  const showDetail = (row, emptyText = "点击节点查看该步骤的详细内容。") => {
    detailHost.textContent = ""
    if (!row) {
      const hint = document.createElement("div")
      hint.className = "ikanban-int-note"
      hint.textContent = emptyText
      detailHost.append(hint)
      return
    }
    detailHost.append(renderMindmapDetail(row))
  }

  const canvas = document.createElement("div")
  canvas.className = "ikanban-int-mindmap-canvas"
  const svgNS = "http://www.w3.org/2000/svg"
  const svg = document.createElementNS(svgNS, "svg")
  const rowHeight = 46
  const top = 24
  const height = Math.max(top * 2 + rowHeight * Math.max(rows.length, 1), 140)
  const width = 720
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`)
  svg.setAttribute("role", "img")
  svg.setAttribute("aria-label", "本轮结构脑图")

  const root = { x: 24, y: height / 2 - 22, w: 172, h: 44 }
  const addRect = (x, y, w, h, className, selected) => {
    const rect = document.createElementNS(svgNS, "rect")
    rect.setAttribute("x", String(x))
    rect.setAttribute("y", String(y))
    rect.setAttribute("width", String(w))
    rect.setAttribute("height", String(h))
    rect.setAttribute("rx", "8")
    rect.setAttribute("class", className)
    if (selected) rect.dataset.selected = "true"
    return rect
  }
  const addText = (x, y, text, className) => {
    const node = document.createElementNS(svgNS, "text")
    node.setAttribute("x", String(x))
    node.setAttribute("y", String(y))
    node.setAttribute("class", className)
    node.textContent = text
    return node
  }
  const addPath = (d) => {
    const path = document.createElementNS(svgNS, "path")
    path.setAttribute("d", d)
    path.setAttribute("class", "ikanban-int-mindmap-link")
    return path
  }

  if (!rows.length) {
    svg.append(addRect(root.x, root.y, root.w, root.h, "ikanban-int-mindmap-node", false))
    svg.append(addText(root.x + 12, root.y + 27, intShorten(rootLabel, 16), "ikanban-int-mindmap-text"))
  } else {
    const childX = 268
    const childW = 420
    const childYs = rows.map((_, index) => top + index * rowHeight)
    const rootMid = root.y + root.h / 2
    for (let index = 0; index < rows.length; index += 1) {
      const childY = childYs[index]
      const childMid = childY + 20
      const midX = root.x + root.w + 36
      svg.append(addPath(`M ${root.x + root.w} ${rootMid} C ${midX} ${rootMid}, ${midX} ${childMid}, ${childX} ${childMid}`))
    }
    svg.append(addRect(root.x, root.y, root.w, root.h, "ikanban-int-mindmap-root", false))
    svg.append(addText(root.x + 12, root.y + 20, "本轮目标", "ikanban-int-mindmap-root-title"))
    svg.append(addText(root.x + 12, root.y + 36, intShorten(rootLabel, 16), "ikanban-int-mindmap-text"))
    rows.forEach((row, index) => {
      const childY = childYs[index]
      const selected = interpretation.focusStep === row.index
      const group = document.createElementNS(svgNS, "g")
      group.setAttribute("class", "ikanban-int-mindmap-row")
      group.dataset.selected = String(selected)
      group.dataset.index = String(row.index)
      group.append(addRect(childX, childY, childW, 40, "ikanban-int-mindmap-node", selected))
      group.append(addText(childX + 12, childY + 25, intShorten(row.label, 28), "ikanban-int-mindmap-text"))
      group.addEventListener("click", () => {
        const next = interpretation.focusStep === row.index ? -1 : row.index
        interpretation.focusStep = next
        for (const node of svg.querySelectorAll(".ikanban-int-mindmap-row")) {
          node.dataset.selected = String(node.dataset.index === String(next))
        }
        showDetail(next >= 0 ? rows.find((item) => item.index === next) : null)
      })
      svg.append(group)
    })
  }
  canvas.append(svg)
  wrap.append(detailHost, canvas)

  if (overflow > 0) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = `还有 ${overflow} 项未显示。`
    wrap.append(note)
  }

  const focused = interpretation.focusStep >= 0 ? rows.find((row) => row.index === interpretation.focusStep) : null
  if (!rows.length) showDetail(null, "本轮暂无可视化步骤。")
  else showDetail(focused)
  return wrap
}

function renderMindmapDetail(row) {
  const detail = document.createElement("section")
  detail.className = "ikanban-int-mindmap-detail"
  const title = document.createElement("div")
  title.className = "ikanban-int-mindmap-detail-title"
  title.textContent = row.label
  const pre = document.createElement("pre")
  pre.className = "ikanban-int-pre"
  const step = row.step || {}
  if (step.kind === "tool") {
    const parts = [`参数:\n${intStringify(step.input) || "（无参数）"}`]
    if (step.output) parts.push(`结果:\n${step.output}`)
    pre.textContent = parts.join("\n\n")
  } else {
    pre.textContent = step.text || "（空）"
  }
  detail.append(title, pre)
  return detail
}

const FISHBONE_SLOTS = {
  constraint: { x: 90, above: true },
  evidence: { x: 250, above: false },
  failure: { x: 410, above: true },
  verification: { x: 570, above: false },
  subtask: { x: 730, above: true },
}

function renderFishbone(round) {
  const wrap = document.createElement("div")
  wrap.className = "ikanban-int-fishbone"
  if (interpretation.fishbonePreview) {
    wrap.append(renderEvidencePreview(round, interpretation.fishbonePreview))
    return wrap
  }

  const toolbar = document.createElement("div")
  toolbar.className = "ikanban-int-fishbone-toolbar"
  const hint = document.createElement("span")
  hint.className = "ikanban-int-fishbone-hint"
  hint.textContent = "按证据归类本轮原因；默认隐藏推断。"
  const toggle = document.createElement("button")
  toggle.type = "button"
  toggle.className = "ikanban-int-fishbone-toggle"
  toggle.dataset.on = String(interpretation.showInferred)
  toggle.setAttribute("aria-pressed", String(interpretation.showInferred))
  toggle.textContent = interpretation.showInferred ? "隐藏推断" : "显示推断"
  toggle.addEventListener("click", () => {
    interpretation.showInferred = !interpretation.showInferred
    renderInterpretation()
  })
  toolbar.append(hint, toggle)
  wrap.append(toolbar)

  if (interpretation.fishboneNotice) {
    const notice = document.createElement("div")
    notice.className = "ikanban-int-note"
    notice.textContent = interpretation.fishboneNotice
    wrap.append(notice)
    interpretation.fishboneNotice = ""
  }

  const evidence = buildEvidence(round)
  const { branches, overflow } = fishboneRows(evidence)
  const visible = []
  let hiddenInferred = 0
  for (const branch of branches) {
    const items = branch.items.filter((item) => interpretation.showInferred || !item.inferred)
    hiddenInferred += branch.items.length - items.length
    if (items.length) visible.push({ ...branch, items })
  }

  wrap.append(renderFishboneSvg(round, visible))

  if (!visible.length) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = interpretation.showInferred
      ? "当前轮没有可归入鱼骨图的证据或推断原因。"
      : "当前轮没有可归入鱼骨图的证据。可点击「显示推断」查看推断原因。"
    wrap.append(note)
  }
  if (!interpretation.showInferred && hiddenInferred > 0) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = `已隐藏 ${hiddenInferred} 条推断原因，点击「显示推断」查看。`
    wrap.append(note)
  }
  if (overflow > 0) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = `另有 ${overflow} 个步骤超出 40 个节点上限，未纳入鱼骨图。`
    wrap.append(note)
  }
  return wrap
}

function renderFishboneSvg(round, branches) {
  const svgNS = "http://www.w3.org/2000/svg"
  const slotFor = (key) => FISHBONE_SLOTS[key] || { x: 90, above: true }
  let aboveCount = 0
  let belowCount = 0
  for (const branch of branches) {
    const slot = slotFor(branch.key)
    if (slot.above) aboveCount = Math.max(aboveCount, branch.items.length)
    else belowCount = Math.max(belowCount, branch.items.length)
  }
  const spineY = Math.max(310, 92 + aboveCount * 22 + 70)
  const belowLabelY = spineY + 52
  const height = Math.max(420, belowLabelY + 26 + belowCount * 22 + 50)
  const width = 1040
  const svg = document.createElementNS(svgNS, "svg")
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`)
  svg.setAttribute("role", "img")
  svg.setAttribute("aria-label", "本轮证据鱼骨图")

  const addLine = (x1, y1, x2, y2, className) => {
    const line = document.createElementNS(svgNS, "line")
    line.setAttribute("x1", String(x1))
    line.setAttribute("y1", String(y1))
    line.setAttribute("x2", String(x2))
    line.setAttribute("y2", String(y2))
    line.setAttribute("class", className)
    return line
  }
  const addText = (x, y, text, className) => {
    const node = document.createElementNS(svgNS, "text")
    node.setAttribute("x", String(x))
    node.setAttribute("y", String(y))
    node.setAttribute("class", className)
    node.textContent = text
    return node
  }

  svg.append(addLine(40, spineY, 944, spineY, "ikanban-int-fish-spine"))

  const head = document.createElementNS(svgNS, "g")
  head.setAttribute("class", "ikanban-int-fish-head")
  const ellipse = document.createElementNS(svgNS, "ellipse")
  ellipse.setAttribute("cx", "990")
  ellipse.setAttribute("cy", String(spineY))
  ellipse.setAttribute("rx", "46")
  ellipse.setAttribute("ry", "36")
  head.append(ellipse)
  head.append(addText(990, spineY - 3, "本轮目标", "ikanban-int-fish-head-label"))
  const goal = intFirstLine(round.user && round.user.text) || "未记录目标"
  head.append(addText(990, spineY + 15, intShorten(goal, 8), "ikanban-int-fish-head-text"))
  const headTitle = document.createElementNS(svgNS, "title")
  headTitle.textContent = goal
  head.append(headTitle)
  svg.append(head)

  for (const branch of branches) {
    const slot = slotFor(branch.key)
    const labelY = slot.above ? 70 : belowLabelY
    const connectorY = slot.above ? labelY + 8 : labelY - 8
    svg.append(addLine(slot.x, spineY, slot.x + 42, connectorY, "ikanban-int-fish-branch-link"))
    svg.append(
      addText(slot.x + 48, labelY + 4, `${branch.label}（${branch.items.length}）`, "ikanban-int-fish-branch-label"),
    )
    branch.items.forEach((item, index) => {
      const itemY = slot.above ? 92 + index * 22 : labelY + 22 + index * 22
      const group = document.createElementNS(svgNS, "g")
      group.setAttribute("class", "ikanban-int-fish-item")
      group.setAttribute("tabindex", "0")
      group.setAttribute("role", "button")
      group.setAttribute("aria-label", `${branch.label}：${item.label}`)
      group.dataset.inferred = String(Boolean(item.inferred))
      const rect = document.createElementNS(svgNS, "rect")
      rect.setAttribute("x", String(slot.x + 48))
      rect.setAttribute("y", String(itemY))
      rect.setAttribute("width", "150")
      rect.setAttribute("height", "18")
      rect.setAttribute("rx", "5")
      group.append(rect)
      group.append(addText(slot.x + 54, itemY + 13, intShorten(item.label, 14), "ikanban-int-fish-item-text"))
      const title = document.createElementNS(svgNS, "title")
      title.textContent = item.label
      group.append(title)
      const activate = () => openEvidencePreview(item)
      group.addEventListener("click", activate)
      group.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          activate()
        }
      })
      svg.append(group)
    })
  }

  const canvas = document.createElement("div")
  canvas.className = "ikanban-int-fishbone-canvas"
  canvas.append(svg)
  return canvas
}

function openEvidencePreview(item) {
  interpretation.fishbonePreview = {
    evidenceID: item.id,
    messageID: item.messageID,
    partID: item.partID,
  }
  interpretation.fishboneNotice = ""
  renderInterpretation()
}

function renderEvidencePreview(round, preview) {
  const wrap = document.createElement("div")
  wrap.className = "ikanban-int-evidence-preview"

  const bar = document.createElement("div")
  bar.className = "ikanban-int-evidence-bar"
  const back = document.createElement("button")
  back.type = "button"
  back.className = "ikanban-int-evidence-back"
  back.textContent = "← 返回鱼骨图"
  back.addEventListener("click", () => {
    interpretation.fishbonePreview = null
    interpretation.fishboneNotice = ""
    renderInterpretation()
  })
  const title = document.createElement("strong")
  title.textContent = "证据预览"
  bar.append(back, title)
  wrap.append(bar)

  const resolved = resolveEvidence(round, preview.evidenceID)
  const isUser = !preview.partID
  const targetMessageID = resolved ? resolved.messageID : preview.messageID

  let highlighted = null
  const user = document.createElement("section")
  user.className = "ikanban-int-evidence-user"
  const userLabel = document.createElement("div")
  userLabel.className = "ikanban-int-evidence-user-label"
  userLabel.textContent = "本轮问题"
  const userText = document.createElement("div")
  userText.className = "ikanban-int-evidence-user-text"
  userText.textContent = round.user && round.user.text ? round.user.text : "（无文本）"
  user.append(userLabel, userText)
  if (isUser) {
    user.dataset.highlight = "true"
    highlighted = user
  }
  wrap.append(user)

  if (!isUser && !resolved) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = "未找到该证据对应的步骤，仅显示本轮内容。"
    wrap.append(note)
  }

  const groups = []
  for (const step of round.steps) {
    if (isSystemStep(step)) continue
    const key = step.messageID || "unknown"
    let group = groups[groups.length - 1]
    if (!group || group.key !== key) {
      group = { key, steps: [] }
      groups.push(group)
    }
    group.steps.push(step)
  }
  if (!groups.length) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = "该轮暂无助手步骤。"
    wrap.append(note)
  }
  groups.forEach((group, index) => {
    const section = document.createElement("section")
    section.className = "ikanban-int-evidence-message"
    const label = document.createElement("div")
    label.className = "ikanban-int-evidence-message-label"
    label.textContent = `助手消息 ${index + 1}`
    section.append(label)
    for (const step of group.steps) {
      const card = renderEvidenceStep(step)
      if (!isUser && resolved && step.id === resolved.partID) {
        card.dataset.highlight = "true"
        highlighted = card
      }
      section.append(card)
    }
    wrap.append(section)
  })

  if (interpretation.fishboneNotice) {
    const note = document.createElement("div")
    note.className = "ikanban-int-note"
    note.textContent = interpretation.fishboneNotice
    wrap.append(note)
  }

  const actions = document.createElement("div")
  actions.className = "ikanban-int-evidence-actions"
  const locate = document.createElement("button")
  locate.type = "button"
  locate.className = "ikanban-int-evidence-locate"
  locate.textContent = "在时间线中定位"
  const childView = interpretation.stack.length > 0
  locate.disabled = childView || !targetMessageID || interpretation.fishboneLocating
  if (childView) locate.title = "子会话只读，无法在父会话时间线中定位"
  locate.addEventListener("click", () => locateEvidence(targetMessageID))
  actions.append(locate)
  wrap.append(actions)

  if (highlighted && typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      if (highlighted.isConnected) highlighted.scrollIntoView({ block: "center" })
    })
  }
  return wrap
}

function renderEvidenceStep(step) {
  const card = document.createElement("div")
  card.className = `ikanban-int-evidence-step ikanban-int-evidence-${step.kind || "step"}`
  const head = document.createElement("div")
  head.className = "ikanban-int-evidence-step-head"
  const kind = document.createElement("span")
  kind.className = "ikanban-int-evidence-kind"
  if (step.kind === "tool") {
    kind.textContent = step.subagent ? `子任务 · ${step.subagent.agent || "subagent"}` : `工具 · ${step.name || "tool"}`
  } else {
    kind.textContent = step.kind === "reasoning" ? "思考" : step.kind === "text" ? "回答" : "步骤"
  }
  head.append(kind)
  if (step.kind === "tool") {
    const status = document.createElement("span")
    status.className = "ikanban-int-status"
    status.dataset.status = step.status || "unknown"
    status.textContent = intStatusText(step.status)
    head.append(status)
  }
  const pre = document.createElement("pre")
  pre.className = "ikanban-int-pre"
  if (step.kind === "tool") {
    pre.textContent = `参数:\n${intStringify(step.input) || "（无参数）"}\n\n结果:\n${step.output || "（无输出）"}`
  } else {
    pre.textContent = step.text || "（空）"
  }
  card.append(head, pre)
  return card
}

function locateEvidence(targetID) {
  if (interpretation.fishboneLocating) return
  if (interpretation.stack.length > 0) {
    interpretation.fishboneNotice = "子会话只读，无法在父会话时间线中定位。"
    renderInterpretation()
    return
  }
  if (!targetID) {
    interpretation.fishboneNotice = "找不到该证据对应的消息，无法定位。"
    renderInterpretation()
    return
  }
  const ok = window.confirm("将在时间线中定位该步骤，可能需要加载全部历史，继续？")
  if (!ok) return
  const loadAll = window.__ikanbanLoadAll
  if (typeof loadAll !== "function") {
    interpretation.fishboneNotice = "当前页面未提供「加载全部历史」能力，无法在时间线中定位。"
    renderInterpretation()
    return
  }
  interpretation.fishboneLocating = true
  interpretation.fishboneNotice = "正在加载全部历史并定位…"
  renderInterpretation()
  const sessionID = interpretation.sessionID
  Promise.resolve()
    .then(() => loadAll(sessionID))
    .then(() => {
      interpretation.fishboneLocating = false
      closeInterpretation({ restoreFocus: false })
      jumpTo(targetID)
    })
    .catch(() => {
      interpretation.fishboneLocating = false
      interpretation.fishboneNotice = "定位失败，请稍后再试。"
      renderInterpretation()
    })
}

window.__ikanbanOpenInterpretation = openInterpretation

document.addEventListener(
  "keydown",
  (event) => {
    if (!interpretation.open || event.key !== "Escape") return
    event.preventDefault()
    event.stopPropagation()
    closeInterpretation()
  },
  true,
)


function updateStatus() {
  if (state.view === "preview") {
    status.hidden = true
    action.hidden = true
    return
  }
  let text = ""
  let actionLabel = ""
  if (state.locatingId) {
    const index = state.messages.findIndex((message) => message.id === state.locatingId)
    const phase = loadPhase(state.locateStartedAt ? Date.now() - state.locateStartedAt : 0)
    if (state.loadAll) {
      text =
        phase === "slow"
          ? "历史较大，仍在加载…"
          : phase === "fallback"
            ? "历史加载较慢，已切到预览"
            : index >= 0
              ? `正在加载历史并定位第 ${index + 1} 轮…`
              : "正在加载历史…"
      actionLabel = "改用预览"
    } else {
      text = index >= 0 ? `正在定位第 ${index + 1} 轮…` : "正在定位…"
      if (phase === "fallback") actionLabel = "预览该轮"
    }
  } else if (state.noticeUntil > Date.now()) {
    text = state.notice
  } else if (state.loading) {
    text = "正在加载轮次…"
  } else if (state.error) {
    text = state.messages.length ? "" : "轮次加载失败"
  } else if (!state.messages.length) {
    text = state.sessionID ? "暂无轮次" : ""
  } else if (state.source === "store" || state.source === "dom") {
    text = "仅显示当前会话已加载的轮次"
  }
  status.textContent = text
  status.hidden = !text
  action.textContent = actionLabel
  action.hidden = !actionLabel
}

function markActive() {
  for (const button of list.querySelectorAll("button[data-turn-id]")) {
    button.dataset.active = String(button.dataset.turnId === state.activeId)
  }
}

function jumpTo(id) {
  state.view = "list"
  showView()
  const hash = `message-${encodeURIComponent(id)}`
  if (location.hash === `#${hash}`) {
    history.replaceState(history.state, "", location.pathname + location.search)
  }
  location.hash = hash
  window.dispatchEvent(new PopStateEvent("popstate"))
  state.locatingId = id
  state.locateStartedAt = Date.now()
  updateStatus()
  if (document.getElementById(`message-${id}`)) {
    state.locatingId = null
    state.locateStartedAt = 0
    updateStatus()
  }
  if (isMobile()) setOpen(false)
}

function abortLoadAll() {
  if (!state.loadAll) return
  try {
    state.loadAll.controller.abort()
  } catch {}
  state.loadAll = null
}

function cancelLocate() {
  abortLoadAll()
  state.locatingId = null
  state.locateStartedAt = 0
  updateStatus()
}

function isMessageLoaded(sessionID, id) {
  try {
    if (window.__ikanbanHasMessage?.(sessionID, id)) return true
  } catch {}
  return Boolean(document.getElementById(`message-${id}`))
}

function startLoadAll(sessionID, message, index) {
  if (state.loadAll || typeof window.__ikanbanLoadAll !== "function") return false
  const controller = new AbortController()
  const entry = {
    sessionID,
    targetID: message.id,
    index,
    message,
    controller,
    startedAt: Date.now(),
  }
  const live = () =>
    sameLocateIntent(state.loadAll, sessionID, message.id) &&
    state.locatingId === message.id &&
    sessionIDFromPath() === sessionID
  state.loadAll = entry
  state.locatingId = message.id
  state.locateStartedAt = entry.startedAt
  state.notice = ""
  state.noticeUntil = 0
  updateStatus()
  let request
  try {
    request = window.__ikanbanLoadAll(sessionID, controller.signal)
  } catch {
    state.loadAll = null
    openPreview(message, index)
    return true
  }
  Promise.resolve(request)
    .then(() => {
      if (!live()) return
      state.loadAll = null
      const revertID = revertedID(sessionID)
      if (isReverted(message.id, revertID)) {
        openPreview(message, index, { reverted: true })
        return
      }
      jumpTo(message.id)
    })
    .catch(() => {
      if (!live()) return
      state.loadAll = null
      openPreview(message, index)
    })
  return true
}

function goToTurn(message, index, options = {}) {
  const sessionID = sessionIDFromPath()
  if (!sessionID) return
  if (state.loadAll && state.loadAll.targetID !== message.id) cancelLocate()
  state.activeId = message.id
  markActive()
  if (isMessageLoaded(sessionID, message.id)) {
    cancelLocate()
    jumpTo(message.id)
    return
  }
  if (!options.forceLoadAll && previewMode()) {
    openPreview(message, index)
    return
  }
  if (isReverted(message.id, revertedID(sessionID))) {
    openPreview(message, index, { reverted: true })
    return
  }
  if (window.__ikanbanSessionBusy?.(sessionID)) {
    cancelLocate()
    state.notice = "会话正在生成，稍后再试"
    state.noticeUntil = Date.now() + 3000
    updateStatus()
    return
  }
  if (state.loadAll) return
  if (!startLoadAll(sessionID, message, index)) {
    jumpTo(message.id)
  }
}

function cachePreview(key, value) {
  if (state.previewCache.has(key)) state.previewCache.delete(key)
  if (state.previewCache.size >= PREVIEW_CACHE_LIMIT) {
    const first = state.previewCache.keys().next().value
    if (first) state.previewCache.delete(first)
  }
  state.previewCache.set(key, value)
}

function abortPreview() {
  if (state.previewTimer) {
    clearTimeout(state.previewTimer)
    state.previewTimer = null
  }
  const controller = state.previewController
  state.previewController = null
  if (controller) {
    try {
      controller.abort()
    } catch {}
  }
}

function beginPreviewFetch(sessionID, message, index, force = false) {
  abortPreview()
  const controller = new AbortController()
  state.previewController = controller
  state.previewTimer = setTimeout(() => {
    if (state.previewController === controller) controller.abort()
  }, 15000)
  void loadPreview(sessionID, message, index, force, controller)
}

function openPreview(message, index, options = {}) {
  const sessionID = sessionIDFromPath()
  if (!sessionID) return
  abortLoadAll()
  abortPreview()
  state.locatingId = null
  state.locateStartedAt = 0
  state.view = "preview"
  const key = `${sessionID}:${message.id}`
  const cached = state.previewCache.get(key)
  state.preview = {
    sessionID,
    targetID: message.id,
    index,
    userText: typeof message.rawText === "string" ? message.rawText : message.text,
    loading: !cached,
    error: false,
    items: cached ? cached.items : [],
    truncated: cached ? cached.truncated : false,
    reverted: Boolean(options.reverted || isReverted(message.id, revertedID(sessionID))),
    message,
  }
  showView()
  renderPreview()
  if (!cached) beginPreviewFetch(sessionID, message, index)
}

function previewRetry() {
  const current = state.preview
  if (!current) return
  state.preview = { ...current, loading: true, error: false }
  renderPreview()
  beginPreviewFetch(current.sessionID || sessionIDFromPath(), current.message, current.index, true)
}

async function loadPreview(sessionID, message, index, force, controller) {
  if (!sessionID) return
  const key = `${sessionID}:${message.id}`
  const token = ++state.previewToken
  const current = () =>
    state.previewToken === token &&
    state.preview &&
    state.preview.sessionID === sessionID &&
    state.preview.targetID === message.id &&
    state.previewController === controller
  try {
    const headers = authHeaders()
    const messages = []
    let cursor = buildAscCursor(message.id)
    let collected = { items: [], done: false, truncated: false }
    for (let page = 0; page < PREVIEW_PAGE_LIMIT; page += 1) {
      const response = await fetch(
        `/api/session/${encodeURIComponent(sessionID)}/message?limit=200&cursor=${encodeURIComponent(cursor)}`,
        { headers, signal: controller.signal },
      )
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const body = await response.json()
      const data = Array.isArray(body && body.data) ? body.data : []
      messages.push(...data)
      collected = collectTurn(messages)
      if (collected.done || collected.truncated) break
      const next = nextPreviewCursor(body && body.cursor && body.cursor.next, data)
      if (!next) break
      cursor = next
    }
    if (!current()) return
    if (!force && state.previewCache.has(key)) return
    const truncated = turnTruncated(collected)
    cachePreview(key, { items: collected.items, truncated })
    state.preview = {
      ...state.preview,
      loading: false,
      error: false,
      items: collected.items,
      truncated,
    }
    renderPreview()
  } catch {
    if (!current()) return
    state.preview = { ...state.preview, loading: false, error: true }
    renderPreview()
  } finally {
    if (state.previewController === controller) {
      if (state.previewTimer) clearTimeout(state.previewTimer)
      state.previewTimer = null
      state.previewController = null
    }
  }
}

function renderPreview() {
  const preview = state.preview
  if (!preview) return
  previewBody.textContent = ""
  const user = document.createElement("div")
  user.className = "ikanban-preview-user"
  user.textContent = preview.userText || "(无文本)"
  previewBody.append(user)

  if (preview.reverted) {
    const reverted = document.createElement("div")
    reverted.className = "ikanban-preview-note"
    reverted.textContent = "该轮已回退，仅可预览。"
    previewBody.append(reverted)
  }

  if (preview.loading) {
    const loading = document.createElement("div")
    loading.className = "ikanban-preview-note"
    loading.textContent = "正在加载该轮内容…"
    previewBody.append(loading)
    return
  }
  if (preview.error) {
    const error = document.createElement("div")
    error.className = "ikanban-preview-note"
    error.textContent = "预览加载失败。"
    const retry = document.createElement("button")
    retry.type = "button"
    retry.textContent = "重试"
    retry.addEventListener("click", previewRetry)
    error.append(retry)
    previewBody.append(error)
    return
  }
  if (preview.truncated) {
    const note = document.createElement("div")
    note.className = "ikanban-preview-note"
    note.textContent = "该轮过长，已截断。"
    previewBody.append(note)
  }
  if (!preview.items.length) {
    const empty = document.createElement("div")
    empty.className = "ikanban-preview-note"
    empty.textContent = "该轮暂无助手回复。"
    previewBody.append(empty)
    return
  }
  for (const item of preview.items) {
    const block = document.createElement("div")
    block.className = item.kind === "tool" ? "ikanban-preview-tool" : "ikanban-preview-text"
    block.textContent = item.text
    previewBody.append(block)
  }
}

async function loadTurns(sessionID, force = false) {
  if (!sessionID) return
  if (!force && state.sessionID === sessionID && state.loading) return
  const request = ++state.request
  state.sessionID = sessionID
  state.loading = true
  state.error = false
  if (!state.messages.length) {
    const stored = storeTurns(sessionID)
    if (stored && stored.length) {
      state.messages = stored
      state.source = "store"
      render(true)
    } else {
      updateStatus()
    }
  }
  try {
    const turns = await fetchTurns(sessionID)
    if (request !== state.request) return
    state.messages = turns
    state.source = "api"
    turnsRefreshSessionID = sessionID
    turnsRefreshSignature = turnsSignature(turns)
  } catch {
    if (request !== state.request) return
    state.error = true
    if (!state.messages.length) {
      const stored = storeTurns(sessionID)
      state.messages = stored || domTurns()
      state.source = stored ? "store" : "dom"
    }
  }
  if (request !== state.request) return
  state.loading = false
  render(true)
}

function turnsSignature(turns) {
  return turns.map((turn) => `${turn.id}\u0000${turn.text ?? ""}`).join("\u0001")
}

function scheduleTurnsRefresh(sessionID, turns) {
  if (!sessionID || !Array.isArray(turns)) return
  const signature = turnsSignature(turns)
  if (sessionID === turnsRefreshSessionID && signature === turnsRefreshSignature) return
  turnsRefreshSessionID = sessionID
  turnsRefreshSignature = signature
  if (turnsRefreshTimer) clearTimeout(turnsRefreshTimer)
  turnsRefreshTimer = setTimeout(() => {
    turnsRefreshTimer = null
    if (sessionIDFromPath() !== sessionID) return
    if (state.loadAll) return
    loadTurns(sessionID, true)
  }, 250)
}

function resetPreview() {
  abortPreview()
  state.view = "list"
  state.preview = null
  state.previewToken += 1
  showView()
}

function syncRoute() {
  const sessionID = sessionIDFromPath()
  root.dataset.active = String(Boolean(sessionID))
  syncRootPadding()
  if (!sessionID) {
    if (state.sessionID !== null) {
      abortLoadAll()
      state.sessionID = null
      state.messages = []
      state.activeId = null
      state.locatingId = null
      state.locateStartedAt = 0
      state.loading = false
      state.request += 1
      resetPreview()
      list.textContent = ""
      count.textContent = ""
      status.textContent = ""
      status.hidden = true
      action.hidden = true
    }
    return
  }
  if (state.sessionID !== sessionID) {
    abortLoadAll()
    if (turnsRefreshTimer) {
      clearTimeout(turnsRefreshTimer)
      turnsRefreshTimer = null
    }
    turnsRefreshSessionID = null
    turnsRefreshSignature = ""
    state.sessionID = sessionID
    state.messages = []
    state.activeId = null
    state.locatingId = null
    state.locateStartedAt = 0
    state.loading = false
    state.error = false
    resetPreview()
    render(true)
    loadTurns(sessionID, true)
  }
}

setOpen(initialOpen())
toggle.addEventListener("click", () => {
  const next = root.dataset.open !== "true"
  if (!next) {
    cancelLocate()
    abortPreview()
  }
  setOpen(next)
})
close.addEventListener("click", () => {
  cancelLocate()
  abortPreview()
  setOpen(false)
})
refresh.addEventListener("click", () => loadTurns(sessionIDFromPath(), true))
action.addEventListener("click", () => {
  if (state.loadAll) {
    openPreview(state.loadAll.message, state.loadAll.index)
    return
  }
  const target = state.messages.find((message) => message.id === state.locatingId)
  if (target) openPreview(target, state.messages.indexOf(target))
})
previewBack.addEventListener("click", () => {
  abortPreview()
  cancelLocate()
  state.previewToken += 1
  state.preview = null
  state.view = "list"
  showView()
  updateStatus()
})
previewLocate.addEventListener("click", () => {
  const preview = state.preview
  if (!preview || preview.reverted) return
  const ok = window.confirm("将加载该会话全部历史，可能需要数秒并消耗流量，继续？")
  if (!ok) return
  state.view = "list"
  showView()
  goToTurn(preview.message, preview.index, { forceLoadAll: true })
})
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && root.dataset.open === "true") {
    cancelLocate()
    abortPreview()
    setOpen(false)
  }
})

terminal.addEventListener("click", () => {
  const event = new KeyboardEvent("keydown", {
    key: "`",
    code: "Backquote",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  })
  document.dispatchEvent(event)
})

window.addEventListener("hashchange", markActive)
window.addEventListener("popstate", markActive)
window.addEventListener("ikanban:turns", (event) => {
  const detail = event && event.detail
  const sessionID = sessionIDFromPath()
  if (!sessionID || !detail || detail.sessionID !== sessionID) return
  scheduleTurnsRefresh(sessionID, detail.turns)
})
window.addEventListener("beforeunload", () => {
  if (turnsRefreshTimer) clearTimeout(turnsRefreshTimer)
  turnsRefreshTimer = null
  abortLoadAll()
  abortPreview()
})

syncRoute()
setInterval(() => {
  syncRoute()
  if (state.loadAll) {
    if (root.dataset.open !== "true" || root.dataset.active !== "true") {
      cancelLocate()
      return
    }
    const elapsed = Date.now() - state.loadAll.startedAt
    if (elapsed >= 15000) {
      if (state.loadAll.message) {
        openPreview(state.loadAll.message, state.loadAll.index)
      } else {
        cancelLocate()
        state.notice = "该轮已不在会话中"
        state.noticeUntil = Date.now() + 3000
      }
      return
    }
  }
  if (state.locatingId && document.getElementById(`message-${state.locatingId}`)) {
    state.locatingId = null
    state.locateStartedAt = 0
    updateStatus()
    markActive()
    return
  }
  if (state.locatingId && !state.loadAll) {
    if (root.dataset.open !== "true") {
      cancelLocate()
      return
    }
    const elapsed = state.locateStartedAt ? Date.now() - state.locateStartedAt : 0
    if (elapsed >= 15000) {
      const target = state.messages.find((message) => message.id === state.locatingId)
      if (target) {
        openPreview(target, state.messages.indexOf(target))
      } else {
        cancelLocate()
        state.notice = "该轮已不在会话中"
        state.noticeUntil = Date.now() + 3000
      }
    }
  }
  const sessionID = sessionIDFromPath()
  if (sessionID && revertedID(sessionID) !== state.revertID) render()
  updateStatus()
}, 1000)
})()
