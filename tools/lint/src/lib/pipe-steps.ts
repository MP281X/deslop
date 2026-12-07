import {Array, Function, Option, pipe} from 'effect'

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
	stepsText,
	subjectOf,
	typeArguments
} from '#lib/call-text.ts'
import {dual, tagFirst} from '#lib/effect-modules.ts'
import {enclosingPipeline, pipeline, removeSpecifier} from '#lib/pipeline.ts'
import type {Pipeline} from '#lib/pipeline.ts'
import {effectModuleStep} from '#lint/pipe-form.ts'

function normalizeBoundary(context: Context, piped: Pipeline) {
	const boundary = Option.getOrUndefined(
		Array.findFirst(piped.steps, (step, index) => Option.map(forwardedPipeline(context, step), body => ({body, index})))
	)
	if (boundary === undefined) return false
	const before = Array.take(piped.steps, boundary.index)
	const inner = boundary.body.steps
	const after = Array.drop(piped.steps, boundary.index + 1)
	if (!Array.every(after, argument => stable(context, argument, {allowPropertyReads: true}))) return false
	context.report({
		fix: fixer => {
			if (!Array.every(after, argument => stable(context, argument))) return []
			const subject = subjectOf(context, piped.subject)
			const steps = [...before, ...inner, ...after]
			if (Array.every(inner, argument => stable(context, argument))) {
				return fixer.replaceText(piped.node, pipelineText(context, subject, steps, stepsText(context, steps)))
			}
			const head = pipelineText(context, subject, before, stepsText(context, before))
			const rest = [...inner, ...after]
			return fixer.replaceText(
				piped.node,
				pipelineText(context, {plain: head, receiver: `(${head})`}, rest, stepsText(context, rest))
			)
		},
		message: 'Keep pipeline steps as operations, not an arrow that applies another pipeline.',
		node: piped.node
	})
	return true
}

function isPipeCall(context: Context, node: ESTree.Node) {
	return Option.isSome(pipeline(context, node))
}

function singleStepReplacement(context: Context, piped: Pipeline) {
	const subject = piped.subject
	const step = piped.steps[0]
	if (piped.steps.length !== 1 || step === undefined || isPipeCall(context, subject)) {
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
							removeSpecifier({context, fixer, specifier})
						]
					}
				}
			)
		}
	})
}

function normalizeSingleStep(context: Context, piped: Pipeline) {
	const step = piped.steps[0]
	// Another library's pipe method, such as a Node stream's, takes no Effect step; pipe-form reports it.
	if (piped.steps.length !== 1 || step === undefined || (piped.method && !effectModuleStep(context, step))) return
	// A pipeline that is another's subject merges into it, so its one step joins the others.
	if (Option.exists(enclosingPipeline(context, piped.node), outer => outer.subject === piped.node)) return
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
	if (piped === undefined || normalizeBoundary(context, piped)) return
	const inner = Option.getOrUndefined(pipeline(context, piped.subject))
	if (inner !== undefined) {
		const steps = piped.steps
		// Flattening otherwise evaluates a step's arguments before the inner pipe has run.
		if (!Array.every(steps, step => stable(context, step, {allowPropertyReads: true}))) return
		context.report({
			fix: fixer => {
				if (!Array.every(steps, step => stable(context, step))) return []
				const merged = [...inner.steps, ...steps]
				return fixer.replaceText(
					node,
					pipelineText(context, subjectOf(context, inner.subject), merged, stepsText(context, merged))
				)
			},
			message: 'Keep consecutive steps in one pipeline.',
			node
		})
		return
	}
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
				const safe = Array.every(forwarded, call =>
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
				if (safe) {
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
				// Restore direct calls at unstable steps. Earlier closures remain ordinary pipeline steps, never applied arrows.
				if (!Array.every(steps, step => Option.isSome(forwarding(context, step)) || stable(context, step))) return []
				const direct = Array.reduce(
					steps,
					{steps: Array.empty<ESTree.Node>(), subject: subjectOf(context, piped.subject)},
					(current, step) =>
						Option.match(forwarding(context, step), {
							onNone: () => ({...current, steps: [...current.steps, step]}),
							onSome: call => {
								const applied = forwardCall(
									context,
									call,
									pipelineText(context, current.subject, current.steps, stepsText(context, current.steps))
								)
								return {steps: [], subject: {plain: applied, receiver: applied}}
							}
						})
				)
				return fixer.replaceText(
					node,
					pipelineText(context, direct.subject, direct.steps, stepsText(context, direct.steps))
				)
			},
			message: 'Use the curried operation as a pipeline step, not a forwarding arrow.',
			node
		})
	}
}
