import {Array, Option, Predicate, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {memberName, variableFromScope} from '#lib/ast.ts'
import {dataFirst, reportable, stable} from '#lib/call-shape.ts'
import {tagFirst} from '#lib/effect-modules.ts'
import {importedMember} from '#lib/imports.ts'
import {pipeline} from '#lib/pipeline.ts'
import {pipeableSubject, receiverText} from '#lint/pipe-form.ts'

export function directArguments(callee: ESTree.Node, subjects: ESTree.Node[], args: ESTree.Node[]) {
	if (tagFirst(callee)) return [...args, ...subjects]
	return [...subjects, ...args]
}

export function text(context: Context, node: ESTree.Node) {
	return context.sourceCode.getText(node)
}

export function typeArguments(context: Context, node: ESTree.CallExpression) {
	if (Predicate.isNullish(node.typeArguments)) return ''
	return text(context, node.typeArguments)
}

export function argumentListText(context: Context, args: ESTree.Node[]) {
	return pipe(
		args,
		Array.map(arg => text(context, arg)),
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

export function chain(
	context: Context,
	node: ESTree.Node
): Option.Option<{first: ESTree.Node; steps: string[]; subject: ESTree.Node}> {
	if (node.type !== 'CallExpression' || !dataFirst(context, node)) {
		return Option.some({first: node, steps: [], subject: node})
	}
	const [subject, ...args] = node.arguments
	if (subject === undefined || !Array.every(args, arg => stable(context, arg))) return Option.none()
	return Option.map(chain(context, subject), inner => ({
		first: Array.isArrayEmpty(inner.steps) ? node : inner.first,
		steps: [
			...inner.steps,
			Array.isArrayEmpty(args)
				? `${text(context, node.callee)}${typeArguments(context, node)}`
				: `${text(context, node.callee)}${typeArguments(context, node)}(${argumentListText(context, args)})`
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
	return Option.filter(forwardedBody(context, node), body => reportable(context, body.callee))
}

export function forwardCall(context: Context, call: ESTree.CallExpression, subject: string) {
	return `${text(context, call.callee)}${typeArguments(context, call)}(${subject}, ${argumentListText(context, Array.drop(call.arguments, 1))})`
}

// An Effect, Stream, Layer, Schedule or Sink subject pipes through its method, plain data through pipe.
export type Subject = {plain: string; receiver: string}

export function subjectOf(context: Context, node: ESTree.Node) {
	return {plain: text(context, node), receiver: receiverText(context, node)}
}

function methodPipeline(context: Context, steps: ESTree.Node[]) {
	return Option.exists(Array.head(steps), first =>
		pipeableSubject(
			context,
			Option.getOrElse(forwardedBody(context, first), () => first)
		)
	)
}

export function pipelineText(context: Context, subject: Subject, steps: ESTree.Node[], texts: string[]) {
	if (Array.isArrayEmpty(texts)) return subject.plain
	if (methodPipeline(context, steps)) return `${subject.receiver}.pipe(${Array.join(texts, ', ')})`
	return `pipe(${subject.plain}, ${Array.join(texts, ', ')})`
}

export function stepsText(context: Context, steps: ESTree.Node[]) {
	return Array.map(steps, step => text(context, step))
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
