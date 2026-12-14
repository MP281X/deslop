import {Array, Option, Predicate, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

function declaredNames(declaration: ESTree.ExportNamedDeclaration['declaration']) {
	if (Predicate.isNull(declaration)) return []
	if (declaration.type === 'VariableDeclaration') {
		return Array.flatMap(declaration.declarations, declarator => {
			if (declarator.id.type === 'Identifier') return [declarator.id.name]
			return []
		})
	}
	if (declaration.id?.type === 'Identifier') return [declaration.id.name]
	return []
}

function reportRestating(context: Context, node: ESTree.Node, names: readonly string[]) {
	const lowered = Array.map(names, String.toLowerCase)
	for (const comment of context.sourceCode.getCommentsBefore(node)) {
		if (
			Option.exists(
				pipe(
					String.match(comment.value, /^[\s*`'"]*(?<word>[\p{L}\p{N}_$]+)/u),
					Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['word'])),
					Option.map(String.toLowerCase)
				),
				word => Array.contains(lowered, word)
			)
		) {
			context.report({
				message:
					'Delete this comment or start it with the external constraint (why, not what); opening with the symbol name restates the code.',
				node: comment
			})
		}
	}
}

export const noRestatingComment = defineRule({
	create: context => ({
		ExportDefaultDeclaration: node => {
			if (
				(node.declaration.type === 'FunctionDeclaration' || node.declaration.type === 'ClassDeclaration') &&
				Predicate.isNotNull(node.declaration.id)
			) {
				reportRestating(context, node, [node.declaration.id.name])
			}
		},
		ExportNamedDeclaration: node =>
			reportRestating(context, node, [
				...declaredNames(node.declaration),
				...Array.map(node.specifiers, specifier => {
					if (specifier.exported.type === 'Literal') return specifier.exported.value
					return specifier.exported.name
				})
			])
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `// The provider counts its reserved slots against the same limit.
export function remaining(limit: number, used: number) { return limit - used }`
					}
				],
				rejected: [
					{
						'sample.ts': `// Remaining slots are what the provider has left.
export function remaining(limit: number, used: number) { return limit - used }`
					}
				]
			}
		},
		type: 'suggestion'
	}
})
