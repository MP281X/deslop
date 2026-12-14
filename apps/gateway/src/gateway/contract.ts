import {Schema} from 'effect'

import {McpSchema} from 'effect/ai'

export type ToolArguments = typeof ToolArguments.Type
export const ToolArguments = Schema.Record(Schema.String, Schema.Unknown)
export type ToolRequest = typeof ToolRequest.Type
export const ToolRequest = Schema.Union([
	// Answering these needs the servers' tools and pages first: initialize and server/discover advertise the resources capability only once a page is registered.
	Schema.Struct({method: Schema.Literals(['initialize', 'server/discover', 'tools/list', 'resources/read'])}),
	Schema.Struct({
		id: Schema.Union([Schema.String, Schema.Finite]),
		method: Schema.Literal('tools/call'),
		params: Schema.Struct({name: Schema.String})
	})
])

export type RemoteTool = typeof RemoteTool.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- an upstream tool, rewritten field by field before the gateway lists it again
export const RemoteTool = Schema.Struct({
	...McpSchema.Tool.fields,
	inputSchema: Schema.StructWithRest(
		Schema.Struct({
			properties: Schema.OptionFromOptionalKey(
				Schema.Record(Schema.String, Schema.Union([Schema.Record(Schema.String, Schema.Unknown), Schema.Boolean]))
			),
			required: McpSchema.optional(Schema.Array(Schema.String)),
			type: Schema.Literal('object')
		}),
		[Schema.Record(Schema.String, Schema.Unknown)]
	)
})

export type RemoteTools = typeof RemoteTools.Type
export const RemoteTools = Schema.Array(RemoteTool)
