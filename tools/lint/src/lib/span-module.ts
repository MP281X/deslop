import {Array, Function, Option, String, pipe} from 'effect'

import type {Context, ESTree, Reference} from 'vite-plus/lint/plugins'

import {readsOf} from '#lib/ast.ts'

// A feature's named files and the source root take their module name from the folder that holds them.
const LAYOUT_NAMES = [
	'app',
	'contract',
	'contracts',
	'handlers',
	'index',
	'iphone',
	'main',
	'migrations',
	'reads',
	'screen',
	'server',
	'shared',
	'src',
	'web'
]

// The span module for an exported function: its file's name, or its folder's for a layout file, in PascalCase.
export function moduleName(filename: string) {
	return pipe(
		filename,
		String.replaceAll('\\', '/'),
		String.split('/'),
		Array.map(segment => String.replace(segment, /\..*$/u, '')),
		Array.findLast(segment => String.isNonEmpty(segment) && !Array.contains(LAYOUT_NAMES, segment)),
		Option.getOrElse(Function.constant('Module')),
		String.split(/[-_]/u),
		Array.map(String.capitalize),
		Array.join('')
	)
}

export function effectModule(context: Context, callee: ESTree.Node): string {
	if (callee.type === 'CallExpression') return effectModule(context, callee.callee)
	if (callee.type === 'MemberExpression') return context.sourceCode.getText(callee.object)
	return 'Effect'
}

// Effect.fnUntraced takes only a generator body.
export function generatorBody(node: ESTree.Expression) {
	return (
		node.type === 'CallExpression' &&
		Option.exists(Array.head(node.arguments), argument => argument.type === 'FunctionExpression' && argument.generator)
	)
}

// Whether a read of the declared name sits where `accepts` allows its identifier.
export function readWhere(input: {
	accepts: (identifier: Reference['identifier']) => boolean
	context: Context
	node: ESTree.VariableDeclarator
}) {
	if (input.node.id.type !== 'Identifier') return false
	return Option.exists(readsOf({context: input.context, name: input.node.id.name, node: input.node}), reads =>
		Array.some(reads, reference => input.accepts(reference.identifier))
	)
}

export function exportedBinding(context: Context, node: ESTree.VariableDeclarator) {
	if (node.parent.type === 'VariableDeclaration' && node.parent.parent.type === 'ExportNamedDeclaration') {
		return node.id.type === 'Identifier'
	}
	return readWhere({
		accepts: identifier =>
			identifier.parent.type === 'ExportSpecifier' || identifier.parent.type === 'ExportDefaultDeclaration',
		context,
		node
	})
}
