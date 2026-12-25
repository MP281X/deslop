import {Array, Chunk, Option, Predicate, Struct, pipe} from 'effect'

import {parse} from 'parse5'
import type {DefaultTreeAdapterTypes} from 'parse5'

export type Node = DefaultTreeAdapterTypes.Node
export type Element = DefaultTreeAdapterTypes.Element

export function childrenOf(node: Node) {
	return Predicate.hasProperty(node, 'childNodes') ? node.childNodes : []
}

export function isElement(node: Node): node is Element {
	return Predicate.hasProperty(node, 'tagName')
}

export function isText(node: Node): node is DefaultTreeAdapterTypes.TextNode {
	return Predicate.hasProperty(node, 'value')
}

// Reading a page nested much deeper would exhaust the call stack, so it reads as empty.
export function parsePage(html: string) {
	const document = parse(html)
	return pipe(
		Array.unfold(childrenOf(document), level =>
			Array.isArrayNonEmpty(level) ? Option.some([level, Array.flatMap(level, childrenOf)]) : Option.none()
		),
		levels => (levels.length > 1024 ? parse('') : document)
	)
}

export function ancestors(element: Element) {
	return Array.unfold(element, child =>
		pipe(
			Option.fromNullishOr(child.parentNode),
			Option.filter(isElement),
			Option.map(parent => [parent, parent])
		)
	)
}

// What a node holds, in the page's order. A page can nest deeper than the call stack, so it never recurses.
function within(root: Node) {
	return Array.unfold(Chunk.fromIterable(childrenOf(root)), waiting =>
		Option.map(Chunk.head(waiting), node => [
			node,
			Chunk.appendAll(Chunk.fromIterable(childrenOf(node)), Chunk.drop(waiting, 1))
		])
	)
}

export function elements(root: Node, tag = /^/u) {
	return pipe(
		within(root),
		Array.filter(isElement),
		Array.filter(element => tag.test(element.tagName))
	)
}

export function textOf(node: Node) {
	return pipe(within(node), Array.filter(isText), Array.map(Struct.get('value')), Array.join(''))
}

export function attribute(element: Element, name: string) {
	return pipe(
		element.attrs,
		Array.findFirst(attr => attr.name === name),
		Option.map(Struct.get('value'))
	)
}
