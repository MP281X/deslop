import {Array, Option, Predicate, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {memberName, variableFromScope} from '#lib/ast.ts'
import {dataFirst, stable} from '#lib/call-shape.ts'
import {tagFirst} from '#lib/effect-modules.ts'
import {importedMember} from '#lib/imports.ts'
import {pipeline} from '#lib/pipeline.ts'
import type {Pipeline} from '#lib/pipeline.ts'

export function directArguments(callee: ESTree.Node, subjects: ESTree.Node[], args: ESTree.Node[]) {
	if (tagFirst(callee)) return [...args, ...subjects]
	return [...subjects, ...args]
}

export function typeArguments(context: Context, node: ESTree.CallExpression) {
	if (Predicate.isNullish(node.typeArguments)) return ''
	return context.sourceCode.getText(node.typeArguments)
}

export function argumentListText(context: Context, args: ESTree.Node[]) {
	return pipe(
		args,
		Array.map(arg => context.sourceCode.getText(arg)),
		Array.join(', ')
	)
}

export function schemaOperation(
	context: Context,
	node: ESTree.Node,
	names: readonly string[]
): node is ESTree.MemberExpression {
	return (
		node.type === 'MemberExpression' &&
		importedMember({context, importedName: 'Schema', node}) &&
		Option.exists(memberName(node), name => Array.contains(names, name))
	)
}

export function chain(context: Context, node: ESTree.Node): Option.Option<{steps: string[]; subject: ESTree.Node}> {
	if (node.type !== 'CallExpression' || !dataFirst(context, node)) {
		return Option.some({steps: [], subject: node})
	}
	const [subject, ...args] = node.arguments
	if (Predicate.isUndefined(subject) || !Array.every(args, arg => stable(context, arg))) return Option.none()
	return Option.map(chain(context, subject), inner => ({
		steps: [
			...inner.steps,
			Array.isArrayEmpty(args)
				? `${context.sourceCode.getText(node.callee)}${typeArguments(context, node)}`
				: `${context.sourceCode.getText(node.callee)}${typeArguments(context, node)}(${argumentListText(context, args)})`
		],
		subject: inner.subject
	}))
}

// Only a sole read in the first argument is forwarding; a closure that also uses its subject is real work.
function forwardedBody(context: Context, node: ESTree.Node) {
	if (node.type !== 'ArrowFunctionExpression' || node.async || node.params.length !== 1) return Option.none()
	const parameter = node.params[0]
	const body = node.body
	if (parameter?.type !== 'Identifier' || body.type !== 'CallExpression') {
		return Option.none()
	}
	const first = body.arguments[0]
	if (first?.type !== 'Identifier' || first.name !== parameter.name) return Option.none()
	return pipe(
		variableFromScope({name: parameter.name, scope: context.sourceCode.getScope(body)}),
		Option.filter(variable => Array.every(variable.references, reference => reference.identifier === first)),
		Option.map(() => body)
	)
}

export function forwarding(context: Context, node: ESTree.Node) {
	return Option.filter(forwardedBody(context, node), body => dataFirst(context, body))
}

export function plainForwarding(context: Context, node: ESTree.Node) {
	return Option.filter(forwardedBody(context, node), body => stable(context, body.callee, {allowPropertyReads: true}))
}

export function forwardCall(context: Context, call: ESTree.CallExpression, subject: string) {
	return `${context.sourceCode.getText(call.callee)}${typeArguments(context, call)}(${subject}, ${argumentListText(context, Array.drop(call.arguments, 1))})`
}

// Keep the spelling selected by the caller. Only the type checker knows whether a subject has a pipe method.
export function pipelineText(
	context: Context,
	piped: Pipeline,
	steps: ESTree.Node[],
	subject = context.sourceCode.getText(piped.subject)
) {
	if (Array.isArrayEmpty(steps)) return subject
	const args = argumentListText(context, steps)
	if (piped.method) return `(${subject}).pipe(${args})`
	return `${context.sourceCode.getText(piped.node.callee)}(${subject}, ${args})`
}

// A forwarding arrow whose whole body pipes its parameter onward.
export function forwardedPipeline(context: Context, node: ESTree.Node) {
	if (node.type !== 'ArrowFunctionExpression' || node.async || node.params.length !== 1) return Option.none()
	const parameter = node.params[0]
	if (parameter?.type !== 'Identifier') return Option.none()
	return pipe(
		pipeline(context, node.body),
		Option.filter(inner => inner.subject.type === 'Identifier' && inner.subject.name === parameter.name),
		Option.filter(inner =>
			Option.exists(
				variableFromScope({name: parameter.name, scope: context.sourceCode.getScope(node.body)}),
				variable => Array.every(variable.references, reference => reference.identifier === inner.subject)
			)
		)
	)
}

export function unparenthesized(node: ESTree.Node) {
	if (node.type === 'ParenthesizedExpression') return unparenthesized(node.expression)
	return node
}
