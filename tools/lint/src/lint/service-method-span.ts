import {Array, Function, Option, String, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {childNodes, containsNode, isFunction, memberName, readsOf, resolveBinding} from '#lib/ast.ts'
import {effectImport, effectMethod, importedMember, isImportBinding} from '#lib/imports.ts'
import {pipeline} from '#lib/pipeline.ts'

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

// Constructors that take no Effect to transform, so their call is an Effect and never a data-last step.
const EFFECT_CONSTRUCTORS = [
	'all',
	'callback',
	'die',
	'dieSync',
	'fail',
	'failSync',
	'fromResult',
	'gen',
	'promise',
	'scoped',
	'sleep',
	'succeed',
	'suspend',
	'sync',
	'try',
	'tryPromise'
]
const EFFECT_VALUES = ['never', 'undefined', 'void']

// Predicates and runners inspect or execute Effects; withSpan already supplies the boundary checked below.
function effectCall(context: Context, node: ESTree.Node): boolean {
	if (node.type === 'CallExpression') return effectCall(context, node.callee)
	if (node.type !== 'MemberExpression' || !importedMember({context, importedName: 'Effect', node})) return false
	return Option.exists(
		memberName(node),
		method => method !== 'withSpan' && Option.isNone(String.match(method, /^(?:is|run)(?:[A-Z]|$)/u))
	)
}

function returnsEffect(context: Context, value: ESTree.Node) {
	const node = resolveBinding(context, value)
	if (effectCall(context, node)) return true
	const piped = Option.getOrUndefined(pipeline(context, node))
	if (piped === undefined) return false
	const last = Array.last([piped.subject, ...piped.steps])
	if (
		Option.exists(
			last,
			step => step.type === 'CallExpression' && Option.contains(effectMethod({context, node: step}), 'withSpan')
		)
	) {
		return false
	}
	return Option.exists(last, step => effectCall(context, step))
}

// An Effect by its syntax alone: a constructor, a constant, or one of them piped through Effect steps.
function effectValue(context: Context, node: ESTree.Node): boolean {
	if (node.type === 'MemberExpression') {
		return (
			importedMember({context, importedName: 'Effect', node}) &&
			Option.exists(memberName(node), name => Array.contains(EFFECT_VALUES, name))
		)
	}
	if (node.type !== 'CallExpression') return false
	if (node.callee.type === 'MemberExpression' && Option.contains(memberName(node.callee), 'pipe')) {
		return effectValue(context, node.callee.object) && Array.every(node.arguments, step => effectCall(context, step))
	}
	if (
		node.callee.type === 'Identifier' &&
		isImportBinding({context, importedName: 'pipe', node: node.callee, source: 'effect'})
	) {
		return Array.matchLeft(node.arguments, {
			onEmpty: Function.constFalse,
			onNonEmpty: (subject, steps) =>
				effectValue(context, subject) && Array.every(steps, step => effectCall(context, step))
		})
	}
	return Option.exists(effectMethod({context, node}), name => Array.contains(EFFECT_CONSTRUCTORS, name))
}

function returnValues(context: Context, node: ESTree.Node): ESTree.Node[] {
	if (node.type === 'ReturnStatement') return Option.toArray(Option.fromNullishOr(node.argument))
	if (isFunction(node)) return []
	return Array.flatMap(childNodes(context, node), child => returnValues(context, child))
}

export function spanNames(context: Context, value: ESTree.Node): ESTree.Node[] {
	const node = resolveBinding(context, value)
	if (node.type === 'ArrowFunctionExpression') {
		if (node.body.type !== 'BlockStatement') return spanNames(context, node.body)
		return Array.flatMap(returnValues(context, node.body), returned => spanNames(context, returned))
	}
	if (node.type !== 'CallExpression') return []
	if (Option.contains(effectMethod({context, node}), 'withSpan')) return Option.toArray(Array.get(node.arguments, 1))
	if (Option.contains(effectMethod({context, node}), 'fn')) return Option.toArray(Array.head(node.arguments))
	if (node.callee.type === 'CallExpression' && Option.contains(effectMethod({context, node: node.callee}), 'fn')) {
		return Option.toArray(Array.head(node.callee.arguments))
	}
	return pipe(
		pipeline(context, node),
		Option.flatMap(piped => Array.last([piped.subject, ...piped.steps])),
		Option.flatMap(step => {
			if (step.type !== 'CallExpression' || !Option.contains(effectMethod({context, node: step}), 'withSpan')) {
				return Option.none()
			}
			return Array.head(step.arguments)
		}),
		Option.toArray
	)
}

function untraced(context: Context, value: ESTree.Node) {
	const node = resolveBinding(context, value)
	if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
		if (importedMember({context, importedName: 'Effect', node: node.callee, propertyName: 'fnUntraced'})) {
			return Option.some(node.callee)
		}
		if (
			importedMember({context, importedName: 'Effect', node: node.callee, propertyName: 'fn'}) &&
			Option.exists(Array.head(node.arguments), isFunction)
		) {
			return Option.some(node.callee)
		}
	}
	return Option.none<ESTree.MemberExpression>()
}

function effectBody(context: Context, node: ESTree.Function | ESTree.ArrowFunctionExpression) {
	if (node.async || node.generator || node.body === null) return false
	if (node.body.type !== 'BlockStatement') return returnsEffect(context, node.body)
	return containsNode({
		context,
		matches: child =>
			child.type === 'ReturnStatement' && child.argument !== null && returnsEffect(context, child.argument),
		node: node.body,
		throughFunctions: false
	})
}

// Tick-rate methods need a site-local reasoned disable because animation-tick tracing is forbidden.
function effectArrow(context: Context, value: ESTree.Node) {
	const node = resolveBinding(context, value)
	if (node.type !== 'ArrowFunctionExpression') return false
	return effectBody(context, node)
}

// Follow syntax, not a fixed parent depth: wrappers around a visible Effect.gen do not hide its factory.
function makeProperty(node: ESTree.Node): boolean {
	if (node.type === 'Property' || node.type === 'PropertyDefinition') {
		return node.key.type === 'Identifier' && node.key.name === 'make'
	}
	if (node.type !== 'CallExpression' && node.type !== 'MemberExpression') return false
	return makeProperty(node.parent)
}

// Review owns opaque make wrappers without a visible Effect.gen factory.
function factoryReturn(context: Context, node: ESTree.Node): boolean {
	if (node.parent === null) return false
	if (isFunction(node)) {
		return (
			node.parent.type === 'CallExpression' &&
			node.parent.callee.type !== 'Super' &&
			importedMember({context, importedName: 'Effect', node: node.parent.callee, propertyName: 'gen'}) &&
			makeProperty(node.parent.parent)
		)
	}
	return factoryReturn(context, node.parent)
}

// Review owns service objects built outside the class, such as AiProxy's module-level make.
function serviceClass(context: Context, node: ESTree.Node): Option.Option<ESTree.Class> {
	if (node.type === 'ClassDeclaration') {
		function serviceBase(base: ESTree.Expression): boolean {
			if (base.type === 'CallExpression') return base.callee.type !== 'Super' && serviceBase(base.callee)
			return importedMember({context, importedName: 'Context', node: base, propertyName: 'Service'})
		}
		return Option.filter(
			Option.some(node),
			declaration => declaration.superClass !== null && serviceBase(declaration.superClass)
		)
	}
	if (node.parent === null) return Option.none()
	return serviceClass(context, node.parent)
}

export function publicServiceName(context: Context, node: ESTree.Node) {
	if (
		node.type !== 'Property' ||
		node.parent.type !== 'ObjectExpression' ||
		!(
			node.parent.parent.type === 'ReturnStatement' ||
			(node.parent.parent.type === 'CallExpression' &&
				node.parent.parent.callee.type === 'MemberExpression' &&
				Option.contains(memberName(node.parent.parent.callee), 'of'))
		) ||
		node.key.type !== 'Identifier'
	) {
		return Option.none<string>()
	}
	const method = node.key.name
	return Option.flatMap(serviceClass(context, node), service => {
		if (service.id === null) return Option.none<string>()
		if (node.parent.parent?.type === 'CallExpression' && node.parent.parent.callee.type === 'MemberExpression') {
			if (
				node.parent.parent.callee.object.type !== 'ThisExpression' &&
				!(
					node.parent.parent.callee.object.type === 'Identifier' &&
					node.parent.parent.callee.object.name === service.id.name
				)
			) {
				return Option.none<string>()
			}
		}
		if (node.parent.parent?.type === 'ReturnStatement') {
			if (!factoryReturn(context, node.parent.parent)) return Option.none<string>()
		}
		return Option.some(`${service.id.name}.${method}`)
	})
}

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

function effectModule(context: Context, callee: ESTree.Node): string {
	if (callee.type === 'CallExpression') return effectModule(context, callee.callee)
	if (callee.type === 'MemberExpression') return context.sourceCode.getText(callee.object)
	return 'Effect'
}

// Effect.fnUntraced takes only a generator body.
function generatorBody(node: ESTree.Expression) {
	return (
		node.type === 'CallExpression' &&
		Option.exists(Array.head(node.arguments), argument => argument.type === 'FunctionExpression' && argument.generator)
	)
}

function exportedBinding(context: Context, node: ESTree.VariableDeclarator) {
	if (node.id.type !== 'Identifier') return false
	if (node.parent.type === 'VariableDeclaration' && node.parent.parent.type === 'ExportNamedDeclaration') return true
	return Option.exists(readsOf({context, name: node.id.name, node}), reads =>
		Array.some(
			reads,
			reference =>
				reference.identifier.parent.type === 'ExportSpecifier' ||
				reference.identifier.parent.type === 'ExportDefaultDeclaration'
		)
	)
}

// A binding a public service property reads is that method, which the Property visitor traces.
function serviceMethodBinding(context: Context, node: ESTree.VariableDeclarator) {
	if (node.id.type !== 'Identifier') return false
	return Option.exists(readsOf({context, name: node.id.name, node}), reads =>
		Array.some(
			reads,
			reference =>
				reference.identifier.parent.type === 'Property' &&
				reference.identifier.parent.value === reference.identifier &&
				Option.isSome(publicServiceName(context, reference.identifier.parent))
		)
	)
}

// Requiring a trace boundary is separate from checking the names on existing spans.
export const serviceMethodSpan = defineRule({
	create: context => ({
		FunctionDeclaration: node => {
			if (node.id === null || node.parent.type !== 'ExportNamedDeclaration' || node.async || node.generator) return
			const returned = Option.match(Option.fromNullishOr(node.body), {
				onNone: Array.empty<ESTree.Node>,
				onSome: body => returnValues(context, body)
			})
			if (Array.isArrayEmpty(returned) || !Array.every(returned, value => effectValue(context, value))) return
			// Rewriting the body into a generator can deepen callbacks or nest an Effect.gen, so the move stays manual.
			context.report({
				message: `Trace this exported function with Effect.fn('${moduleName(context.filename)}.${node.id.name}').`,
				node: node.id
			})
		},
		Property: node => {
			Option.map(publicServiceName(context, node), name => {
				Option.match(untraced(context, node.value), {
					onNone: () => {
						if (!effectArrow(context, node.value)) return
						context.report({
							fix: fixer =>
								pipe(
									effectImport({context, fixer, name: 'Effect', node}),
									Option.map(imports => {
										const wrapped = `Effect.fn('${name}')(${context.sourceCode.getText(node.value)})`
										if (node.shorthand) {
											return [
												...imports,
												fixer.replaceText(node, `${context.sourceCode.getText(node.key)}: ${wrapped}`)
											]
										}
										return [...imports, fixer.replaceText(node.value, wrapped)]
									}),
									Option.getOrUndefined
								),
							message: `Trace this public service method with Effect.fn('${name}').`,
							node: node.key
						})
					},
					onSome: callee =>
						context.report({
							fix: fixer => fixer.replaceText(callee, `${context.sourceCode.getText(callee.object)}.fn('${name}')`),
							message: `Trace this public service method with Effect.fn('${name}').`,
							node: node.key
						})
				})
			})
		},
		VariableDeclarator: node => {
			if (node.id.type !== 'Identifier' || node.init?.type !== 'CallExpression') return
			const init = node.init
			const name = `${moduleName(context.filename)}.${node.id.name}`
			if (exportedBinding(context, node)) {
				Option.map(untraced(context, init), callee =>
					context.report({
						fix: fixer => fixer.replaceText(callee, `${effectModule(context, callee)}.fn('${name}')`),
						message: `Trace this exported function with Effect.fn('${name}').`,
						node: node.id
					})
				)
				return
			}
			if (serviceMethodBinding(context, node)) return
			// The traced call a local helper's fix makes untraced: `Effect.fn('name')` or a bare `Effect.fn`.
			pipe(
				init.callee,
				Option.liftPredicate(
					callee => callee.type === 'CallExpression' && Option.contains(effectMethod({context, node: callee}), 'fn')
				),
				Option.orElse(() =>
					Option.filter(untraced(context, init), callee => Option.contains(memberName(callee), 'fn'))
				),
				Option.map(callee => {
					if (!generatorBody(init)) {
						context.report({
							message:
								'Write this local helper as a plain function returning its Effect; only exported functions and service methods carry spans.',
							node: node.id
						})
						return
					}
					context.report({
						fix: fixer => fixer.replaceText(callee, `${effectModule(context, callee)}.fnUntraced`),
						message:
							'Write this local helper with Effect.fnUntraced; only exported functions and service methods carry spans.',
						node: node.id
					})
				})
			)
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Clock, Context, Effect} from 'effect'
export class Notes extends Context.Service<Notes>()('service-method-span/accepted-0/sample/Notes', {make: Effect.gen(function* () {
yield* Effect.logDebug('start')
return {read: Effect.fn('Notes.read')(function* () { yield* Effect.logDebug('read'); return yield* Clock.currentTimeMillis })}
})}) {}`
					},
					{
						'sample.ts': `import {Effect} from 'effect'
const lengthOf = Effect.fnUntraced(function* (id: string) { yield* Effect.logDebug(id); return id.length })
export const load = Effect.fn('Sample.load')(function* (id: string) { return yield* lengthOf(id) })`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Clock, Context, Effect} from 'effect'
export class Notes extends Context.Service<Notes>()('service-method-span/fixes-0/sample/Notes', {make: Effect.gen(function* () {
yield* Effect.logDebug('start')
return {read: Effect.fnUntraced(function* () { yield* Effect.logDebug('read'); return yield* Clock.currentTimeMillis })}
})}) {}`
					},
					{
						'sample.ts': `import {Context, Effect} from 'effect'
export class Notes extends Context.Service<Notes>()('service-method-span/fixes-1/sample/Notes', {make: Effect.gen(function* () {
yield* Effect.logDebug('start')
return {read: (id: string) => Effect.as(Effect.logDebug(id), id)}
})}) {}`
					},
					{
						'sample.ts': `import {Effect} from 'effect'
export const load = Effect.fnUntraced(function* (id: string) { yield* Effect.logDebug(id); return id.length })`
					},
					{
						'sample.ts': `import {Effect} from 'effect'
const lengthOf = Effect.fn('Sample.lengthOf')(function* (id: string) { yield* Effect.logDebug(id); return id.length })
export const load = Effect.fn('Sample.load')(function* (id: string) { return yield* lengthOf(id) })`
					}
				]
			}
		},
		fixable: 'code',
		type: 'problem'
	}
})
