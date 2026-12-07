import type { Plugin } from "@opencode/plugin"
import type { CustomToolExposure } from "@t4lly/opencode-version-adapter"
import { z, type ZodType } from "zod"
import type { ResourceToolArgument, ResourceToolDefinition, ResourceToolExecutionContext, ResourceToolRegistration } from "./opencode.js"

function argumentSchema(argument: ResourceToolArgument): ZodType {
  let schema: ZodType
  switch (argument.type) {
    case "string": {
      let value = z.string()
      if (argument.minLength !== undefined) value = value.min(argument.minLength)
      if (argument.maxLength !== undefined) value = value.max(argument.maxLength)
      schema = value
      break
    }
    case "number": {
      let value = argument.integer === true ? z.number().int() : z.number()
      if (argument.minimum !== undefined) value = value.min(argument.minimum)
      if (argument.maximum !== undefined) value = value.max(argument.maximum)
      schema = value
      break
    }
    case "boolean": schema = z.boolean(); break
  }
  if (argument.description !== undefined) schema = schema.describe(argument.description)
  return argument.optional === true ? schema.optional() : schema
}

type Execute = (
  definition: ResourceToolDefinition,
  args: Readonly<Record<string, unknown>>,
  context: ResourceToolExecutionContext,
) => Promise<string>

/** Project-owned registration against the official V2 SDK, not OVA's Tool contract. */
export async function registerNativeV2Tools(
  context: Plugin.Context,
  tools: ResourceToolRegistration,
  exposure: CustomToolExposure | undefined,
  execute: Execute,
): Promise<() => Promise<void>> {
  if (typeof context.tool?.transform !== "function") {
    throw new Error("OpenCode v2 tool.transform is unavailable for Resource registration")
  }
  const namespace = exposure?.namespace
  const options = exposure === undefined ? {} : { options: {
    ...(namespace === undefined ? {} : { namespace: namespace.name }), codemode: exposure.codemode,
  } }
  const planned = Object.entries(tools).map(([name, definition]) => {
    const fields = Object.fromEntries(Object.entries(definition.args).map(([key, arg]) => [key, argumentSchema(arg)]))
    const input = definition.strictArguments === true ? z.strictObject(fields) : z.object(fields)
    return { name, definition, input }
  })
  // Keep the schema stable across host transform replays.
  const output = z.string()
  const handle = await context.tool.transform((editor) => {
    if (namespace !== undefined) {
      if (typeof editor.namespace !== "function") throw new Error("OpenCode v2 ToolEditor.namespace is unavailable")
      editor.namespace(namespace)
    }
    for (const { name, definition, input } of planned) {
      const common = { name, description: definition.description, input, ...options }
      if (exposure?.codemode === true) {
        editor.add({
          ...common, output,
          async execute(args, ctx) {
            const text = await execute(definition, definition.strictArguments === true ? input.parse(args) : args, {
              sessionID: ctx.sessionID, messageID: ctx.messageID, agent: ctx.agent,
              ...(ctx.signal === undefined ? {} : { abort: ctx.signal }),
            })
            return { output: text, content: text }
          },
        })
      } else {
        // Preserve the existing content-only Direct Mode contract and V2 legacy
        // registrations, including older hosts without native output schemas.
        editor.add({
          ...common,
          async execute(args, ctx) {
            const text = await execute(definition, definition.strictArguments === true ? input.parse(args) : args, {
              sessionID: ctx.sessionID, messageID: ctx.messageID, agent: ctx.agent,
              ...(ctx.signal === undefined ? {} : { abort: ctx.signal }),
            })
            return { content: text }
          },
        })
      }
    }
  })
  if (handle === undefined || typeof handle.dispose !== "function") {
    throw new Error("OpenCode v2 Tool transform did not return a disposable registration")
  }
  return async () => { await handle.dispose() }
}
