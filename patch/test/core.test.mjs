import test from "node:test"
import assert from "node:assert/strict"
import {
  normalize,
  isPreviewMode,
  buildAscCursor,
  isReverted,
  extractParts,
  collectTurn,
  loadPhase,
  nextPreviewCursor,
  turnTruncated,
  rootHasTurns,
  sameLocateIntent,
  turnInterpretLabel,
  interpretationAction,
  buildRound,
  subagentFromPart,
  mindmapRows,
  escapeSvgText,
  tokenTotal,
  roundContextTokens,
  buildEvidence,
  fishboneRows,
  resolveEvidence,
  isSystemStep,
  buildAnalysisPrompt,
  parseAnalysis,
  validateAnalysis,
  shouldBlockAnalysis,
  analysisCacheKey,
  contextTokenCount,
  sessionContextTokens,
  analysisEstimatedInput,
  buildSessionRound,
  canOpenChild,
  partitionAnalysisNodes,
  ANALYSIS_BRANCHES,
} from "../public/ikanban-enhancements-core.js"

test("normalize collapses whitespace and caps at 240", () => {
  assert.equal(normalize(" a  b\n c "), "a b c")
  assert.equal(normalize("x".repeat(300)).length, 240)
  assert.equal(normalize(undefined), "(无文本)")
})

test("isPreviewMode uses coarse pointer or narrow width", () => {
  assert.equal(isPreviewMode({ coarse: true, width: 1200 }), true)
  assert.equal(isPreviewMode({ coarse: false, width: 390 }), true)
  assert.equal(isPreviewMode({ coarse: false, width: 1024 }), false)
})

test("buildAscCursor encodes id/order/direction", () => {
  const decoded = JSON.parse(Buffer.from(buildAscCursor("msg_1"), "base64").toString("utf8"))
  assert.deepEqual(decoded, { id: "msg_1", order: "asc", direction: "next" })
})

test("isReverted compares message ids", () => {
  assert.equal(isReverted("msg_c", "msg_c"), true)
  assert.equal(isReverted("msg_d", "msg_c"), true)
  assert.equal(isReverted("msg_b", "msg_c"), false)
  assert.equal(isReverted("msg_d", undefined), false)
})

test("extractParts keeps text and summarizes tools", () => {
  assert.deepEqual(
    extractParts([
      { type: "text", text: "hi" },
      { type: "tool", tool: "bash" },
      { type: "tool", name: "shell" },
      { type: "reasoning", text: "skip" },
    ]),
    [
      { kind: "text", text: "hi" },
      { kind: "tool", text: "[tool] bash" },
      { kind: "tool", text: "[tool] shell" },
    ],
  )
})

test("collectTurn stops before next user and flags truncation", () => {
  const messages = [
    { type: "assistant", content: [{ type: "text", text: "a1" }] },
    { type: "assistant", content: [{ type: "tool", tool: "bash" }] },
    { type: "user", text: "next" },
    { type: "assistant", content: [{ type: "text", text: "a2" }] },
  ]
  const turn = collectTurn(messages)
  assert.equal(turn.done, true)
  assert.equal(turn.truncated, false)
  assert.deepEqual(turn.items.map((item) => item.text), ["a1", "[tool] bash"])

  assert.equal(collectTurn([{ type: "assistant", content: [{ type: "text", text: "x" }] }]).done, false)
  assert.equal(collectTurn([{ type: "assistant", content: [{ type: "text", text: "x" }] }], 0).truncated, true)
})

test("loadPhase has 5s/15s thresholds", () => {
  assert.equal(loadPhase(0), "loading")
  assert.equal(loadPhase(5000), "slow")
  assert.equal(loadPhase(15000), "fallback")
})

test("nextPreviewCursor uses response cursor or last message id", () => {
  assert.equal(nextPreviewCursor("next-1", []), "next-1")
  const built = nextPreviewCursor(undefined, [{ id: "msg_last" }])
  const decoded = JSON.parse(Buffer.from(built, "base64").toString("utf8"))
  assert.deepEqual(decoded, { id: "msg_last", order: "asc", direction: "next" })
  assert.equal(nextPreviewCursor(undefined, []), null)
})

test("turnTruncated marks incomplete turns", () => {
  assert.equal(turnTruncated({ done: true, truncated: false }), false)
  assert.equal(turnTruncated({ done: false, truncated: false }), true)
  assert.equal(turnTruncated({ done: true, truncated: true }), true)
})

test("rootHasTurns only pads an active open session", () => {
  assert.equal(rootHasTurns({ open: true, active: true }), true)
  assert.equal(rootHasTurns({ open: true, active: false }), false)
  assert.equal(rootHasTurns({ open: false, active: true }), false)
})

test("sameLocateIntent matches session and target", () => {
  const entry = { sessionID: "ses_1", targetID: "msg_1" }
  assert.equal(sameLocateIntent(entry, "ses_1", "msg_1"), true)
  assert.equal(sameLocateIntent(entry, "ses_2", "msg_1"), false)
  assert.equal(sameLocateIntent(entry, "ses_1", "msg_2"), false)
  assert.equal(sameLocateIntent(null, "ses_1", "msg_1"), false)
})

test("turnInterpretLabel uses 1-based index", () => {
  assert.equal(turnInterpretLabel(0), "解读第 1 轮")
  assert.equal(turnInterpretLabel(11), "解读第 12 轮")
})

test("interpretationAction asks for refresh when global is missing", () => {
  assert.equal(interpretationAction(false), "refresh")
  assert.equal(interpretationAction(true), "open")
})

test("buildRound stops at next user and keeps reasoning/tool order", () => {
  const messages = [
    { id: "u1", type: "user", content: [{ type: "text", text: "hello" }] },
    {
      id: "a1",
      type: "assistant",
      content: [
        { type: "reasoning", text: "think" },
        { type: "tool", id: "t1", name: "read", state: { status: "completed", input: { path: "a.md" } } },
      ],
    },
    { id: "a2", type: "assistant", content: [{ type: "text", text: "done" }] },
    { id: "u2", type: "user", content: [{ type: "text", text: "next" }] },
  ]
  const round = buildRound(messages, "u1")
  assert.equal(round.steps.length, 3)
  assert.deepEqual(
    round.steps.map((s) => s.kind),
    ["reasoning", "tool", "text"],
  )
})

test("subagentFromPart reads metadata.sessionID", () => {
  const part = {
    type: "tool",
    name: "subagent",
    state: {
      status: "completed",
      input: { agent: "general", description: "review" },
      metadata: { sessionID: "ses_child" },
    },
  }
  assert.deepEqual(subagentFromPart(part), {
    sessionID: "ses_child",
    agent: "general",
    description: "review",
    status: "completed",
  })
})

test("mindmapRows caps at 40 and escapes svg text", () => {
  const round = {
    steps: Array.from({ length: 45 }, (_, i) => ({ kind: "reasoning", text: `step<${i}>` })),
  }
  const result = mindmapRows(round, 40)
  assert.equal(result.rows.length, 40)
  assert.equal(result.overflow, 5)
  assert.equal(escapeSvgText("a<b>&"), "a&lt;b&gt;&amp;")
})

test("tokenTotal sums real cache shape and supports numeric/total", () => {
  assert.equal(
    tokenTotal({ input: 10, output: 5, reasoning: 2, cache: { read: 100, write: 20 } }),
    137,
  )
  assert.equal(tokenTotal(42), 42)
  assert.equal(tokenTotal({ total: 99 }), 99)
  assert.equal(tokenTotal(undefined), 0)
})

test("buildRound aggregates real token shape", () => {
  const messages = [
    { id: "u1", type: "user", content: [{ type: "text", text: "hi" }] },
    {
      id: "a1",
      type: "assistant",
      tokens: { input: 10, output: 5, reasoning: 2, cache: { read: 100, write: 20 } },
      content: [],
    },
    { id: "u2", type: "user", content: [] },
  ]
  const round = buildRound(messages, "u1")
  assert.equal(tokenTotal(round.tokens), 137)
  assert.equal(round.tokens.cacheRead, 100)
  assert.equal(round.tokens.cacheWrite, 20)
})

test("buildRound extracts tool content and error message", () => {
  const messages = [
    { id: "u1", type: "user", content: [] },
    {
      id: "a1",
      type: "assistant",
      content: [
        {
          type: "tool",
          id: "t1",
          name: "read",
          state: { status: "completed", input: {}, content: [{ type: "text", text: "file body" }] },
        },
        {
          type: "tool",
          id: "t2",
          name: "bash",
          state: { status: "error", input: {}, error: { message: "boom" } },
        },
      ],
    },
    { id: "u2", type: "user", content: [] },
  ]
  const round = buildRound(messages, "u1")
  assert.equal(round.steps[0].output, "file body")
  assert.equal(round.steps[1].output, "boom")
})

test("buildEvidence links tool result to next reasoning", () => {
  const round = {
    steps: [
      { kind: "tool", id: "t1", name: "read", input: { path: "a.md" }, status: "completed" },
      { kind: "reasoning", id: "r2", text: "a.md says X" },
    ],
  }
  assert.deepEqual(buildEvidence(round).edges, [{ from: "t1", to: "r2", relation: "led_to" }])
})

test("buildEvidence falls back to time-order edges", () => {
  const round = {
    steps: [
      { kind: "reasoning", id: "r1", text: "先看看" },
      { kind: "tool", id: "t1", name: "read", input: { path: "a.md" } },
      { kind: "reasoning", id: "r2", text: "无关内容" },
    ],
  }
  assert.deepEqual(buildEvidence(round).edges, [
    { from: "r1", to: "t1", relation: "next" },
    { from: "t1", to: "r2", relation: "next" },
  ])
})

test("buildEvidence links subagent result to next reasoning", () => {
  const round = {
    steps: [
      {
        kind: "tool",
        id: "s1",
        name: "subagent",
        input: { agent: "general", description: "检查 a.md" },
        subagent: { agent: "general", description: "检查 a.md" },
        status: "completed",
      },
      { kind: "reasoning", id: "r2", text: "检查 a.md 后发现问题" },
    ],
  }
  assert.deepEqual(buildEvidence(round).edges, [{ from: "s1", to: "r2", relation: "led_to" }])
})

test("buildRound propagates role and excludes markerless system prompts", () => {
  const messages = [
    { id: "u1", type: "user", content: [{ type: "text", text: "修复登录" }] },
    {
      id: "sys1",
      type: "system",
      content: [{ type: "text", text: "You are a helpful assistant. You must not read secrets." }],
    },
    { id: "a1", type: "assistant", content: [{ type: "text", id: "a1-t1", text: "已修复登录" }] },
    { id: "u2", type: "user", content: [] },
  ]
  const round = buildRound(messages, "u1")
  const systemStep = round.steps.find((step) => step.messageID === "sys1")
  const assistantStep = round.steps.find((step) => step.messageID === "a1")
  assert.equal(systemStep.role, "system")
  assert.equal(isSystemStep(systemStep), true)
  assert.equal(assistantStep.role, "assistant")
  assert.equal(isSystemStep(assistantStep), false)

  const evidence = buildEvidence(round)
  assert.equal(evidence.nodes.some((node) => node.messageID === "sys1"), false)
  const serialized = JSON.stringify(fishboneRows(evidence).branches)
  assert.equal(serialized.includes("helpful assistant"), false)
  assert.equal(serialized.includes("secrets"), false)
})

test("fishboneRows classifies causes and excludes system prompt text", () => {
  const round = {
    user: { id: "u1", text: "请修复 a.md 的 bug" },
    steps: [
      { kind: "text", id: "sys", messageID: "a1", role: "system", text: "SYSTEM PROMPT: 你是助手" },
      { kind: "reasoning", id: "r0", messageID: "a1", text: "系统提示词要求我不能修改 b.md" },
      { kind: "tool", id: "t1", messageID: "a1", name: "read", input: { path: "a.md" }, status: "completed", output: "ok" },
      { kind: "tool", id: "t2", messageID: "a1", name: "bash", input: { command: "bun test" }, status: "error", output: "failed" },
      {
        kind: "tool",
        id: "t3",
        messageID: "a1",
        name: "subagent",
        input: { agent: "general", description: "检查测试" },
        status: "completed",
        subagent: { agent: "general", description: "检查测试", status: "completed" },
      },
    ],
  }
  const { branches } = fishboneRows(buildEvidence(round))
  const serialized = JSON.stringify(branches)
  assert.equal(serialized.includes("SYSTEM PROMPT"), false)
  assert.equal(serialized.includes("系统提示词"), false)
  assert.equal(serialized.includes("请修复 a.md 的 bug"), true)
  const byKey = Object.fromEntries(branches.map((branch) => [branch.key, branch]))
  assert.equal(byKey.constraint.items.length, 1)
  assert.equal(byKey.evidence.items.some((item) => item.label.includes("a.md")), true)
  assert.equal(byKey.failure.items.some((item) => item.label.includes("bash")), true)
  assert.equal(byKey.subtask.items.some((item) => item.label.includes("general")), true)
})

test("fishboneRows marks inferred causes", () => {
  const round = {
    user: { id: "u1", text: "修复问题" },
    steps: [{ kind: "reasoning", id: "r1", messageID: "a1", text: "上下文限制是不能读取外部网络" }],
  }
  const { branches } = fishboneRows(buildEvidence(round))
  const constraint = branches.find((branch) => branch.key === "constraint")
  assert.equal(
    constraint.items.some((item) => item.inferred && item.label.includes("上下文限制")),
    true,
  )
})

test("resolveEvidence finds a step and returns undefined when missing", () => {
  const round = {
    steps: [
      { kind: "tool", id: "t1", messageID: "msg_a" },
      { kind: "reasoning", id: "r2", messageID: "msg_b" },
    ],
  }
  assert.deepEqual(resolveEvidence(round, "r2"), { messageID: "msg_b", partID: "r2" })
  assert.equal(resolveEvidence(round, "missing"), undefined)
  assert.equal(resolveEvidence({ steps: [] }, "t1"), undefined)
})

test("buildEvidence caps nodes at 40 and reports overflow", () => {
  const round = {
    user: { id: "u1", text: "目标" },
    steps: Array.from({ length: 45 }, (_, index) => ({
      kind: index % 2 === 0 ? "tool" : "reasoning",
      id: `s${index}`,
      messageID: "a1",
      name: "read",
      input: { path: `f${index}.md` },
      status: "completed",
      text: `step ${index}`,
    })),
  }
  const evidence = buildEvidence(round)
  assert.equal(evidence.nodes.length, 40)
  assert.equal(evidence.overflow, 5)
  const rows = fishboneRows(evidence)
  assert.equal(rows.overflow, 5)
})

test("shouldBlockAnalysis blocks at 60% context or 80k estimated input", () => {
  assert.equal(shouldBlockAnalysis(60_000, 100_000, 1_000).blocked, true)
  assert.equal(shouldBlockAnalysis(59_999, 100_000, 1_000).blocked, false)
  assert.equal(shouldBlockAnalysis(10_000, 100_000, 80_001).blocked, true)
  assert.equal(shouldBlockAnalysis(10_000, 100_000, 80_000).blocked, false)
  assert.equal(shouldBlockAnalysis(10_000, 100_000, 1_000).blocked, false)
  const blocked = shouldBlockAnalysis(75_000, 100_000, 1_000)
  assert.equal(typeof blocked.reason, "string")
  assert.equal(blocked.reason.includes("60%"), true)
})

test("parseAnalysis extracts the first JSON object and rejects non-json", () => {
  assert.deepEqual(parseAnalysis('说明\n```json\n{"summary":"ok","nodes":[]}\n```'), {
    summary: "ok",
    nodes: [],
  })
  assert.deepEqual(parseAnalysis('prefix {"summary":"a"} suffix'), { summary: "a" })
  assert.equal(parseAnalysis("not json"), undefined)
  assert.equal(parseAnalysis(""), undefined)
  assert.equal(parseAnalysis("{broken"), undefined)
  assert.equal(parseAnalysis("[1,2,3]"), undefined)
  assert.equal(parseAnalysis(undefined), undefined)
})

test("validateAnalysis drops nodes without current-round evidence", () => {
  const round = {
    id: "u1",
    user: { id: "u1", text: "修复登录" },
    steps: [
      { kind: "tool", id: "t1", messageID: "a1", name: "read", input: { path: "a.md" }, status: "completed" },
      { kind: "reasoning", id: "r2", messageID: "a1", text: "a.md 说明登录失败" },
    ],
  }
  const { analysis, rejected } = validateAnalysis(
    {
      summary: "本轮修复登录",
      nodes: [
        { id: "n1", title: "读取文件", branch: "evidence", confidence: 0.8, evidence: ["t1"] },
        { id: "n2", title: "无证据", branch: "result", evidence: [] },
        { id: "n3", title: "跨轮证据", branch: "result", evidence: ["other-round-step"] },
        { id: "n4", title: "用户目标", branch: "constraint", confidence: 0.4, evidence: ["u1"] },
        null,
      ],
    },
    round,
  )
  assert.equal(analysis.nodes.length, 2)
  assert.deepEqual(analysis.nodes.map((node) => node.id), ["n1", "n4"])
  assert.equal(analysis.nodes[0].confidence, 0.8)
  assert.equal(analysis.nodes[1].confidence, 0.4)
  assert.equal(analysis.summary, "本轮修复登录")
  assert.equal(rejected, 3)
})

test("validateAnalysis caps nodes at 30 and counts the overflow", () => {
  const round = {
    user: { id: "u1", text: "目标" },
    steps: [{ kind: "tool", id: "t1", messageID: "a1", name: "read", input: { path: "a.md" }, status: "completed" }],
  }
  const nodes = Array.from({ length: 35 }, (_, index) => ({
    id: `n${index}`,
    title: `节点 ${index}`,
    branch: "evidence",
    confidence: 0.5,
    evidence: ["t1"],
  }))
  const { analysis, rejected } = validateAnalysis({ summary: "多节点", nodes }, round)
  assert.equal(analysis.nodes.length, 30)
  assert.equal(rejected, 5)
})

test("validateAnalysis canonicalizes branches and default confidence", () => {
  const round = {
    user: { id: "u1", text: "目标" },
    steps: [{ kind: "tool", id: "t1", messageID: "a1", name: "bash", status: "error", output: "failed" }],
  }
  const { analysis } = validateAnalysis(
    { summary: "", nodes: [{ title: "失败", branch: "unknown-branch", evidence: ["t1"] }] },
    round,
  )
  assert.equal(analysis.nodes.length, 1)
  assert.equal(ANALYSIS_BRANCHES.some((branch) => branch.key === analysis.nodes[0].branch), true)
  assert.equal(typeof analysis.nodes[0].confidence, "number")
  assert.equal(analysis.nodes[0].confidence >= 0 && analysis.nodes[0].confidence <= 1, true)
})

test("analysisCacheKey is stable and history-anchor sensitive", () => {
  const base = ["ses_1", "msg_u1", "anthropic", "claude", "anchor-a", "prompt text"]
  const first = analysisCacheKey(...base)
  assert.equal(first, analysisCacheKey(...base))
  assert.notEqual(first, analysisCacheKey("ses_1", "msg_u1", "anthropic", "claude", "anchor-b", "prompt text"))
  assert.notEqual(first, analysisCacheKey("ses_1", "msg_u1", "anthropic", "claude", "anchor-a", "prompt text 2"))
  assert.equal(first.startsWith("ikanban-analysis-"), true)
})

test("contextTokenCount prefers the last assistant total", () => {
  assert.equal(
    contextTokenCount({
      lastAssistantTokens: { input: 100, output: 20, cache: { read: 30, write: 5 } },
      tokens: { total: 999 },
    }),
    155,
  )
  assert.equal(contextTokenCount({ tokens: { input: 1, output: 2 } }), 3)
  assert.equal(contextTokenCount({}), 0)
})

test("roundContextTokens uses the last assistant total, not the sum", () => {
  const messages = [
    { id: "u1", type: "user", content: [] },
    {
      id: "a1",
      type: "assistant",
      tokens: { input: 100, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      content: [],
    },
    {
      id: "a2",
      type: "assistant",
      tokens: { input: 200, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      content: [],
    },
    { id: "u2", type: "user", content: [] },
  ]
  const round = buildRound(messages, "u1")
  assert.equal(roundContextTokens(round), 200)
  assert.equal(round.tokens.input, 300)
  assert.equal(round.tokens.total, 300)
})

test("roundContextTokens normalizes cache tokens", () => {
  const messages = [
    { id: "u1", type: "user", content: [] },
    {
      id: "a1",
      type: "assistant",
      tokens: { input: 10, output: 5, reasoning: 2, cache: { read: 100, write: 20 } },
      content: [],
    },
    { id: "u2", type: "user", content: [] },
  ]
  assert.equal(roundContextTokens(buildRound(messages, "u1")), 137)
})

test("roundContextTokens keeps the last assistant message that has tokens", () => {
  const messages = [
    { id: "u1", type: "user", content: [] },
    { id: "a1", type: "assistant", tokens: { input: 100 }, content: [] },
    { id: "a2", type: "assistant", content: [] },
    { id: "u2", type: "user", content: [] },
  ]
  const round = buildRound(messages, "u1")
  assert.equal(roundContextTokens(round), 100)
  assert.equal(round.tokens.input, 100)
})

test("roundContextTokens ignores an empty token object", () => {
  const messages = [
    { id: "u1", type: "user", content: [] },
    { id: "a1", type: "assistant", tokens: { input: 100 }, content: [] },
    { id: "a2", type: "assistant", tokens: {}, content: [] },
    { id: "u2", type: "user", content: [] },
  ]
  const round = buildRound(messages, "u1")
  assert.equal(roundContextTokens(round), 100)
})

test("buildAnalysisPrompt is JSON-only, evidence-bound and budgeted", () => {
  const long = "x".repeat(5000)
  const round = {
    id: "u1",
    user: { id: "u1", text: "修复登录问题" },
    steps: [
      { kind: "reasoning", id: "r1", messageID: "a1", text: long },
      {
        kind: "tool",
        id: "t1",
        messageID: "a1",
        name: "read",
        status: "completed",
        input: { path: "p".repeat(2000) },
        output: "o".repeat(2000),
      },
    ],
  }
  const prompt = buildAnalysisPrompt(round)
  assert.equal(prompt.includes("禁止调用任何工具"), true)
  assert.equal(prompt.includes("只输出 JSON"), true)
  assert.equal(prompt.includes('"nodes"'), true)
  assert.equal(prompt.includes("证据"), true)
  assert.equal(prompt.includes("修复登录问题"), true)
  assert.equal(prompt.includes("r1"), true)
  assert.equal(prompt.includes("t1"), true)
  assert.equal(prompt.includes("x".repeat(2000)), true)
  assert.equal(prompt.includes("x".repeat(2001)), false)
  assert.equal(prompt.includes("p".repeat(501)), false)
  assert.equal(prompt.includes("o".repeat(501)), false)

  const crowded = {
    id: "u1",
    user: { id: "u1", text: "目标" },
    steps: Array.from({ length: 40 }, (_, index) => ({
      kind: "reasoning",
      id: `r${index}`,
      messageID: "a1",
      text: `${index}:` + "y".repeat(2000),
    })),
  }
  const crowdedPrompt = buildAnalysisPrompt(crowded)
  assert.equal(crowdedPrompt.length <= 24_000, true)
})

test("buildRound captures assistant model and last assistant tokens", () => {
  const messages = [
    { id: "u1", type: "user", content: [] },
    {
      id: "a1",
      type: "assistant",
      tokens: { input: 10, output: 5 },
      info: { providerID: "anthropic", modelID: "claude", model: { name: "Claude" } },
      content: [],
    },
    {
      id: "a2",
      type: "assistant",
      tokens: { input: 20, output: 5 },
      info: { providerID: "openai", modelID: "gpt" },
      content: [],
    },
    { id: "u2", type: "user", content: [] },
  ]
  const round = buildRound(messages, "u1")
  assert.deepEqual(round.model, { providerID: "openai", modelID: "gpt", name: "gpt" })
  assert.equal(tokenTotal(round.lastAssistantTokens), 25)
  assert.equal(contextTokenCount(round), 25)
})

test("sessionContextTokens uses the latest assistant token total", () => {
  const payload = {
    data: [
      { type: "user", text: "开始" },
      { type: "assistant", tokens: { input: 5_000, output: 500 } },
      { type: "user", text: "继续" },
      { type: "assistant", tokens: { input: 70_000, output: 4_000, reasoning: 1_000, cache: { read: 2_000, write: 1_000 } } },
    ],
  }
  assert.equal(sessionContextTokens(payload), 78_000)
  assert.equal(sessionContextTokens([{ type: "assistant", tokens: { total: 12_345 } }]), 12_345)
  assert.equal(sessionContextTokens({ data: { contextTokens: 9_999 } }), 9_999)
  assert.equal(sessionContextTokens({ data: [] }), 0)
  assert.equal(sessionContextTokens(undefined), 0)
})

test("analysisEstimatedInput includes session context and reaches the 80k guard", () => {
  const oldRound = {
    lastAssistantTokens: { input: 4_000, output: 500 },
    tokens: { input: 4_000, output: 500 },
  }
  const contextPayload = {
    data: [
      { type: "assistant", tokens: { input: 5_000, output: 500 } },
      { type: "user", text: "更晚的一轮" },
      { type: "assistant", tokens: { input: 70_000, output: 4_000, reasoning: 1_000, cache: { read: 2_000, write: 1_000 } } },
    ],
  }
  const sessionTokens = sessionContextTokens(contextPayload)
  const prompt = "x".repeat(24_000)
  const sessionEstimate = analysisEstimatedInput(sessionTokens, prompt)
  assert.equal(sessionEstimate, 78_000 + Math.ceil(24_000 / 3.5))
  assert.equal(shouldBlockAnalysis(sessionTokens, 128_000, sessionEstimate).blocked, true)

  const roundEstimate = analysisEstimatedInput(contextTokenCount(oldRound), prompt)
  assert.equal(shouldBlockAnalysis(contextTokenCount(oldRound), 128_000, roundEstimate).blocked, false)

  const nearLimitTokens = 74_000
  const nearLimitEstimate = analysisEstimatedInput(nearLimitTokens, prompt)
  assert.equal(nearLimitEstimate > 80_000, true)
  assert.equal(nearLimitTokens / 128_000 < 0.6, true)
  const blocked = shouldBlockAnalysis(nearLimitTokens, 128_000, nearLimitEstimate)
  assert.equal(blocked.blocked, true)
  assert.equal(blocked.reason.includes("80000"), true)
})

test("buildSessionRound uses the child user message when present", () => {
  const messages = [
    { id: "cu1", type: "user", content: [{ type: "text", text: "检查子任务" }] },
    {
      id: "ca1",
      type: "assistant",
      content: [
        { type: "reasoning", id: "cr1", text: "先读取文件" },
        { type: "tool", id: "ct1", name: "read", state: { status: "completed", input: { path: "a.md" } } },
        { type: "text", id: "ct2", text: "检查完成" },
      ],
    },
  ]
  const round = buildSessionRound(messages, "子代理标题")
  assert.equal(round.id, "cu1")
  assert.equal(round.user.text, "检查子任务")
  assert.deepEqual(round.steps.map((step) => step.kind), ["reasoning", "tool", "text"])
  assert.equal(round.steps[1].name, "read")
  assert.equal(buildSessionRound([], "空子会话"), undefined)
})

test("buildSessionRound synthesizes a root when the child has no user message", () => {
  const messages = [
    { id: "ca1", type: "assistant", content: [{ type: "text", id: "ct1", text: "子代理回复" }] },
    { id: "ca2", type: "assistant", content: [{ type: "reasoning", id: "cr1", text: "再补充" }] },
  ]
  const round = buildSessionRound(messages, "子代理标题")
  assert.equal(round.user.text, "子代理标题")
  assert.equal(round.user.id, round.userMessageID)
  assert.deepEqual(round.steps.map((step) => step.kind), ["text", "reasoning"])
  assert.deepEqual(round.steps.map((step) => step.messageID), ["ca1", "ca2"])
  assert.equal(round.user.text, "子代理标题")
})

test("canOpenChild blocks depth 3, visited sessions and empty ids", () => {
  assert.equal(canOpenChild(0, new Set(), "ses_a"), true)
  assert.equal(canOpenChild(2, new Set(), "ses_a"), true)
  assert.equal(canOpenChild(3, new Set(), "ses_a"), false)
  assert.equal(canOpenChild(0, new Set(["ses_a"]), "ses_a"), false)
  assert.equal(canOpenChild(0, ["ses_a"], "ses_b"), true)
  assert.equal(canOpenChild(0, new Set(), ""), false)
  assert.equal(canOpenChild(0, new Set(), undefined), false)
})

test("partitionAnalysisNodes splits at 0.6 with the threshold counted as high", () => {
  const nodes = [
    { id: "n1", confidence: 0.9 },
    { id: "n2", confidence: 0.6 },
    { id: "n3", confidence: 0.59 },
    { id: "n4", confidence: 0 },
    { id: "n5", confidence: 1 },
  ]
  const { high, low } = partitionAnalysisNodes(nodes)
  assert.deepEqual(high.map((node) => node.id), ["n1", "n2", "n5"])
  assert.deepEqual(low.map((node) => node.id), ["n3", "n4"])
  assert.equal(low.length, 2)
  assert.deepEqual(partitionAnalysisNodes(undefined), { high: [], low: [] })
  const custom = partitionAnalysisNodes(nodes, 0.9)
  assert.deepEqual(custom.high.map((node) => node.id), ["n1", "n5"])
  assert.deepEqual(custom.low.map((node) => node.id), ["n2", "n3", "n4"])
})
