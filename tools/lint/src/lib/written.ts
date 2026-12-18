import {Array, Option, Predicate, pipe} from 'effect'

import type {ESTree} from 'vite-plus/lint/plugins'

// The text a template writes, each hole standing in as `hole`.
export function templateText(node: ESTree.TemplateLiteral, hole: string) {
	return pipe(
		node.quasis,
		Array.map(quasi => quasi.value.cooked ?? quasi.value.raw),
		Array.join(hole)
	)
}

// The words a string literal or a template writes, a template's holes as `·`; none for anything else.
export function writtenText(node: ESTree.Node) {
	if (node.type === 'Literal') return Predicate.isString(node.value) ? Option.some(node.value) : Option.none<string>()
	return node.type === 'TemplateLiteral' ? Option.some(templateText(node, '·')) : Option.none<string>()
}
