import { expect, test } from "bun:test"

import type { ResourceToolExecutionContext, ResourceToolRegistration } from "../src/adapter/opencode.js"
import { createResourceActionRegistry, RESOURCE_ACTIONS } from "../src/exposure/action-registry.js"
import {
  createCodeResourceTools,
  createDirectResourceTool,
  prepareResourceCall,
  selectResourceExposureMode,
  readResourceExposureMode,
} from "../src/exposure/direct-tool.js"
import { COMMON_HELP_TOPICS } from "../src/exposure/help-topics.js"
import { createResourceToolRegistration } from "../src/index.js"

function fixture() {
  let domainCalls = 0
  const tools = createResourceToolRegistration({
    topology: { async get() { throw new Error("Unexpected Session inspection") } },
  }, {
    database() { throw new Error("Unexpected database access") },
    countTokens() { throw new Error("Unexpected tokenization") },
    semanticIDs: { generate() { throw new Error("Unexpected semantic ID generation") } },
    model: {
      modelID: "unused",
      embeddingFingerprint: "unused",
      dimensions: 256,
      tokens: [],
      encode() { throw new Error("Unexpected embedding") },
      effectiveVocabularyVector() { throw new Error("Unexpected vocabulary access") },
    },
    ranking: { rrfRankConstant: 60 },
  })
  const recorded: ResourceToolRegistration = Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, {
    ...tool,
    execute(args: Readonly<Record<string, unknown>>, context: ResourceToolExecutionContext) {
      domainCalls++
      return JSON.stringify({ name, args, sessionID: context.sessionID })
    },
  }]))
  return { registry: createResourceActionRegistry(recorded), domainCalls: () => domainCalls }
}

const context = { sessionID: "A" }

test("flat schema derives all scalar fields without requiring unrelated action fields", () => {
  const { registry } = fixture()
  const direct = createDirectResourceTool(registry)
  expect(Object.keys(direct.args).sort()).toEqual([
    "action", "child_id", "content", "diff", "file", "from_version", "id", "limit", "offset",
    "path", "query", "scope", "section", "to_version", "topic", "version",
  ])
  expect(Object.values(direct.args).every((field) => field.optional === true)).toBe(true)
  expect(direct.args["content"]).toEqual({ type: "string", optional: true })
})

test("help is generated from the registry without invoking any operation", async () => {
  const { registry, domainCalls } = fixture()
  const direct = createDirectResourceTool(registry)
  const help = await direct.execute({}, context)
  expect(help).toBe(await direct.execute({ action: "help" }, context))
  for (const name of RESOURCE_ACTIONS) {
    expect(help).toContain(name)
    const detail = await direct.execute({ action: "help", topic: name }, context)
    expect(detail).toContain(`ACTION: ${name}`)
    for (const key of Object.keys(registry[name].tool.args)) expect(detail).toContain(`${key}:`)
    expect(detail).toContain("RETURNS")
    for (const example of registry[name].examples) {
      expect(detail).toContain(JSON.stringify({ action: name, ...example }))
    }
    for (const topic of registry[name].relatedTopics) {
      expect(detail).toContain(JSON.stringify({ action: "help", topic }))
    }
  }
  expect(await direct.execute({ action: "help", topic: "help" }, context)).toContain("ACTION: help")
  for (const topic of COMMON_HELP_TOPICS) {
    expect(help).toContain(`${topic}:`)
    const detail = await direct.execute({ action: "help", topic }, context)
    expect(detail).toContain(`TOPIC: ${topic}`)
    expect(detail.length).toBeGreaterThan(100)
    expect(await direct.execute({ action: "help", topic: "help" }, context)).toContain(topic)
    expect(() => direct.execute({ action: "help", topic, id: "x" }, context)).toThrow("INVALID_ARGUMENT")
  }
  expect(() => direct.execute({ action: "help", topic: "unknown" }, context)).toThrow(COMMON_HELP_TOPICS.join(", "))
  expect(() => direct.execute({ action: "scope" }, context)).toThrow("INVALID_ARGUMENT")
  expect(domainCalls()).toBe(0)
})

test("Code Help uses the same registry and common concepts with method-specific examples and no I/O", async () => {
  const { registry, domainCalls } = fixture()
  const help = createCodeResourceTools(registry)["help"]!
  expect(help.strictArguments).toBe(true)
  expect(Object.keys(help.args)).toEqual(["topic"])
  const general = await help.execute({}, context)
  expect(general).toContain('resource.help({"topic":"get"})')
  expect(general).toContain("substitute IDs and versions")
  expect(general).toContain("host-advertised tool name with the same argument object (no action field)")
  expect(help.prepare!({})).toEqual({ kind: "result", text: general })
  for (const action of RESOURCE_ACTIONS) {
    const entry = registry[action]
    const detail = await help.execute({ topic: action }, context)
    expect(general).toContain(action)
    expect(detail).toContain(`ACTION: ${action}`)
    for (const key of Object.keys(entry.tool.args)) expect(detail).toContain(`${key}:`)
    expect(detail).toContain(entry.returns)
    for (const note of entry.notes) expect(detail).toContain(note)
    for (const example of entry.examples) expect(detail).toContain(`resource.${action}(${JSON.stringify(example)})`)
    for (const topic of entry.relatedTopics) expect(detail).toContain(`resource.help(${JSON.stringify({ topic })})`)
    expect(detail).not.toContain('"action":')
  }
  const topicList = await help.execute({ topic: "help" }, context)
  for (const topic of COMMON_HELP_TOPICS) {
    expect(general).toContain(`${topic}:`)
    expect(topicList).toContain(topic)
    const detail = await help.execute({ topic }, context)
    expect(detail).toContain(`TOPIC: ${topic}`)
    expect(detail).not.toContain('"action":')
    expect(help.prepare!({ topic })).toEqual({ kind: "result", text: detail })
  }
  expect(await help.execute({ topic: "scope" }, context)).toContain('resource.store({"scope":"child"')
  const json = await help.execute({ topic: "json_path" }, context)
  expect(json).toContain('resource.search({"id":')
  expect(json).toContain('resource.get({"id":')
  const errors = await help.execute({ topic: "errors" }, context)
  expect(errors).toContain("Direct Mode exposes one resource Tool")
  expect(errors).toContain("host may expose those methods directly when Code Mode is disabled")
  expect(errors).toContain("Host permissions and Resource authorization still apply")
  for (const args of [{ topic: "unknown" }, { topic: "constructor" }, { topic: "__proto__" }, { topic: null }, { topic: undefined }, { topic: 1 }, { action: "help" }, { topic: "scope", id: "x" }]) {
    expect(() => help.prepare!(args)).toThrow("See resource.help({})")
    expect(() => help.execute(args, context)).toThrow("See resource.help({})")
  }
  expect(() => help.execute({ topic: "unknown" }, context)).toThrow(COMMON_HELP_TOPICS.join(", "))
  expect(() => help.execute({}, { ...context, abort: AbortSignal.abort(new Error("cancelled")) })).toThrow("cancelled")
  expect(domainCalls()).toBe(0)
})

test("all eleven Direct and Code definitions dispatch equivalent arguments and results", async () => {
  const { registry, domainCalls } = fixture()
  const direct = createDirectResourceTool(registry)
  const code = createCodeResourceTools(registry)
  expect(Object.keys(code)).toEqual([...RESOURCE_ACTIONS, "help"])
  let examples = 0
  for (const action of RESOURCE_ACTIONS) {
    const entry = registry[action]
    expect(code[action]!.args).toBe(entry.tool.args)
    expect(code[action]!.description).toBe([entry.tool.description, ...(entry.rules ?? []).map((rule) => rule.description), ...(entry.catalogNotes ?? []), `Returns: ${entry.returns}`, `See resource.help with topic="${action}" for examples, or common topics: ${entry.relatedTopics.join(", ")}.`].join("\n"))
    expect(code[action]!.description).not.toContain("RELATED TOPICS")
    for (const note of entry.notes) expect(code[action]!.description).not.toContain(note)
    for (const example of entry.examples) {
      expect(await direct.execute({ action, ...example }, context)).toBe(await code[action]!.execute(example, context))
      expect(prepareResourceCall(registry, { action, ...example })).toEqual({ kind: "operation", action, args: example })
      examples++
    }
  }
  expect(examples).toBeGreaterThan(RESOURCE_ACTIONS.length)
  expect(domainCalls()).toBe(examples * 2)
})

test("invalid, extraneous and conditional arguments fail before any operation", () => {
  const { registry, domainCalls } = fixture()
  const direct = createDirectResourceTool(registry)
  const code = createCodeResourceTools(registry)
  const invalid = [
    { id: "x" }, { action: undefined }, { action: "nope" }, { action: "constructor" },
    { action: "help", topic: "nope" }, { action: "help", topic: "constructor" }, { action: "help", topic: "__proto__" }, { action: "help", id: "x" },
    { action: "help", topic: null }, { action: "help", topic: undefined },
    { action: "get" }, { action: "get", id: "x", section: 0, path: "." },
    { action: "get", id: "x", section: -1 }, { action: "get", id: "x", version: "1" },
    { action: "info", id: "x", extra: 1 }, { action: "info", id: "x", content: "unrelated" },
    { action: "info", id: "x", topic: "get" }, { action: "lines", id: "x", offset: 0 },
    { action: "slice", id: "x", offset: 0, limit: 0 }, { action: "slice", id: "x", offset: Infinity, limit: 1 },
    { action: "store", scope: "self" }, { action: "store", scope: "self", content: "", file: "x" },
    { action: "store", scope: "child", content: "x" }, { action: "store", scope: "child", child_id: " ", content: "x" },
    { action: "store", scope: "self", child_id: "C", content: "x" }, { action: "store", scope: "bad", content: "x" },
    { action: "store", scope: "self", file: " " }, { action: "apply", id: "x" },
    { action: "apply", id: "x", diff: "x", file: "x" }, { action: "query", query: "x" },
    { action: "query", id: "x", scope: "self", query: "x" },
    { action: "query", id: "x", child_id: "C", query: "x" },
    { action: "query", scope: "child", query: "x" }, { action: "query", id: " ", query: "x" },
    { action: "like", id: " ", offset: 0 }, { action: "diff", id: "x", from_version: 0, to_version: 1 },
    { action: "get", id: "x", path: ".[0]bad" },
    { action: "get", id: "x", path: ".[-1]" },
    { action: "apply", id: "x", diff: "not a patch" },
    { action: "store", scope: "self", content: "\ud800" },
    { action: "store", scope: "self", file: "bad\0name" },
    JSON.parse('{"action":"info","id":"x","__proto__":{}}'),
  ]
  for (const args of invalid) {
    expect(() => direct.execute(args, context)).toThrow("INVALID_ARGUMENT:")
    expect(() => direct.execute(args, context)).toThrow('"action":"help"')
  }
  expect(() => code["get"]!.execute({ id: "agent-resource:example-markdown-notes000", path: ".", section: 0 }, context)).toThrow("mutually exclusive")
  expect(() => code["info"]!.execute({ id: "x", extra: true }, context)).toThrow("Unknown or unrelated")
  expect(domainCalls()).toBe(0)
})

test("empty content and optional like offset stay valid; abort and mode checks are strict", async () => {
  const { registry, domainCalls } = fixture()
  const direct = createDirectResourceTool(registry)
  const code = createCodeResourceTools(registry)
  expect(await direct.execute({ action: "store", scope: "self", content: "" }, context)).toContain('"content":""')
  expect(await direct.execute({ action: "like", id: "agent-resource:example-markdown-notes000" }, context)).toContain('"name":"like"')
  const controller = new AbortController()
  controller.abort(new Error("cancelled"))
  const aborted = { ...context, abort: controller.signal }
  expect(() => direct.execute({ action: "get", id: "x" }, aborted)).toThrow("cancelled")
  expect(() => code["get"]!.execute({ id: "x" }, aborted)).toThrow("cancelled")
  expect(domainCalls()).toBe(2)
  for (const generation of ["v1", "v2"] as const) {
    expect(selectResourceExposureMode(generation, undefined)).toBe("direct")
    expect(selectResourceExposureMode(generation, false)).toBe("direct")
    for (const value of [null, "true", 0, {}]) expect(() => selectResourceExposureMode(generation, value)).toThrow("boolean")
  }
  expect(selectResourceExposureMode("v2", true)).toBe("code")
  expect(() => selectResourceExposureMode("v1", true)).toThrow("requires OpenCode V2")
})

test("standard host options select mode without an independent configuration", () => {
  expect(readResourceExposureMode("v1", {})).toBe("direct")
  expect(readResourceExposureMode("v2", { codemode: false })).toBe("direct")
  expect(readResourceExposureMode("v2", { codemode: true })).toBe("code")
  expect(() => readResourceExposureMode("v1", { codemode: true })).toThrow("requires OpenCode V2")
  expect(() => readResourceExposureMode("v2", null)).toThrow("object")
  expect(() => readResourceExposureMode("v2", { codemode: "false" })).toThrow("boolean")
})


test("all ID-bearing actions reject malformed and foreign identifiers before domain work", () => {
  const { registry, domainCalls } = fixture()
  const direct = createDirectResourceTool(registry)
  const code = createCodeResourceTools(registry)
  for (const action of RESOURCE_ACTIONS) {
    const example = registry[action].examples.find((args) => Object.hasOwn(args, "id"))
    if (example === undefined) continue
    for (const id of ["graph-node-python000", "houbridge:graph-node-python000",
      "agent-resource:", "agent-resource:/graph-node-python000", "agent-resource://graph-node-python000",
      "agent-resource:graph-node-python000#fragment", "agent-resource:graph-node-python000?q=x",
      "agent-resource:graph-node-python%30%30%30", "agent-resource:graph-node-python000 ",
      "AGENT-RESOURCE:graph-node-python000", "agent-resource:graph-node-python000\n"]) {
      const args = { ...example, id }
      expect(() => direct.execute({ action, ...args }, context)).toThrow("agent-resource:")
      expect(() => code[action]!.execute(args, context)).toThrow("agent-resource:")
    }
  }
  expect(domainCalls()).toBe(0)
})
