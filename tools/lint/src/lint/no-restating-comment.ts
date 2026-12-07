import {Array, Option, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

function declaredNames(declaration: ESTree.ExportNamedDeclaration['declaration']) {
	if (declaration === null) return []
	if (declaration.type === 'VariableDeclaration') {
		return Array.flatMap(declaration.declarations, declarator => {
			if (declarator.id.type === 'Identifier') return [declarator.id.name]
			return []
		})
	}
	if (declaration.id?.type === 'Identifier') return [declaration.id.name]
	return []
}

function exportedNames(node: ESTree.ExportNamedDeclaration) {
	return [
		...declaredNames(node.declaration),
		...Array.map(node.specifiers, specifier => {
			if (specifier.exported.type === 'Literal') return specifier.exported.value
			return specifier.exported.name
		})
	]
}

function reportRestating(context: Context, node: ESTree.Node, names: readonly string[]) {
	const lowered = Array.map(names, String.toLowerCase)
	for (const comment of context.sourceCode.getCommentsBefore(node)) {
		const opening = pipe(
			String.match(comment.value, /^[\s*`'"]*(?<word>[\p{L}\p{N}_$]+)/u),
			Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['word'])),
			Option.map(String.toLowerCase)
		)
		if (Option.exists(opening, word => Array.contains(lowered, word))) {
			context.report({
				message:
					'Open this comment with the outside reason the code cannot show; a comment that opens with the name it documents restates the code.',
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
				node.declaration.id !== null
			) {
				reportRestating(context, node, [node.declaration.id.name])
			}
		},
		ExportNamedDeclaration: node => reportRestating(context, node, exportedNames(node))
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
