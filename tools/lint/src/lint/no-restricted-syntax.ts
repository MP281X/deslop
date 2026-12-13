import {Array, Record, Schema, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

// ESLint's no-restricted-syntax, which oxlint lacks: each option reports the nodes its selector matches with its message.
export const noRestrictedSyntax = defineRule({
	// Restrictions that share a selector each report, rather than the last one replacing the others.
	create: context =>
		pipe(
			// oxlint-disable-next-line effecttsgo/schema-sync -- Oxlint validates options against meta.schema before create runs and requires the visitor map synchronously.
			Schema.decodeUnknownSync(Schema.Array(Schema.Struct({message: Schema.String, selector: Schema.String})))(
				context.options
			),
			Array.groupBy(restriction => restriction.selector),
			Record.map(
				restrictions => (node: ESTree.Node) =>
					Array.forEach(restrictions, restriction => context.report({message: restriction.message, node}))
			)
		),
	meta: {
		docs: {
			examples: {
				accepted: [{'sample.ts': 'export const count = 1'}],
				// The preset's own options: a let binding is one of its restrictions.
				rejected: [{'sample.ts': 'let total = 1\nexport const count = total'}]
			}
		},
		schema: {
			items: {
				additionalProperties: false,
				properties: {message: {type: 'string'}, selector: {type: 'string'}},
				required: ['message', 'selector'],
				type: 'object'
			},
			type: 'array'
		},
		type: 'suggestion'
	}
})
