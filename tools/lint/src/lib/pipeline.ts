import {Number, Array, Option, Struct, pipe} from 'effect'

import type {Context, ESTree, Fixer} from 'vite-plus/lint/plugins'

import {memberName} from '#lib/ast.ts'
import {isImportBinding} from '#lib/imports.ts'

export type Pipeline = {
	method: boolean
	node: ESTree.CallExpression
	steps: ESTree.Expression[]
	subject: ESTree.Expression
}

// Removes one named import, with its comma, or the whole declaration when it imports nothing else.
export function removeSpecifier(input: {context: Context; fixer: Fixer; specifier: ESTree.ImportSpecifier}) {
	if (input.specifier.parent.type === 'ImportDeclaration' && input.specifier.parent.specifiers.length === 1) {
		return input.fixer.remove(input.specifier.parent)
	}
	const before = input.context.sourceCode.getTokenBefore(input.specifier)
	if (before?.value === ',') return input.fixer.removeRange([before.range[0], input.specifier.range[1]])
	const after = input.context.sourceCode.getTokenAfter(input.specifier)
	return input.fixer.removeRange([input.specifier.range[0], after?.range[1] ?? input.specifier.range[1]])
}

// A pipeline: Effect's `pipe(subject, ...steps)`, or the method `subject.pipe(...steps)`.
export function pipeline(context: Context, node: ESTree.Node): Option.Option<Pipeline> {
	if (node.type !== 'CallExpression' || node.optional) return Option.none()
	const args = Array.filter(
		node.arguments,
		(argument): argument is ESTree.Expression => argument.type !== 'SpreadElement'
	)
	if (args.length !== node.arguments.length) return Option.none()
	if (
		node.callee.type === 'Identifier' &&
		isImportBinding({context, importedName: 'pipe', node: node.callee, source: 'effect'})
	) {
		return Option.map(Array.head(args), subject => ({method: false, node, steps: Array.drop(args, 1), subject}))
	}
	if (
		node.callee.type === 'MemberExpression' &&
		!node.callee.computed &&
		!node.callee.optional &&
		node.callee.object.type !== 'Super' &&
		Option.contains(memberName(node.callee), 'pipe')
	) {
		return Option.some({method: true, node, steps: args, subject: node.callee.object})
	}
	return Option.none()
}

// The pipeline that applies `node` as a step, never as its subject.
export function pipelineOf(context: Context, node: ESTree.Node) {
	return Option.filter(pipeline(context, node.parent ?? node), piped => Array.contains(piped.steps, node))
}

// The pipeline `node` takes part in, as its subject or one of its steps.
export function enclosingPipeline(context: Context, node: ESTree.Node) {
	return pipe(
		[node.parent, node.parent?.parent],
		Array.flatMap(candidate =>
			pipe(
				Option.fromNullishOr(candidate),
				Option.flatMap(parent => pipeline(context, parent)),
				Option.toArray
			)
		),
		Array.findFirst(piped => piped.subject === node || Array.contains(piped.steps, node))
	)
}

// The steps a pipeline applies after `node`, its subject or one of its steps.
export function laterSteps(context: Context, node: ESTree.Node) {
	return pipe(
		enclosingPipeline(context, node),
		Option.map(piped =>
			pipe(
				piped.steps,
				Array.findFirstIndex(step => step === node),
				Option.match({onNone: () => piped.steps, onSome: index => Array.drop(piped.steps, Number.increment(index))})
			)
		),
		Option.getOrElse(() => Array.empty<ESTree.Expression>())
	)
}

// One Effect function in a composition, named by its module and function; `call` holds the arguments a rewrite carries over, data included, when one call holds them all.
function effectStep(
	context: Context,
	callee: ESTree.Node,
	step: {call: Option.Option<ESTree.CallExpression>; node: ESTree.Node; operands: ESTree.Node[]}
) {
	if (
		callee.type !== 'MemberExpression' ||
		callee.object.type !== 'Identifier' ||
		!isImportBinding({context, node: callee.object, source: 'effect'})
	) {
		return Option.none()
	}
	const module = callee.object.name
	return Option.map(memberName(callee), name => ({...step, module, name}))
}

// A pipe step: `Module.name` or `Module.name(...operands)`.
function pipeStep(context: Context, node: ESTree.Node) {
	if (node.type === 'CallExpression') {
		return effectStep(context, node.callee, {call: Option.some(node), node, operands: node.arguments})
	}
	return effectStep(context, node, {call: Option.none(), node, operands: []})
}

// A function applied to its data: data-first `Module.name(data, ...operands)` or data-last `Module.name(...operands)(data)`.
function appliedStep(context: Context, node: ESTree.Node) {
	if (node.type !== 'CallExpression') return Option.none()
	const subject = Array.head(node.arguments)
	if (node.callee.type === 'CallExpression') {
		if (node.arguments.length !== 1) return Option.none()
		return Option.all({
			data: subject,
			step: effectStep(context, node.callee.callee, {
				call: Option.none(),
				node: node.callee,
				operands: node.callee.arguments
			})
		})
	}
	return Option.all({
		data: subject,
		step: effectStep(context, node.callee, {call: Option.some(node), node, operands: Array.drop(node.arguments, 1)})
	})
}

// Two Effect functions applied one after the other: nested as `Outer(Inner(data))`, or adjacent pipe steps; `start` and `end` span both.
export function composedSteps(context: Context, node: ESTree.CallExpression) {
	if (
		node.callee.type === 'Identifier' &&
		isImportBinding({context, importedName: 'pipe', node: node.callee, source: 'effect'})
	) {
		const steps = Array.map(node.arguments, (argument, index) => {
			if (index === 0) return Option.map(appliedStep(context, argument), Struct.get('step'))
			return pipeStep(context, argument)
		})
		return pipe(
			steps,
			Array.zip(Array.drop(steps, 1)),
			Array.map(pair =>
				Option.map(Option.all({inner: pair[0], outer: pair[1]}), adjacent => ({
					...adjacent,
					end: adjacent.outer.node.range[1],
					nested: false,
					report: adjacent.outer.node,
					start: adjacent.inner.node.range[0]
				}))
			),
			Array.getSomes
		)
	}
	return pipe(
		appliedStep(context, node),
		Option.flatMap(outer =>
			Option.map(appliedStep(context, outer.data), inner => ({
				end: node.range[1],
				inner: inner.step,
				nested: true,
				outer: outer.step,
				report: node,
				start: node.range[0]
			}))
		),
		Option.toArray
	)
}

// The source text of a call's arguments, for a rewrite that keeps them.
export function argumentsText(context: Context, node: ESTree.CallExpression) {
	return pipe(
		node.arguments,
		Array.map(argument => context.sourceCode.getText(argument)),
		Array.join(', ')
	)
}
