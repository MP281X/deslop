import {Array, Option, Predicate, Record, String, Struct, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree, Fixer} from 'vite-plus/lint/plugins'

import {containsNode, isFunction, memberName, typeWrapped, variableFromScope} from '#lib/ast.ts'
import {droppedEffectImports, importedMember, isImportBinding} from '#lib/imports.ts'
import {ternaryTest, ternaryText} from '#lib/ternary.ts'
import type {TernaryTest} from '#lib/ternary.ts'

const MATCH_MESSAGE =
	'Choose a value with `condition ? whenTrue : whenFalse`, and an action with `if (condition) return …`.'

type Branch = {dropped: ESTree.Node[]; text: string}
type Target = {
	dropped: ESTree.Node[]
	options: ESTree.Node
	replaced: {parent: Option.Option<ESTree.Node>; range: [number, number]}
	test: TernaryTest
}

function unwrapped(node: ESTree.Node): ESTree.Node {
	return Option.match(typeWrapped(node), {onNone: () => node, onSome: unwrapped})
}

function isBooleanMatch(context: Context, node: ESTree.Node) {
	return (
		node.type === 'CallExpression' &&
		importedMember({context, importedName: 'Boolean', node: node.callee, propertyName: 'match'})
	)
}

// A thunk in a Boolean.match option becomes a ternary branch once fixed, so a choice inside it nests.
function isMatchThunk(context: Context, node: ESTree.Node) {
	return (
		node.type === 'ArrowFunctionExpression' &&
		node.parent.type === 'Property' &&
		node.parent.parent.type === 'ObjectExpression' &&
		Option.exists(Option.fromNullishOr(node.parent.parent.parent), parent => isBooleanMatch(context, parent))
	)
}

function choiceAncestor(context: Context, node: ESTree.Node): boolean {
	if (Predicate.isNull(node.parent)) return false
	if (node.parent.type === 'ConditionalExpression' || isBooleanMatch(context, node.parent)) return true
	if (isFunction(node.parent) && !isMatchThunk(context, node.parent)) return false
	return choiceAncestor(context, node.parent)
}

function actionShape(node: ESTree.Node) {
	const inner = unwrapped(node)
	if (
		(inner.type === 'ArrowFunctionExpression' || inner.type === 'FunctionExpression') &&
		inner.body?.type === 'BlockStatement'
	) {
		return Option.some('Declare each function with its own name, then choose between the names.')
	}
	if (inner.type === 'YieldExpression' || inner.type === 'AwaitExpression') {
		return Option.some('Choose the Effect or Promise with the ternary, then yield or await the choice once.')
	}
	if (
		Array.contains(['AssignmentExpression', 'SequenceExpression', 'UpdateExpression'], inner.type) ||
		(inner.type === 'UnaryExpression' && Array.contains(['delete', 'void'], inner.operator))
	) {
		return Option.some('A ternary chooses a value; choose an action with `if (condition) return …`.')
	}
	return Option.none<string>()
}

// A branch value that a ternary may hold: no choice of its own and no action.
function valueText(context: Context, node: ESTree.Node) {
	if (
		Option.isSome(actionShape(node)) ||
		containsNode({
			context,
			matches: inner => inner.type === 'ConditionalExpression' || isBooleanMatch(context, inner),
			node,
			throughFunctions: false
		})
	) {
		return Option.none<string>()
	}
	return Option.some(context.sourceCode.getText(node))
}

function calleeObject(node: ESTree.CallExpression) {
	return node.callee.type === 'MemberExpression' ? [node.callee.object] : []
}

// A named function, possibly with type arguments, that calling in place evaluates nothing else.
function isReference(node: ESTree.Node): boolean {
	if (node.type === 'TSInstantiationExpression') return isReference(node.expression)
	return node.type === 'Identifier' || (node.type === 'MemberExpression' && !node.computed && !node.optional)
}

// The value a lazy branch returns, as an expression that evaluates only when chosen.
function branchText(context: Context, node: ESTree.Node) {
	if (node.type === 'ArrowFunctionExpression') {
		if (
			node.async ||
			Array.isArrayNonEmpty(node.params) ||
			Predicate.isNotNull(node.typeParameters) ||
			Predicate.isNotNull(node.returnType) ||
			node.body.type === 'BlockStatement'
		) {
			return Option.none<Branch>()
		}
		return Option.map(valueText(context, node.body), text => ({dropped: [], text}))
	}
	if (node.type === 'CallExpression') {
		const [value] = node.arguments
		if (
			node.arguments.length !== 1 ||
			Predicate.isUndefined(value) ||
			value.type === 'SpreadElement' ||
			Predicate.isNotNull(node.typeArguments) ||
			!importedMember({context, importedName: 'Function', node: node.callee, propertyName: 'constant'})
		) {
			return Option.none<Branch>()
		}
		const dropped = calleeObject(node)
		return Option.map(valueText(context, value), text => ({dropped, text}))
	}
	if (node.type === 'MemberExpression' && importedMember({context, importedName: 'Function', node})) {
		const module = node.object
		return pipe(
			memberName(node),
			Option.flatMap(name =>
				Record.get<string, string>(
					{constFalse: 'false', constTrue: 'true', constUndefined: 'undefined', constVoid: 'undefined'},
					name
				)
			),
			Option.map(text => ({dropped: [module], text}))
		)
	}
	if (isReference(node)) {
		return Option.some({dropped: [], text: `${context.sourceCode.getText(node)}()`})
	}
	return Option.none<Branch>()
}

function branch(input: {context: Context; name: string; properties: ESTree.ObjectExpression['properties']}) {
	return pipe(
		input.properties,
		Array.findFirst(
			property =>
				property.type === 'Property' &&
				property.kind === 'init' &&
				!property.computed &&
				!property.method &&
				property.key.type === 'Identifier' &&
				property.key.name === input.name
		),
		Option.flatMap(property =>
			property.type === 'Property' ? branchText(input.context, property.value) : Option.none<Branch>()
		)
	)
}

function branches(context: Context, node: ESTree.Node) {
	if (node.type !== 'ObjectExpression' || node.properties.length !== 2) return Option.none()
	return Option.all({
		onFalse: branch({context, name: 'onFalse', properties: node.properties}),
		onTrue: branch({context, name: 'onTrue', properties: node.properties})
	})
}

function isPipe(context: Context, node: ESTree.CallExpression) {
	return (
		node.callee.type === 'Identifier' &&
		isImportBinding({context, importedName: 'pipe', node: node.callee, source: 'effect'})
	)
}

// The test a data-last Boolean.match chooses on: what the pipe before it produces.
function pipedTest(context: Context, node: ESTree.CallExpression) {
	const stages = Array.dropRight(node.arguments, 1)
	const [subject] = stages
	if (Predicate.isUndefined(subject) || Array.some(stages, stage => stage.type === 'SpreadElement')) {
		return Option.none<TernaryTest>()
	}
	const piped = Option.map(Array.last(stages), last =>
		String.slice(context.sourceCode.text, subject.range[0], last.range[1])
	)
	if (isPipe(context, node)) {
		if (stages.length === 1) return Option.some(ternaryTest(context, subject))
		return Option.map(piped, text => ({swapped: false, text: `pipe(${text})`}))
	}
	if (node.callee.type !== 'MemberExpression' || !Option.contains(memberName(node.callee), 'pipe')) {
		return Option.none<TernaryTest>()
	}
	const callee = context.sourceCode.getText(node.callee)
	return Option.map(piped, text => ({swapped: false, text: `${callee}(${text})`}))
}

// What the fix replaces and the test it chooses on: the call itself, the pipe whose last stage it is, or the subject and first stage of a longer pipe.
function matchTarget(context: Context, node: ESTree.CallExpression) {
	const [first, second] = node.arguments
	if (Predicate.isUndefined(first) || first.type === 'SpreadElement' || second?.type === 'SpreadElement') {
		return Option.none()
	}
	if (Predicate.isNotUndefined(second)) {
		return Option.some<Target>({
			dropped: [],
			options: second,
			replaced: {parent: Option.fromNullishOr(node.parent), range: node.range},
			test: ternaryTest(context, first)
		})
	}
	if (node.parent.type !== 'CallExpression') return Option.none()
	const piped = node.parent
	const [subject, stage] = piped.arguments
	if (
		isPipe(context, piped) &&
		stage === node &&
		piped.arguments.length > 2 &&
		Predicate.isNotUndefined(subject) &&
		subject.type !== 'SpreadElement'
	) {
		return Option.some<Target>({
			dropped: [],
			options: first,
			replaced: {parent: Option.some(piped), range: [subject.range[0], node.range[1]]},
			test: ternaryTest(context, subject)
		})
	}
	if (!Option.exists(Array.last(piped.arguments), last => last === node)) return Option.none()
	if (piped.callee.type === 'MemberExpression' && Array.length(piped.arguments) === 1) {
		return Option.some<Target>({
			dropped: [],
			options: first,
			replaced: {parent: Option.fromNullishOr(piped.parent), range: piped.range},
			test: ternaryTest(context, piped.callee.object)
		})
	}
	return Option.map(
		pipedTest(context, piped),
		// A longer pipe stays as the test, so only a lone subject drops its pipe.
		test =>
			({
				dropped: piped.arguments.length === 2 ? [piped.callee] : [],
				options: first,
				replaced: {parent: Option.fromNullishOr(piped.parent), range: piped.range},
				test
			}) satisfies Target
	)
}

function ternary(context: Context, node: ESTree.CallExpression) {
	if (
		Predicate.isNotNull(node.typeArguments) ||
		node.arguments.length > 2 ||
		choiceAncestor(context, node) ||
		Array.isArrayNonEmpty(context.sourceCode.getCommentsInside(node))
	) {
		return Option.none()
	}
	return Option.flatMap(matchTarget(context, node), target => {
		if (Option.exists(target.replaced.parent, parent => parent.type === 'ExpressionStatement')) return Option.none()
		return Option.map(branches(context, target.options), choice => {
			const whenTrue = target.test.swapped ? choice.onFalse.text : choice.onTrue.text
			const whenFalse = target.test.swapped ? choice.onTrue.text : choice.onFalse.text
			return {
				call: node,
				dropped: [...target.dropped, ...choice.onFalse.dropped, ...choice.onTrue.dropped, ...calleeObject(node)],
				replaced: target.replaced,
				text: ternaryText({parent: target.replaced.parent, test: target.test.text, whenFalse, whenTrue})
			}
		})
	})
}

// The first fixable Boolean.match turns every fixable one into a ternary and drops the imports only they read; the fix spans the file, so another rule's fix that reads a dropped import waits for the next run.
function matchFixes(input: {call: ESTree.CallExpression; context: Context; fixer: Fixer; name: string}) {
	const choices = pipe(
		variableFromScope({name: input.name, scope: input.context.sourceCode.getScope(input.call)}),
		Option.toArray,
		Array.flatMap(Struct.get('references')),
		Array.map(reference =>
			reference.identifier.parent.type === 'MemberExpression' &&
			reference.identifier.parent.parent.type === 'CallExpression' &&
			reference.identifier.parent.parent.callee === reference.identifier.parent
				? ternary(input.context, reference.identifier.parent.parent)
				: Option.none()
		),
		Array.getSomes
	)
	// A choice inside another one's replaced text turns on the next run, since the fixes of one report must not overlap.
	const outermost = Array.filter(
		choices,
		choice =>
			!Array.some(
				choices,
				other =>
					other !== choice &&
					other.replaced.range[0] <= choice.replaced.range[0] &&
					choice.replaced.range[1] <= other.replaced.range[1]
			)
	)
	if (!Option.exists(Array.head(outermost), first => first.call === input.call)) return []
	return [
		input.fixer.insertTextBeforeRange([0, 0], ''),
		...Array.map(outermost, choice => input.fixer.replaceTextRange(choice.replaced.range, choice.text)),
		...droppedEffectImports({
			context: input.context,
			dropped: Array.flatMap(outermost, Struct.get('dropped')),
			fixer: input.fixer
		}),
		input.fixer.insertTextAfterRange([input.context.sourceCode.text.length, input.context.sourceCode.text.length], '')
	]
}

export const valueChoice = defineRule({
	create: context => ({
		ConditionalExpression: node => {
			if (choiceAncestor(context, node)) {
				context.report({message: 'Name the inner choice with a const, so that no ternary holds another.', node})
			}
			for (const side of [node.consequent, node.alternate]) {
				Option.map(actionShape(side), message => context.report({message, node: side}))
			}
		},
		MemberExpression: node => {
			if (!importedMember({context, importedName: 'Boolean', node, propertyName: 'match'})) return
			if (node.parent.type !== 'CallExpression' || node.parent.callee !== node) {
				context.report({message: MATCH_MESSAGE, node})
				return
			}
			const call = node.parent
			context.report({
				fix: fixer => matchFixes({call, context, fixer, name: context.sourceCode.getText(node.object)}),
				message: MATCH_MESSAGE,
				node: call
			})
		}
	}),
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'sample.ts': `import {Effect, Number} from 'effect'
export function label(task: {done: boolean}) { return task.done ? 'Done' : 'Running' }
export function save(note: {saved: boolean}) { return note.saved ? Effect.void : Effect.logInfo('saving') }
export function pick(order: {first: boolean}) { return order.first ? Number.increment : Number.decrement }
export function guard(count: number) {
	if (count > 3) return 'many'
	return 'few'
}`
					}
				],
				fixes: [
					{
						'sample.ts': `import {Array, Boolean, Function, String, pipe} from 'effect'
export function label(task: {done: boolean}, name: string) { return Boolean.match(task.done, {onFalse: () => \`\${name} running\`, onTrue: () => \`\${name} done\`}) }
export function constant(task: {done: boolean}) { return Boolean.match(task.done, {onFalse: Function.constant('Running'), onTrue: Function.constant('Done')}) }
export function negated(task: {done: boolean}) { return Boolean.match(!task.done, {onFalse: Function.constant('Done'), onTrue: Function.constant('Running')}) }
export function differs(count: number) { return Boolean.match(count !== 0, {onFalse: Array.empty, onTrue: () => [count]}) }
export function piped(names: readonly string[]) { return pipe(names, Array.map(String.trim), Array.isReadonlyArrayEmpty, Boolean.match({onFalse: Function.constant('Some'), onTrue: Function.constant('None')})) }
export function spread(task: {done: boolean}) { return ['Start', ...Boolean.match(task.done, {onFalse: Array.empty, onTrue: () => ['Done']})] }`
					}
				]
			}
		},
		fixable: 'code',
		type: 'suggestion'
	}
})
