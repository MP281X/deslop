import {Record, Schema} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {ESTree} from 'vite-plus/lint/plugins'

// ESLint's no-restricted-syntax, which oxlint lacks: each option reports the nodes its selector matches with its message.
export const noRestrictedSyntax = defineRule({
	create: context =>
		Record.fromIterableWith(
			Schema.decodeUnknownSync(Schema.Array(Schema.Struct({message: Schema.String, selector: Schema.String})))(
				context.options
			),
			restriction => [restriction.selector, (node: ESTree.Node) => context.report({message: restriction.message, node})]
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
