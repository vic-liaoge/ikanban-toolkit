export function normalize(text) {
  if (typeof text !== "string") return "(无文本)"
  return text.replace(/\s+/g, " ").trim().slice(0, 240) || "(无文本)"
}

export function isPreviewMode(input) {
  return Boolean(input && (input.coarse || input.width < 768))
}

export function buildAscCursor(id) {
  return btoa(JSON.stringify({ id, order: "asc", direction: "next" }))
}

export function isReverted(id, revertID) {
  return Boolean(revertID) && id >= revertID
}

export function extractParts(content) {
  if (!Array.isArray(content)) return []
  const items = []
  for (const part of content) {
    if (!part || typeof part !== "object") continue
    if (part.type === "text" && typeof part.text === "string") {
      items.push({ kind: "text", text: part.text })
    } else if (part.type === "tool") {
      const name =
        part.name ??
        (part.tool && typeof part.tool === "object" ? part.tool.name : part.tool) ??
        "tool"
      items.push({ kind: "tool", text: `[tool] ${String(name)}` })
    }
  }
  return items
}

export function collectTurn(messages, limit = 600) {
  const items = []
  let done = false
  let truncated = false
  for (const message of Array.isArray(messages) ? messages : []) {
    if (!message || typeof message !== "object") continue
    if (message.type === "user") {
      done = true
      break
    }
    items.push(...extractParts(message.content))
    if (items.length >= limit) {
      truncated = true
      break
    }
  }
  return { items, done, truncated }
}

export function loadPhase(elapsedMs) {
  if (elapsedMs < 5000) return "loading"
  if (elapsedMs < 15000) return "slow"
  return "fallback"
}

export function nextPreviewCursor(cursorNext, messages) {
  if (cursorNext) return cursorNext
  const last = Array.isArray(messages) && messages.length ? messages[messages.length - 1] : null
  return last && last.id ? buildAscCursor(last.id) : null
}

export function turnTruncated(collected) {
  return Boolean(collected && (collected.truncated || !collected.done))
}

export function rootHasTurns(input) {
  return Boolean(input && input.open && input.active)
}

export function sameLocateIntent(entry, sessionID, targetID) {
  return Boolean(entry && entry.sessionID === sessionID && entry.targetID === targetID)
}

export function turnInterpretLabel(index) {
  return `解读第 ${index + 1} 轮`
}

export function interpretationAction(hasOpen) {
  return hasOpen ? "open" : "refresh"
}

function tokenNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function tokenParts(tokens) {
  const cache = tokens && typeof tokens === "object" && tokens.cache && typeof tokens.cache === "object" ? tokens.cache : {}
  return {
    input: tokenNumber(tokens && tokens.input),
    output: tokenNumber(tokens && tokens.output),
    reasoning: tokenNumber(tokens && tokens.reasoning),
    cacheRead: tokenNumber(cache.read) || tokenNumber(tokens && tokens.cacheRead),
    cacheWrite: tokenNumber(cache.write) || tokenNumber(tokens && tokens.cacheWrite),
    total: tokenNumber(tokens && tokens.total),
  }
}

export function tokenTotal(tokens) {
  if (typeof tokens === "number" && Number.isFinite(tokens)) return tokens
  if (!tokens || typeof tokens !== "object") return 0
  const parts = tokenParts(tokens)
  const sum = parts.input + parts.output + parts.reasoning + parts.cacheRead + parts.cacheWrite
  if (sum > 0) return Math.max(sum, parts.total)
  return parts.total
}

export function roundContextTokens(round) {
  if (!round || typeof round !== "object") return 0
  return tokenTotal(round.lastAssistantTokens)
}

function emptyTokens() {
  return { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
}

function addTokens(target, value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    target.total += value
    return
  }
  if (!value || typeof value !== "object") return
  const parts = tokenParts(value)
  target.input += parts.input
  target.output += parts.output
  target.reasoning += parts.reasoning
  target.cacheRead += parts.cacheRead
  target.cacheWrite += parts.cacheWrite
  target.total += tokenTotal(value)
}

function addCost(current, value) {
  if (typeof value === "number" && Number.isFinite(value)) return current + value
  if (value && typeof value === "object") {
    const amount = typeof value.total === "number" ? value.total : value.cost
    if (typeof amount === "number" && Number.isFinite(amount)) return current + amount
  }
  return current
}

function contentText(content) {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .filter((part) => part && part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
}

function toolOutput(part) {
  const toolState = part && part.state && typeof part.state === "object" ? part.state : {}
  const toolError = toolState.error
  if (typeof toolError === "string" && toolError) return toolError
  if (toolError && typeof toolError === "object" && typeof toolError.message === "string" && toolError.message) {
    return toolError.message
  }
  const metadata = toolState.metadata && typeof toolState.metadata === "object" ? toolState.metadata : {}
  for (const key of ["output", "result", "summary"]) {
    const value = metadata[key]
    if (typeof value === "string") return value
    if (value != null && typeof value !== "object") return String(value)
  }
  if (typeof toolState.content === "string") return toolState.content
  if (Array.isArray(toolState.content)) {
    return toolState.content
      .map((item) => {
        if (typeof item === "string") return item
        if (item && typeof item.text === "string") return item.text
        return ""
      })
      .filter(Boolean)
      .join("\n")
  }
  return ""
}

export function subagentFromPart(part) {
  if (!part || typeof part !== "object") return undefined
  if (part.type !== "tool" || part.name !== "subagent") return undefined
  const toolState = part.state && typeof part.state === "object" ? part.state : {}
  const metadata = toolState.metadata && typeof toolState.metadata === "object" ? toolState.metadata : {}
  const input = toolState.input && typeof toolState.input === "object" ? toolState.input : {}
  return {
    sessionID: metadata.sessionID || part.sessionID || undefined,
    agent: typeof input.agent === "string" && input.agent ? input.agent : "subagent",
    description: typeof input.description === "string" ? input.description : "",
    status: typeof toolState.status === "string" && toolState.status ? toolState.status : "running",
  }
}

function messageModel(message) {
  if (!message || typeof message !== "object") return undefined
  const info = message.info && typeof message.info === "object" ? message.info : {}
  const rawModel = message.model != null ? message.model : info.model
  const providerID =
    (typeof info.providerID === "string" && info.providerID) ||
    (typeof message.providerID === "string" && message.providerID) ||
    (rawModel && typeof rawModel === "object" && typeof rawModel.providerID === "string" ? rawModel.providerID : "") ||
    ""
  const modelID =
    (typeof info.modelID === "string" && info.modelID) ||
    (typeof message.modelID === "string" && message.modelID) ||
    (typeof rawModel === "string" ? rawModel : "") ||
    (rawModel && typeof rawModel === "object" && typeof rawModel.id === "string" ? rawModel.id : "") ||
    ""
  const name =
    (rawModel && typeof rawModel === "object" && typeof rawModel.name === "string" && rawModel.name) ||
    (typeof info.modelName === "string" && info.modelName) ||
    ""
  if (!providerID && !modelID && !name) return undefined
  return { providerID, modelID, name: name || modelID || providerID }
}

export function buildRound(messages, userMessageID) {
  const list = Array.isArray(messages) ? messages : []
  const start = list.findIndex((message) => message && message.type === "user" && message.id === userMessageID)
  if (start < 0) return undefined
  const target = list[start]
  const userText = contentText(target.content) || (typeof target.text === "string" ? target.text : "")
  const steps = []
  const subagents = []
  const assistantMessageIDs = []
  const tokens = emptyTokens()
  let cost = 0
  let model
  let lastAssistantTokens
  for (let index = start + 1; index < list.length; index += 1) {
    const message = list[index]
    if (!message || typeof message !== "object") continue
    if (message.type === "user") break
    if (message.type === "assistant") {
      assistantMessageIDs.push(message.id)
      const foundModel = messageModel(message)
      if (foundModel) model = foundModel
      const assistantTokens =
        message.tokens || (message.info && typeof message.info === "object" ? message.info.tokens : undefined)
      if (assistantTokens != null && tokenTotal(assistantTokens) > 0) lastAssistantTokens = assistantTokens
    }
    const messageTokens =
      message.tokens || (message.info && typeof message.info === "object" ? message.info.tokens : undefined)
    if (messageTokens != null) addTokens(tokens, messageTokens)
    const messageCost =
      message.cost != null ? message.cost : message.info && typeof message.info === "object" ? message.info.cost : undefined
    if (messageCost != null) cost = addCost(cost, messageCost)
    const content = Array.isArray(message.content) ? message.content : []
    content.forEach((part, partIndex) => {
      if (!part || typeof part !== "object") return
      const fallbackID = `${message.id || "msg"}:p${partIndex}`
      if (part.type === "reasoning" && typeof part.text === "string") {
        const chars = Array.from(part.text).length
        steps.push({
          kind: "reasoning",
          id: part.id || fallbackID,
          messageID: message.id,
          role: message.type,
          text: part.text,
          chars,
          approxTokens: Math.ceil(chars / 4),
        })
        return
      }
      if (part.type === "tool") {
        const id = part.id || part.callID || fallbackID
        const name = part.name || (part.tool && typeof part.tool === "object" ? part.tool.name : part.tool) || "tool"
        const toolState = part.state && typeof part.state === "object" ? part.state : {}
        const subagent = subagentFromPart(part)
        const step = {
          kind: "tool",
          id,
          messageID: message.id,
          role: message.type,
          name,
          input: toolState.input,
          status: typeof toolState.status === "string" && toolState.status ? toolState.status : "running",
          output: toolOutput(part),
        }
        const duration = toolState.metadata && toolState.metadata.durationMs
        if (typeof duration === "number" && Number.isFinite(duration)) step.durationMs = duration
        if (subagent) {
          const ref = {
            callID: id,
            sessionID: subagent.sessionID,
            agent: subagent.agent,
            description: subagent.description,
            status: subagent.status,
          }
          subagents.push(ref)
          step.subagent = ref
        }
        steps.push(step)
        return
      }
      if (part.type === "text" && typeof part.text === "string") {
        steps.push({ kind: "text", id: part.id || fallbackID, messageID: message.id, role: message.type, text: part.text })
      }
    })
  }
  return {
    id: userMessageID,
    userMessageID,
    user: { id: userMessageID, text: userText },
    steps,
    subagents,
    tokens,
    cost,
    model,
    lastAssistantTokens,
    assistantMessageIDs,
  }
}

const SESSION_ROOT_ID = "session-root"

export function buildSessionRound(messages, fallbackTitle) {
  const list = Array.isArray(messages) ? messages.filter((message) => message && typeof message === "object") : []
  if (!list.length) return undefined
  const title =
    typeof fallbackTitle === "string" && fallbackTitle.trim() ? fallbackTitle.trim() : "子会话"
  const userIndex = list.findIndex((message) => message.type === "user")
  if (userIndex >= 0) {
    const user = list[userIndex]
    if (user.id) return buildRound(list, user.id)
    const patched = list.map((message, index) => (index === userIndex ? { ...message, id: SESSION_ROOT_ID } : message))
    return buildRound(patched, SESSION_ROOT_ID)
  }
  const root = { id: SESSION_ROOT_ID, type: "user", content: [{ type: "text", text: title }] }
  const assistants = list.filter((message) => message.type === "assistant")
  return buildRound([root, ...assistants], SESSION_ROOT_ID)
}

export function canOpenChild(depth, visited, sessionID) {
  if (typeof sessionID !== "string" || !sessionID) return false
  const layers = typeof depth === "number" && Number.isFinite(depth) ? Math.max(0, Math.floor(depth)) : 0
  if (layers >= 3) return false
  if (visited && typeof visited.has === "function") return !visited.has(sessionID)
  if (Array.isArray(visited)) return !visited.includes(sessionID)
  return true
}

export function partitionAnalysisNodes(nodes, threshold = 0.6) {
  const list = Array.isArray(nodes) ? nodes.filter((node) => node && typeof node === "object") : []
  const cut = typeof threshold === "number" && Number.isFinite(threshold) ? threshold : 0.6
  const high = []
  const low = []
  for (const node of list) {
    const confidence =
      typeof node.confidence === "number" && Number.isFinite(node.confidence) ? node.confidence : 0
    if (confidence >= cut) high.push(node)
    else low.push(node)
  }
  return { high, low }
}

function mindmapFirstLine(text) {
  const line = String(text == null ? "" : text)
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find(Boolean)
  return line || ""
}

function mindmapLabel(step) {
  if (!step || typeof step !== "object") return "步骤"
  if (step.kind === "reasoning") {
    const line = mindmapFirstLine(step.text)
    return `思考：${line ? line.slice(0, 40) : "（无内容）"}`
  }
  if (step.kind === "tool") {
    if (step.subagent && step.subagent.agent) return `子代理：${step.subagent.agent}`
    return `工具：${step.name || "tool"}`
  }
  if (step.kind === "text") {
    const line = mindmapFirstLine(step.text)
    return `回答：${line ? line.slice(0, 40) : "（无内容）"}`
  }
  return "步骤"
}

export function mindmapRows(round, limit = 40) {
  const steps = Array.isArray(round && round.steps) ? round.steps : []
  const max = Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : 40
  const rows = steps.slice(0, max).map((step, index) => ({
    index,
    kind: step && step.kind,
    label: mindmapLabel(step),
    step,
  }))
  return { rows, overflow: Math.max(0, steps.length - rows.length) }
}

export function escapeSvgText(text) {
  return String(text == null ? "" : text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

const EVIDENCE_LIMIT = 40

const FAILURE_STATUS = new Set([
  "error",
  "failed",
  "failure",
  "cancelled",
  "canceled",
  "aborted",
  "timeout",
  "timedout",
])

const FISHBONE_BRANCHES = [
  { key: "constraint", label: "约束" },
  { key: "evidence", label: "证据" },
  { key: "failure", label: "失败与重试" },
  { key: "verification", label: "验证" },
  { key: "subtask", label: "子任务" },
]

function evidenceShorten(text, max) {
  const chars = Array.from(String(text == null ? "" : text))
  if (chars.length <= max) return chars.join("")
  return `${chars.slice(0, max).join("")}…`
}

function looksLikeSystemPrompt(text) {
  const value = String(text == null ? "" : text)
  if (!value) return false
  if (/<system[\s>]/i.test(value)) return true
  if (/(^|\n)\s*(system prompt|system message|系统提示词|系统提示)\s*[:：]/i.test(value)) return true
  return /^\s*(system prompt|system message|系统提示词|系统提示)/i.test(value)
}

export function isSystemStep(step) {
  if (!step || typeof step !== "object") return false
  const role = String(step.role || step.messageType || step.type || "").toLowerCase()
  if (role === "system") return true
  if (step.kind === "system") return true
  return looksLikeSystemPrompt(step.text)
}

function evidenceInputValue(input, keys) {
  if (!input || typeof input !== "object") return ""
  for (const key of keys) {
    const value = input[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

function evidenceToolSummary(step) {
  const input = step && step.input
  if (typeof input === "string" && input.trim()) return input.trim()
  return evidenceInputValue(input, ["path", "file", "filePath", "filename", "command", "cmd", "description", "query", "prompt"])
}

function evidenceLabel(step) {
  if (!step || typeof step !== "object") return "步骤"
  if (step.kind === "reasoning") {
    const line = mindmapFirstLine(step.text)
    return `思考：${line ? evidenceShorten(line, 40) : "（无内容）"}`
  }
  if (step.kind === "tool") {
    if (step.subagent && step.subagent.agent) return `子任务：${step.subagent.agent}`
    const summary = evidenceToolSummary(step)
    return `工具：${step.name || "tool"}${summary ? ` · ${evidenceShorten(summary, 40)}` : ""}`
  }
  if (step.kind === "text") {
    const line = mindmapFirstLine(step.text)
    return `回答：${line ? evidenceShorten(line, 40) : "（无内容）"}`
  }
  return "步骤"
}

function pushKeyword(target, value) {
  if (typeof value !== "string") return
  const keyword = value.trim().toLowerCase()
  if (keyword.length < 2) return
  if (!target.includes(keyword)) target.push(keyword)
}

function evidenceKeywords(step) {
  const keywords = []
  const input = step && step.input
  if (input && typeof input === "object") {
    for (const key of ["path", "file", "filePath", "filename"]) {
      const value = input[key]
      if (typeof value === "string" && value.trim()) {
        pushKeyword(keywords, value)
        const parts = value.split(/[\\/]/).filter(Boolean)
        if (parts.length) pushKeyword(keywords, parts[parts.length - 1])
      }
    }
    for (const key of ["command", "cmd"]) {
      const value = input[key]
      if (typeof value !== "string" || !value.trim()) continue
      pushKeyword(keywords, value)
      for (const token of value.split(/\s+/)) {
        const clean = token.replace(/^["']|["']$/g, "")
        if (!clean || /^[-|&;<>()]+$/.test(clean)) continue
        pushKeyword(keywords, clean)
      }
    }
    for (const key of ["description", "query", "prompt"]) {
      const value = input[key]
      if (typeof value === "string" && value.trim().length >= 4) pushKeyword(keywords, value)
    }
  }
  if (step && step.subagent && typeof step.subagent.description === "string") {
    pushKeyword(keywords, step.subagent.description)
  }
  return keywords
}

function keywordInText(text, keyword) {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, (char) => `\\${char}`)
  try {
    return new RegExp(`(^|[^a-z0-9_.-])${escaped}([^a-z0-9_.-]|$)`, "i").test(text)
  } catch {
    return false
  }
}

function toolLedToReasoning(step, reasoningText) {
  if (!step || step.kind !== "tool" || typeof reasoningText !== "string") return false
  return evidenceKeywords(step).some((keyword) => keywordInText(reasoningText, keyword))
}

function evidenceStepID(step, index) {
  return step.id || `${step.messageID || "msg"}:${index}`
}

export function buildEvidence(round) {
  const list = Array.isArray(round && round.steps) ? round.steps : []
  const usable = list.filter((step) => step && typeof step === "object" && typeof step.kind === "string" && !isSystemStep(step))
  const steps = usable.slice(0, EVIDENCE_LIMIT)
  const nodes = steps.map((step, index) => {
    const id = evidenceStepID(step, index)
    return {
      id,
      kind: step.kind,
      label: evidenceLabel(step),
      messageID: step.messageID,
      partID: step.id || id,
      status: step.status,
      system: isSystemStep(step),
      step,
    }
  })
  const edges = []
  for (let index = 0; index < nodes.length - 1; index += 1) {
    const current = nodes[index]
    const next = nodes[index + 1]
    let relation = "next"
    if (
      current.step.kind === "tool" &&
      next.step.kind === "reasoning" &&
      !next.system &&
      toolLedToReasoning(current.step, next.step.text)
    ) {
      relation = "led_to"
    }
    edges.push({ from: current.id, to: next.id, relation })
  }
  const user = round && round.user && typeof round.user === "object"
    ? { id: round.user.id || round.userMessageID || "user", text: round.user.text || "" }
    : undefined
  return {
    nodes,
    edges,
    overflow: Math.max(0, usable.length - steps.length),
    totalSteps: usable.length,
    user,
  }
}

function evidenceItem(node, label, inferred = false, extra = {}) {
  return {
    id: node ? node.id : "user",
    kind: node ? node.kind : "user",
    label,
    inferred,
    messageID: node ? node.messageID : undefined,
    partID: node ? node.partID : null,
    status: node ? node.status : undefined,
    step: node ? node.step : undefined,
    ...extra,
  }
}

function isFailureStep(step) {
  const status = String((step && step.status) || "").toLowerCase()
  if (FAILURE_STATUS.has(status)) return true
  const first = mindmapFirstLine(step && step.output)
  if (!first) return false
  return /^(error|failed|failure|exception)/i.test(first) || /^(失败|错误|异常)/.test(first)
}

function isVerificationStep(step) {
  const summary = `${(step && step.name) || ""} ${evidenceToolSummary(step || {})}`
  if (!summary.trim()) return false
  return (
    /\b(test|tests|check|verify|lint|typecheck|build|pytest|vitest|jest|tsc)\b/i.test(summary) ||
    /验证|测试|检查|验收/.test(summary)
  )
}

function inferredBranch(text) {
  const value = String(text == null ? "" : text)
  if (/失败|错误|重试|异常|retry|failed|error/i.test(value)) return "failure"
  if (/验证|测试|检查|验收|通过|verify|tested|check/i.test(value)) return "verification"
  if (/限制|约束|必须|不能|只允许|要求|limit|constraint|must not/i.test(value)) return "constraint"
  return ""
}

function toolItemLabel(step, prefix = "") {
  const summary = evidenceToolSummary(step)
  const base = summary ? `${step.name || "tool"} · ${evidenceShorten(summary, 48)}` : step.name || "tool"
  return `${prefix}${base}`
}

export function fishboneRows(evidence) {
  const source = evidence && typeof evidence === "object" ? evidence : {}
  const nodes = Array.isArray(source.nodes) ? source.nodes : []
  const branches = FISHBONE_BRANCHES.map((branch) => ({ key: branch.key, label: branch.label, items: [] }))
  const branchFor = (key) => branches.find((branch) => branch.key === key)

  const userText = source.user && typeof source.user.text === "string" ? source.user.text : ""
  if (userText.trim() && !looksLikeSystemPrompt(userText)) {
    branchFor("constraint").items.push({
      id: source.user.id || "user",
      kind: "user",
      label: `用户要求：${evidenceShorten(userText, 60)}`,
      inferred: false,
      messageID: source.user.id,
      partID: null,
      status: undefined,
      step: undefined,
    })
  }

  let lastFailure = null
  for (const node of nodes) {
    if (!node || !node.step || typeof node.step !== "object") continue
    const step = node.step
    if (node.system || isSystemStep(step)) continue
    if (step.kind === "tool") {
      const isSubtask = Boolean(step.subagent) || step.name === "subagent"
      if (isSubtask) {
        const agent = (step.subagent && step.subagent.agent) || evidenceToolSummary(step) || "subagent"
        const description = step.subagent && step.subagent.description ? ` · ${evidenceShorten(step.subagent.description, 40)}` : ""
        branchFor("subtask").items.push(evidenceItem(node, `子任务 · ${agent}${description}`))
        lastFailure = null
        continue
      }
      if (isFailureStep(step)) {
        branchFor("failure").items.push(evidenceItem(node, toolItemLabel(step, "失败 · ")))
        lastFailure = { name: step.name || "tool", summary: evidenceToolSummary(step) }
        continue
      }
      if (lastFailure && (step.name || "tool") === lastFailure.name) {
        branchFor("failure").items.push(evidenceItem(node, toolItemLabel(step, "重试 · "), true))
        lastFailure = null
        continue
      }
      lastFailure = null
      if (isVerificationStep(step)) {
        branchFor("verification").items.push(evidenceItem(node, toolItemLabel(step, "验证 · ")))
      } else {
        branchFor("evidence").items.push(evidenceItem(node, toolItemLabel(step)))
      }
      continue
    }
    if (step.kind === "reasoning" || step.kind === "text") {
      const text = typeof step.text === "string" ? step.text : ""
      if (!text.trim() || looksLikeSystemPrompt(text)) continue
      const key = inferredBranch(text)
      if (!key) continue
      const line = mindmapFirstLine(text)
      branchFor(key).items.push(evidenceItem(node, `推断 · ${evidenceShorten(line || text, 48)}`, true))
    }
  }
  const overflow = Number.isFinite(source.overflow) ? Math.max(0, Math.floor(source.overflow)) : 0
  return { branches, overflow }
}

export function resolveEvidence(round, evidenceID) {
  if (!evidenceID) return undefined
  const list = Array.isArray(round && round.steps) ? round.steps : []
  const steps = list.filter((step) => step && typeof step === "object" && typeof step.kind === "string" && !isSystemStep(step))
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]
    const id = evidenceStepID(step, index)
    if (id === evidenceID) return { messageID: step.messageID, partID: step.id || id }
  }
  return undefined
}

export const ANALYSIS_BRANCHES = [
  { key: "constraint", label: "约束" },
  { key: "action", label: "动作" },
  { key: "evidence", label: "证据" },
  { key: "failure", label: "失败与重试" },
  { key: "verification", label: "验证" },
  { key: "result", label: "结论" },
]

export const DEFAULT_CONTEXT_LIMIT = 128000
const ANALYSIS_INPUT_LIMIT = 80000
const ANALYSIS_CONTEXT_RATIO = 0.6
const ANALYSIS_PROMPT_BUDGET = 24000
const ANALYSIS_REASONING_LIMIT = 2000
const ANALYSIS_TOOL_LIMIT = 500
const ANALYSIS_TEXT_LIMIT = 1200
const ANALYSIS_NODE_LIMIT = 30

const ANALYSIS_SCHEMA = `{
  "summary": "一句话总结本轮（不超过 200 字）",
  "nodes": [
    {
      "id": "n1",
      "title": "节点标题（不超过 40 字）",
      "detail": "节点说明（不超过 200 字）",
      "branch": "constraint|action|evidence|failure|verification|result",
      "confidence": 0.8,
      "evidence": ["当前轮证据ID"]
    }
  ]
}`

const ANALYSIS_RULES = `证据规则：
1. 每个 node 必须至少有 1 个 evidence，且只能引用下方【本轮步骤与证据 ID】列出的当前轮证据 ID。
2. 禁止引用其他轮次、历史消息或未列出的 ID；没有证据支撑的内容不要输出。
3. 禁止编造文件、命令、路径、输出或结论；detail 必须能对应到证据。
4. confidence 为 0 到 1 的数字，表示该判断的证据强度。
5. nodes 最多 30 个；branch 只能是 schema 中列出的值。`

function analysisClip(value, limit) {
  const chars = Array.from(String(value == null ? "" : value))
  if (chars.length <= limit) return chars.join("")
  return `${chars.slice(0, limit).join("")}…（已截断）`
}

function analysisStringify(value) {
  if (value == null) return ""
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function analysisEvidenceNodes(round) {
  const nodes = []
  const user = round && round.user && typeof round.user === "object" ? round.user : null
  if (user && typeof user.text === "string" && user.text.trim()) {
    nodes.push({
      id: typeof user.id === "string" && user.id ? user.id : round.userMessageID || "user",
      kind: "user",
      label: "本轮用户目标",
      text: user.text,
    })
  }
  const evidence = buildEvidence(round)
  for (const node of evidence.nodes) {
    nodes.push({ id: node.id, kind: node.kind, label: node.label, step: node.step })
  }
  return nodes
}

function analysisStepBlock(node) {
  if (node.kind === "user") {
    return [`证据ID: ${node.id}`, "类型: user", `用户要求: ${analysisClip(node.text, ANALYSIS_REASONING_LIMIT)}`].join("\n")
  }
  const step = node.step || {}
  const lines = [`证据ID: ${node.id}`, `类型: ${step.kind || node.kind || "step"}`, `摘要: ${analysisClip(node.label, 120)}`]
  if (step.kind === "reasoning") {
    lines.push(`思考: ${analysisClip(step.text, ANALYSIS_REASONING_LIMIT) || "（空）"}`)
  } else if (step.kind === "tool") {
    lines.push(`工具: ${step.name || "tool"}`)
    if (step.status) lines.push(`状态: ${step.status}`)
    lines.push(`参数: ${analysisClip(analysisStringify(step.input), ANALYSIS_TOOL_LIMIT) || "（无参数）"}`)
    lines.push(`结果: ${analysisClip(analysisStringify(step.output), ANALYSIS_TOOL_LIMIT) || "（无输出）"}`)
  } else if (step.kind === "text") {
    lines.push(`回答: ${analysisClip(step.text, ANALYSIS_TEXT_LIMIT) || "（空）"}`)
  }
  return lines.join("\n")
}

export function buildAnalysisPrompt(round, options = {}) {
  const strict = Boolean(options && options.strict)
  const evidenceNodes = analysisEvidenceNodes(round)
  const userText = round && round.user && typeof round.user.text === "string" ? round.user.text : ""
  const header = [
    "你是对话轮次分析助手。请基于下方【本轮目标】和【本轮步骤与证据 ID】分析这一轮：目标、约束、关键动作、证据、失败与重试、验证、结论。",
    "",
    "禁止调用任何工具；只输出 JSON。",
    "只输出一个 JSON 对象，不要 Markdown 代码块，不要解释文字。",
    strict ? "【严格重试】上一次输出无法解析为 JSON。这一次必须严格按 schema 只输出 JSON，不要输出任何其他字符。" : "",
    "",
    "JSON schema：",
    ANALYSIS_SCHEMA,
    "",
    ANALYSIS_RULES,
    "",
    "【本轮目标】",
    `用户要求: ${analysisClip(userText, ANALYSIS_REASONING_LIMIT) || "（无文本）"}`,
    "",
    "【本轮步骤与证据 ID】",
  ]
    .filter((line, index, list) => line !== "" || (index > 0 && list[index - 1] !== ""))
    .join("\n")

  const blocks = []
  let used = 0
  const budget = ANALYSIS_PROMPT_BUDGET - header.length - 200
  let truncated = false
  for (const node of evidenceNodes) {
    const block = analysisStepBlock(node)
    if (used + block.length + 2 > budget) {
      truncated = true
      break
    }
    blocks.push(block)
    used += block.length + 2
  }
  if (!blocks.length) truncated = Boolean(evidenceNodes.length)

  const tail = truncated ? `\n\n（证据过多，其余步骤已按 24000 字符预算截断。）` : ""
  return `${header}\n${blocks.join("\n\n")}${tail}`
}

export function parseAnalysis(text) {
  if (typeof text !== "string") return undefined
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start < 0 || end <= start) return undefined
  let parsed
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return undefined
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined
  return parsed
}

function analysisBranch(value) {
  const key = typeof value === "string" ? value.trim() : ""
  return ANALYSIS_BRANCHES.some((branch) => branch.key === key) ? key : "evidence"
}

export function validateAnalysis(analysis, round) {
  if (!analysis || typeof analysis !== "object" || Array.isArray(analysis)) {
    return { analysis: undefined, rejected: 0 }
  }
  const validIDs = new Set(analysisEvidenceNodes(round).map((node) => node.id))
  const incoming = Array.isArray(analysis.nodes) ? analysis.nodes : []
  const nodes = []
  let rejected = 0
  for (const raw of incoming) {
    if (nodes.length >= ANALYSIS_NODE_LIMIT) {
      rejected += 1
      continue
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      rejected += 1
      continue
    }
    const evidence = []
    if (Array.isArray(raw.evidence)) {
      for (const id of raw.evidence) {
        if (typeof id !== "string" || !validIDs.has(id)) continue
        if (!evidence.includes(id)) evidence.push(id)
      }
    }
    if (!evidence.length) {
      rejected += 1
      continue
    }
    const confidence =
      typeof raw.confidence === "number" && Number.isFinite(raw.confidence)
        ? Math.max(0, Math.min(1, raw.confidence))
        : 0.5
    const title = analysisClip(typeof raw.title === "string" ? raw.title.trim() : "", 120) || `节点 ${nodes.length + 1}`
    nodes.push({
      id: typeof raw.id === "string" && raw.id ? raw.id : `n${nodes.length + 1}`,
      title,
      detail: analysisClip(typeof raw.detail === "string" ? raw.detail : "", 1000),
      branch: analysisBranch(raw.branch),
      confidence,
      evidence,
    })
  }
  return {
    analysis: {
      summary: analysisClip(typeof analysis.summary === "string" ? analysis.summary : "", 500),
      nodes,
    },
    rejected,
  }
}

export function shouldBlockAnalysis(contextTokens, limit, estimatedInput) {
  const context = typeof contextTokens === "number" && Number.isFinite(contextTokens) && contextTokens > 0 ? contextTokens : 0
  const maximum =
    typeof limit === "number" && Number.isFinite(limit) && limit > 0 ? limit : DEFAULT_CONTEXT_LIMIT
  const input = typeof estimatedInput === "number" && Number.isFinite(estimatedInput) && estimatedInput > 0 ? estimatedInput : 0
  if (context / maximum >= ANALYSIS_CONTEXT_RATIO) {
    return {
      blocked: true,
      reason: `上下文已用 ${Math.round((context / maximum) * 100)}%（达到 60% 保护阈值）`,
    }
  }
  if (input > ANALYSIS_INPUT_LIMIT) {
    return { blocked: true, reason: `估算输入（含会话上下文）${input} Token，超过 80000 Token 上限` }
  }
  return { blocked: false }
}

function fnv1aHex(value) {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, "0")
}

export function analysisCacheKey(sessionID, roundID, providerID, modelID, historyAnchor, prompt) {
  const material = [sessionID, roundID, providerID, modelID, historyAnchor, prompt]
    .map((value) => (value == null ? "" : String(value)))
    .join("\u0000")
  return `ikanban-analysis-${fnv1aHex(material)}`
}

export function contextTokenCount(round) {
  if (!round || typeof round !== "object") return 0
  const lastAssistantTotal = tokenTotal(round.lastAssistantTokens)
  if (lastAssistantTotal > 0) return lastAssistantTotal
  return tokenTotal(round.tokens)
}

export function sessionContextTokens(payload) {
  if (!payload || typeof payload !== "object") return 0
  const data = payload.data
  let messages = null
  if (Array.isArray(data)) messages = data
  else if (data && Array.isArray(data.messages)) messages = data.messages
  else if (Array.isArray(payload.messages)) messages = payload.messages
  else if (Array.isArray(payload)) messages = payload
  if (messages) {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (!message || typeof message !== "object") continue
      const type = message.type || message.role || (message.info && (message.info.type || message.info.role))
      if (type && type !== "assistant") continue
      const tokens = message.tokens != null ? message.tokens : message.info ? message.info.tokens : undefined
      const total = tokenTotal(tokens)
      if (total > 0) return total
    }
  }
  const direct = [
    data && data.tokens,
    payload.tokens,
    data && data.contextTokens,
    payload.contextTokens,
    data && data.total,
    payload.total,
  ]
  for (const value of direct) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value
    const total = tokenTotal(value)
    if (total > 0) return total
  }
  return 0
}

export function analysisEstimatedInput(contextTokens, prompt) {
  const context = typeof contextTokens === "number" && Number.isFinite(contextTokens) && contextTokens > 0 ? contextTokens : 0
  const chars = typeof prompt === "string" ? prompt.length : 0
  return context + Math.ceil(chars / 3.5)
}
