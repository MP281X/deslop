import {Array, Option} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'

import {variableOf} from '#lib/ast.ts'

export const noBarrelModule = defineRule({
	create: context => ({
		ExportAllDeclaration: node => {
			context.report({message: 'Import from the module that defines each name; never re-export a whole module.', node})
		},
		ExportNamedDeclaration: node => {
			if (node.source === null) {
				if (Array.contains(context.options, 'public-entry')) return
				for (const specifier of node.specifiers) {
					if (
						specifier.local.type === 'Identifier' &&
						Option.exists(variableOf(context, specifier.local), variable =>
							Array.some(variable.defs, definition => definition.type === 'ImportBinding')
						)
					) {
						context.report({
							message: 'Import this name from its defining module; remove the indirect export.',
							node: specifier
						})
					}
				}
				return
			}
			context.report({message: 'Import from the module that defines this name; never re-export it.', node})
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [{'sample.ts': 'export function remaining(limit: number, used: number) { return limit - used }'}]
			}
		},
		schema: [{enum: ['public-entry']}],
		type: 'problem'
	}
})
