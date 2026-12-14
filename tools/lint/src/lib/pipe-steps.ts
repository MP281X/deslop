import {Number, Array, Function, Option, Predicate, pipe} from 'effect'

import type {Context, ESTree, Fixer} from 'vite-plus/lint/plugins'

import {variableFromScope} from '#lib/ast.ts'
import {inertCallee, stable} from '#lib/call-shape.ts'
import {
	argumentListText,
	directArguments,
	forwardCall,
	forwardedPipeline,
	forwarding,
	pipelineText,
	plainForwarding,
	schemaOperation,
	typeArguments
} from '#lib/call-text.ts'
import {dual, tagFirst} from '#lib/effect-modules.ts'
import {isImportBinding} from '#lib/imports.ts'
import {enclosingPipeline, pipeline, removeSpecifier} from '#lib/pipeline.ts'
import type {Pipeline} from '#lib/pipeline.ts'

function normalizeBoundary(context: Context, piped: Pipeline) {
	const boundary = Option.getOrUndefined(
		Array.findFirst(piped.steps, (step, index) => Option.map(forwardedPipeline(context, step), body => ({body, index})))
	)
	if (Predicate.isUndefined(boundary)) return false
	const before = Array.take(piped.steps, boundary.index)
	const inner = boundary.body.steps
	const after = Array.drop(piped.steps, Number.increment(boundary.index))
	if (!Array.every(after, argument => stable(context, argument, {allowPropertyReads: true}))) return false
	context.report({
		fix: fixer => {
			if (!Array.every(after, argument => stable(context, argument))) return []
			const steps = [...before, ...inner, ...after]
			if (Array.every(inner, argument => stable(context, argument))) {
				return fixer.replaceText(piped.node, pipelineText(context, piped, steps))
			}
			const head = pipelineText(context, piped, before)
			const rest = [...inner, ...after]
			return fixer.replaceText(piped.node, pipelineText(context, boundary.body, rest, head))
		},
		message: 'Keep pipeline steps as operations, not an arrow that applies another pipeline.',
		node: piped.node
	})
	return true
}

function isPipeCall(context: Context, node: ESTree.Node) {
	return Option.isSome(pipeline(context, node))
}

// The compiler owns consecutive pipes. Flattening can evaluate a later argument before the first pipe runs.
function chained(context: Context, piped: Pipeline) {
	return (
		isPipeCall(context, piped.subject) ||
		Option.exists(enclosingPipeline(context, piped.node), outer => outer.subject === piped.node)
	)
}

function singleStepReplacement(context: Context, piped: Pipeline) {
	const subject = piped.subject
	const step = piped.steps[0]
	if (piped.steps.length !== 1 || Predicate.isUndefined(step) || chained(context, piped)) {
		return Option.none<string>()
	}
	const plain = plainForwarding(context, step)
	if (Option.isSome(plain)) {
		return pipe(
			plain,
			Option.filter(call => !isPipeCall(context, call) && inertCallee(context, call.callee)),
			Option.map(call => forwardCall(context, call, context.sourceCode.getText(subject)))
		)
	}
	if (step.type === 'ArrowFunctionExpression') return Option.none<string>()
	if (step.type === 'CallExpression') {
		if (schemaOperation(context, step.callee, ['check', 'annotate'])) {
			return Option.some(
				`(${context.sourceCode.getText(subject)}).${context.sourceCode.getText(step.callee.property)}(${argumentListText(context, step.arguments)})`
			)
		}
		if (
			Option.isNone(dual(context, step.callee)) ||
			Array.some(step.arguments, arg => arg.type === 'SpreadElement') ||
			(tagFirst(step.callee) &&
				!stable(context, subject) &&
				!Array.every(step.arguments, argument => stable(context, argument)))
		) {
			return Option.none<string>()
		}
		return Option.some(
			`${context.sourceCode.getText(step.callee)}${typeArguments(context, step)}(${argumentListText(context, directArguments(step.callee, [subject], step.arguments))})`
		)
	}
	if (!inertCallee(context, step)) return Option.none<string>()
	return Option.some(`${context.sourceCode.getText(step)}(${context.sourceCode.getText(subject)})`)
}

function singleStepFixes(context: Context, piped: Pipeline, fixer: Fixer) {
	const node = piped.node
	return Option.match(singleStepReplacement(context, piped), {
		onNone: () => [],
		onSome: replacement => {
			if (piped.method) return [fixer.replaceText(node, replacement)]
			return Option.match(
				variableFromScope({name: context.sourceCode.getText(node.callee), scope: context.sourceCode.getScope(node)}),
				{
					onNone: () => [],
					onSome: variable => {
						const plans = Array.getSomes(
							Array.map(variable.references, reference => {
								if (
									reference.identifier.parent.type !== 'CallExpression' ||
									reference.identifier.parent.callee !== reference.identifier
								) {
									return Option.none()
								}
								const call = reference.identifier.parent
								return pipe(
									pipeline(context, call),
									Option.flatMap(applied => singleStepReplacement(context, applied)),
									Option.map(value => ({node: call, value}))
								)
							})
						)
						// Only remove the binding when all its reads disappear atomically; nested rewrites must settle first.
						if (
							plans.length !== variable.references.length ||
							Array.some(plans, plan =>
								Array.some(
									plans,
									other =>
										other.node !== plan.node &&
										other.node.range[0] >= plan.node.range[0] &&
										other.node.range[1] <= plan.node.range[1]
								)
							)
						) {
							return [fixer.replaceText(node, replacement)]
						}
						if (plans[0]?.node !== node) return []
						const specifier = variable.defs[0]?.node
						if (specifier?.type !== 'ImportSpecifier') return []
						return [
							...Array.map(plans, plan => fixer.replaceText(plan.node, plan.value)),
							removeSpecifier({context, fixer, specifier}),
							// A later rewrite may introduce a new pipe call. Reserve the rest of the file until the import is rechecked.
							fixer.insertTextAfter(context.sourceCode.ast, '')
						]
					}
				}
			)
		}
	})
}

function effectModuleStep(context: Context, step: ESTree.Node) {
	const callee = step.type === 'CallExpression' ? step.callee : step
	return (
		callee.type === 'MemberExpression' &&
		callee.object.type === 'Identifier' &&
		isImportBinding({context, node: callee.object, source: /^effect(?:\/|$)/u})
	)
}

function normalizeSingleStep(context: Context, piped: Pipeline) {
	const step = piped.steps[0]
	// Another library's pipe method, such as a Node stream's, takes no Effect step.
	if (piped.steps.length !== 1 || Predicate.isUndefined(step) || (piped.method && !effectModuleStep(context, step))) {
		return
	}
	const unfixed = Option.isSome(singleStepReplacement(context, piped))
		? ''
		: ' A direct call reads the step before its subject and calls it on its object; check neither changes the result.'
	if (Option.isSome(plainForwarding(context, step))) {
		context.report({
			fix: fixer => singleStepFixes(context, piped, fixer),
			message: `Call the operation directly instead of forwarding a pipeline subject.${unfixed}`,
			node: piped.node
		})
		return
	}
	// A real closure has no equivalent plain call; never manufacture an immediately-applied arrow.
	if (step.type === 'ArrowFunctionExpression') return
	if (
		step.type === 'CallExpression' &&
		!Option.isSome(dual(context, step.callee)) &&
		!schemaOperation(context, step.callee, ['check', 'annotate'])
	) {
		return
	}
	context.report({
		fix: fixer => singleStepFixes(context, piped, fixer),
		message: `One step is a plain call; reserve pipe for two or more steps.${unfixed}`,
		node: piped.node
	})
}

export function normalizePipe(context: Context, node: ESTree.CallExpression) {
	const piped = Option.getOrUndefined(pipeline(context, node))
	if (Predicate.isUndefined(piped) || chained(context, piped) || normalizeBoundary(context, piped)) return
	const steps = piped.steps
	if (steps.length === 1) {
		normalizeSingleStep(context, piped)
		return
	}
	const forwarded = Array.map(steps, step => plainForwarding(context, step))
	if (Array.some(forwarded, Option.isSome)) {
		context.report({
			fix: fixer => {
				if (
					!Array.every(
						forwarded,
						call => !Option.exists(call, operation => Option.isNone(dual(context, operation.callee)))
					)
				) {
					return []
				}
				if (
					Array.every(forwarded, call =>
						Option.match(call, {
							onNone: Function.constTrue,
							onSome: operation =>
								pipe(
									operation.arguments,
									Array.drop(1),
									Array.every(arg => stable(context, arg))
								)
						})
					)
				) {
					return Array.flatMap(steps, (step, index) =>
						Option.toArray(
							Option.map(forwarded[index] ?? Option.none(), call =>
								fixer.replaceText(
									step,
									`${context.sourceCode.getText(call.callee)}${typeArguments(context, call)}(${argumentListText(context, Array.drop(call.arguments, 1))})`
								)
							)
						)
					)
				}
				// A direct call may produce plain data. Only a standalone pipe can safely resume on that result.
				if (piped.method) return []
				if (!Array.every(steps, step => Option.isSome(forwarding(context, step)) || stable(context, step))) return []
				const direct = Array.reduce(
					steps,
					{steps: Array.empty<ESTree.Node>(), subject: context.sourceCode.getText(piped.subject)},
					(current, step) =>
						Option.match(forwarding(context, step), {
							// oxlint-disable-next-line @deslop/lint/no-accumulating-copy -- Each forwarded call flushes the pending argument list of this single pipe expression.
							onNone: () => ({...current, steps: [...current.steps, step]}),
							onSome: call => {
								const applied = forwardCall(context, call, pipelineText(context, piped, current.steps, current.subject))
								return {steps: [], subject: applied}
							}
						})
				)
				return fixer.replaceText(node, pipelineText(context, piped, direct.steps, direct.subject))
			},
			message: 'Use the curried operation as a pipeline step, not a forwarding arrow.',
			node
		})
	}
}
