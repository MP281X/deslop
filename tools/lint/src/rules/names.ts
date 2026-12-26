import {Array, Option, Predicate, String, Struct, pipe} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {isModule} from '#lib/modules.ts'
import {
	among,
	ancestors,
	called,
	childNodes,
	importOf,
	inside,
	isFunction,
	lastOf,
	matches,
	nameOf,
	pathOf,
	pipeline,
	propertyName,
	readsOf,
	resolve,
	returned,
	returnedValues,
	running,
	steps,
	suspends,
	textOf,
	variableOf,
	within,
	writtenType
} from '#lib/node.ts'
import type {FunctionNode, Slot} from '#lib/node.ts'
import {APP, rule, visitRule} from '#lib/rule.ts'
import type {FindingOptions} from '#lib/rule.ts'
import {definesSchema} from '#rules/schemas.ts'

const BOOLEAN = '[id.name=/^(?:can|has|is|should)[A-Z0-9]/]'
const UNDOES = [
	/^Option\.(?:fromNullOr|fromNullishOr|fromUndefinedOr|some)$/u,
	/^Option\.getOr(?:Else|Null|Undefined)$/u
] as const

// What declares a function under a name: its own declaration, or the const it is bound to.
function bindingOf(node: FunctionNode) {
	if (node.type === 'FunctionDeclaration') return Predicate.isNull(node.body) ? undefined : node
	const outer = Option.getOrUndefined(Array.findFirst(ancestors(node), around => !String.startsWith(around.type, 'TS')))
	return outer?.type === 'VariableDeclarator' &&
		outer.parent.type === 'VariableDeclaration' &&
		outer.parent.kind === 'const'
		? outer
		: undefined
}

function referencesOf(context: Context, binding: ReturnType<typeof bindingOf>) {
	return Predicate.isNullish(binding?.id) ? [] : (variableOf(context, binding.id)?.references ?? [])
}

function declarationOf(binding: ReturnType<typeof bindingOf>) {
	return binding?.type === 'VariableDeclarator' ? binding.parent.parent : binding?.parent
}

// Whether other modules can read a name: it is exported where it is declared, or by `export {name}` or `export default name`.
function isExported(context: Context, binding: ReturnType<typeof bindingOf>) {
	const statement = declarationOf(binding)
	return (
		matches(/^Export(?:Default|Named)Declaration$/u)(statement?.type ?? '') ||
		Array.some(referencesOf(context, binding), reference =>
			matches(/^Export(?:DefaultDeclaration|Specifier)$/u)(reference.identifier.parent.type)
		)
	)
}

function isAssertion(node: Slot) {
	return node?.type === 'TSAsExpression' || node?.type === 'TSSatisfiesExpression'
}

function literalValue(node: ESTree.Node) {
	return node.type === 'TemplateLiteral'
		? Array.isArrayEmpty(node.expressions)
		: node.type === 'Literal' && node.raw !== 'null'
}

function isLiteral(node: Slot): boolean {
	if (Predicate.isNullish(node)) return false
	if (isAssertion(node)) return isLiteral(node.expression)
	if (node.type === 'UnaryExpression') return node.operator === '-' && isLiteral(node.argument)
	if (node.type === 'BinaryExpression') return isLiteral(node.left) && isLiteral(node.right)
	if (node.type === 'ArrayExpression') return Array.every(node.elements, isLiteral)
	if (node.type === 'ObjectExpression') {
		return Array.every(
			node.properties,
			property => property.type === 'Property' && !property.computed && isLiteral(property.value)
		)
	}
	return literalValue(node)
}

function isPrimitive(node: Slot): boolean {
	if (isAssertion(node)) return isPrimitive(node.expression)
	return (
		isLiteral(node) &&
		!matches(/^(?:Array|Object)Expression$/u)(node?.type ?? '') &&
		!Predicate.hasProperty(node, 'regex')
	)
}

// The one place that reads a const no other module can, when only one does.
function onlyRead(context: Context, node: ReturnType<typeof bindingOf>) {
	if (Predicate.isNullish(node?.id)) return undefined
	const reads = readsOf(variableOf(context, node.id))
	return reads.length === 1 && !isExported(context, node) ? reads[0] : undefined
}

// A constant with one read, which reads as well in place.
function isUsedOnce(context: Context, node: ESTree.VariableDeclarator) {
	const read = onlyRead(context, node)
	return (
		isPrimitive(node.init) &&
		node.id.type === 'Identifier' &&
		Predicate.isNull(node.id.typeAnnotation) &&
		Predicate.isNotUndefined(read) &&
		!String.startsWith(read.parent.type, 'TS')
	)
}

const LISTED = matches(/^:\s*(?:readonly\s+)?(?:string$|(?:Readonly)?Array<|\[|.*\[\]$)/u)

function isList(context: Context, node: ESTree.Node) {
	const object = resolve(context, node)
	return (
		object.type === 'ArrayExpression' ||
		(object.type === 'Literal' && Predicate.isString(object.value)) ||
		LISTED(writtenType(context, node))
	)
}

// Whether a value plainly is no boolean, by its syntax or its written type.
function isNotBoolean(context: Context, node: ESTree.Node) {
	const type = writtenType(context, node)
	if (node.type === 'Literal') return !matches(/^(?:false|null|true)$/u)(node.raw ?? '')
	if (node.type === 'BinaryExpression') return !matches(/^(?:[!=<>]=*|in|instanceof)$/u)(node.operator)
	if (node.type === 'UnaryExpression') return !matches(/^(?:!|delete|void)$/u)(node.operator)
	if (node.type === 'MemberExpression' && propertyName(node) === 'length') {
		return isList(context, node.object)
	}
	return (
		LISTED(type) ||
		matches(/^:\s*(?:(?:bigint|number|string|symbol)(?:\s*\|\s*)?)+$/u)(type) ||
		matches(/^:\s*\{(?!\s*\()/u)(type) ||
		matches(/^(?:Array|Class|New|Object|Update)Expression$|^TemplateLiteral$/u)(node.type)
	)
}

function named(form: string, selector: string, options: Pick<FindingOptions, 'when'> = {}) {
	return {message: `Rename to match its kind (${form}), or inline if used once.`, selector, ...options}
}

export const nameByKind = rule([
	named(
		'the domain value, not data/info/obj/temp/tmp/helper/manager/handle',
		':matches(VariableDeclarator > .id, FunctionDeclaration > .id, ClassDeclaration > .id, :function > .params, CatchClause > .param)[name=/^(?:data|info|obj|temp|tmp|helper|manager|handle)$/]'
	),
	named(
		'a non-boolean domain name, or return a boolean for is/has/can/should',
		`:matches(FunctionDeclaration${BOOLEAN}, VariableDeclarator${BOOLEAN})`,
		{
			when: (node, context) => {
				const value = node.type === 'VariableDeclarator' ? node.init : node
				if (Predicate.isNullish(value)) return false
				if (!isFunction(value)) return isNotBoolean(context, value)
				return !value.generator && Array.some(returnedValues(context, value), found => isNotBoolean(context, found))
			}
		}
	),
	named('one PascalCase schema/type name', 'VariableDeclarator[id.name=/^[^A-Z]/]', {
		when: (node, context) =>
			node.type === 'VariableDeclarator' && Predicate.isNotNull(node.init) && definesSchema(context, node.init)
	}),
	named(
		'the module constant in UPPER_CASE directly under the imports',
		'Program > VariableDeclaration[kind="const"][declarations.length=1] > VariableDeclarator[id.type="Identifier"]',
		{
			when: (node, context) => {
				if (
					node.type !== 'VariableDeclarator' ||
					!isLiteral(node.init) ||
					isUsedOnce(context, node) ||
					isExported(context, node)
				) {
					return false
				}
				const before = Array.takeWhile(context.sourceCode.ast.body, statement => statement !== node.parent)
				return (
					!matches(/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/u)(nameOf(node.id)) ||
					!Array.every(
						before,
						statement =>
							statement.type === 'ImportDeclaration' ||
							(statement.type === 'VariableDeclaration' && isLiteral(statement.declarations[0]?.init))
					)
				)
			}
		}
	),
	named(
		'an error class <Domain>Error',
		'ClassDeclaration[superClass.callee.callee.object.name="Schema"][superClass.callee.callee.property.name="TaggedError"]:not([id.name=/Error$/])'
	),
	named(
		'an atom with the Atom suffix (or an atom family/runtime with Atoms/Runtime)',
		`VariableDeclarator:not([id.name=/(?:Atom|Runtime|Atoms)$/]) > CallExpression.init:matches([callee.object.name="Atom"][callee.property.name=/^(?:make|readable|fn|fnSync|runtime|writable|family|keepAlive|withLabel)$/], [callee.property.name=/^(?:atom|fn|pull)$/]:matches([callee.object.property.name="runtime"], [callee.object.name=/Runtime$/], [callee.object.callee.object.name="Atom"][callee.object.callee.property.name="runtime"]))`
	),
	named(
		'an error mapping combinator as<Domain>Error',
		'VariableDeclarator:not([id.name=/^as[A-Z]\\w*Error$/]) > CallExpression.init[callee.object.name="Effect"][callee.property.name="mapError"][arguments.length=1]'
	),
	named(
		'a tool in snake_case',
		'CallExpression[callee.object.name="Tool"][callee.property.name="make"] > Literal.arguments:first-child:not([value=/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/])'
	),
	named(
		'a span Service.method',
		'CallExpression[callee.object.name="Effect"][callee.property.name=/^(?:fn|withSpan)$/] > Literal.arguments[value=/^(?![A-Z][A-Za-z]*\\.[a-z][A-Za-z]*$)/]'
	),
	{
		message: 'Name the class and its references for its serialized tag, and keep the tag.',
		selector:
			'ClassDeclaration[superClass.callee.callee.object.name="Schema"][superClass.callee.callee.property.name="TaggedError"]',
		when: node =>
			node.type === 'ClassDeclaration' &&
			node.superClass?.type === 'CallExpression' &&
			node.superClass.arguments[0]?.type === 'Literal' &&
			textOf(node.superClass.arguments[0]) !== textOf(node.id)
	}
])

// A name, a literal or a field read, which computes nothing an inlined call would repeat.
function isPlain(node: ESTree.Node): boolean {
	if (node.type === 'MemberExpression') return isPlain(node.object) && (!node.computed || isPlain(node.property))
	if (node.type === 'SpreadElement') return isPlain(node.argument)
	if (node.type === 'ChainExpression' || node.type === 'TSNonNullExpression' || isAssertion(node)) {
		return isPlain(node.expression)
	}
	return (
		matches(/^(?:Identifier|Literal|ThisExpression)$/u)(node.type) ||
		(node.type === 'TemplateLiteral' && isLiteral(node))
	)
}

// Named views own their landmarks and interactions even when only one screen uses them.
function isView(node: FunctionNode) {
	const [host] = node.params
	const id = bindingOf(node)?.id
	return host?.type === 'Identifier' && host.name === 'h' && matches(/^[A-Z]/u)(nameOf(id))
}

function soleExpression(node: FunctionNode) {
	const [only] = node.body?.type === 'BlockStatement' && node.body.body.length === 1 ? node.body.body : []
	const found = returned(node) ?? (only?.type === 'ExpressionStatement' ? only.expression : undefined)
	return found?.type === 'ChainExpression' ? found.expression : found
}

// What a function does, when that is one call, constructor, field read or name.
function trivial(node: FunctionNode) {
	const value = soleExpression(node)
	if (Predicate.isUndefined(value)) return false
	if (value.type === 'CallExpression' || value.type === 'NewExpression') {
		// A pipe through two or more steps composes them, which is logic of its own.
		return isPlain(value.callee) && Array.every(value.arguments, isPlain) && pipeline(value).length < 3
	}
	return !matches(/^(?:Literal|TemplateLiteral|ThisExpression)$/u)(value.type) && isPlain(value)
}

// A read no other module makes, outside the function itself; a view given to `h.lazy` is cached by its identity, so it stays declared once.
function isHelperOnce(context: Context, node: FunctionNode) {
	const binding = bindingOf(node)
	const read = onlyRead(context, binding)
	const top = declarationOf(binding)
	return (
		Predicate.isNotUndefined(read) &&
		!inside(read, node) &&
		!(
			matches(/\.lazy$/u)(called(read.parent)) &&
			read.parent.type === 'CallExpression' &&
			read.parent.arguments[0] === read
		) &&
		// A step of the module that decides something itself is how a function too complex for fallow is split.
		!(
			top?.type === 'Program' &&
			Array.some(running(context, node.body ?? node), part =>
				matches(/^(?:DoWhile|For|ForIn|ForOf|If|Switch|While)Statement$|^(?:Conditional|Logical)Expression$/u)(
					part.type
				)
			)
		)
	)
}

// A value whose read can move past other work: a literal, a name that never changes, or an Effect module's own member.
function isStable(context: Context, node: ESTree.Node) {
	if (node.type === 'Literal') return true
	if (node.type === 'MemberExpression') {
		return isModule(nameOf(node)) && importOf(context, node.object)?.source === 'effect'
	}
	const variable = node.type === 'Identifier' ? variableOf(context, node) : undefined
	return (
		Predicate.isNotUndefined(variable) &&
		!Array.some(variable.references, reference => reference.isWrite() && !reference.init) &&
		Array.some(
			variable.defs,
			definition =>
				matches(/^(?:FunctionName|Parameter)$/u)(definition.type) ||
				(definition.type === 'ImportBinding' && nameOf(node) === 'pipe') ||
				(definition.node.type === 'VariableDeclarator' && definition.node.range[1] < node.range[0])
		)
	)
}

const EAGER = matches(
	/^(?:Array|Await|Binary|Call|Member|New|Object|Sequence|TSAs|TSNonNull|TSSatisfies|Unary|Yield)Expression$|^(?:Expression|Return|Throw)Statement$|^(?:ExportNamedDeclaration|Property|SpreadElement|TemplateLiteral|VariableDeclaration|VariableDeclarator)$/u
)

function isCondition(parent: ESTree.Node, read: ESTree.Node) {
	return (
		((parent.type === 'ConditionalExpression' || parent.type === 'IfStatement') && parent.test === read) ||
		(parent.type === 'LogicalExpression' && parent.left === read)
	)
}

// Whether a statement reaches a read first and once: no function, loop or branch around it, and nothing before it that the moved value could affect or be affected by.
function reachesFirst(
	context: Context,
	read: ESTree.Node,
	statement: ESTree.Node,
	options: {readonly inert: boolean}
): boolean {
	const parent = read.parent
	if (read === statement) return true
	if (Predicate.isNullish(parent)) return false
	const before = Array.filter(
		childNodes(context, parent),
		child =>
			child.range[1] <= read.range[0] &&
			child.type !== 'TemplateElement' &&
			!(parent.type === 'VariableDeclarator' && parent.id === child) &&
			!(parent.type === 'Property' && !parent.computed && parent.key === child)
	)
	const settled =
		parent.type === 'TemplateLiteral'
			? Array.isArrayEmpty(before)
			: Array.every(before, child =>
					child.type === 'Property' ? !child.computed && isStable(context, child.value) : isStable(context, child)
				)
	return (
		(isCondition(parent, read) || (EAGER(parent.type) && (options.inert || settled))) &&
		reachesFirst(context, parent, statement, options)
	)
}

// The statement after a declaration that ends with this name, and the one place in it that reads the name.
function nextRead(context: Context, node: ESTree.VariableDeclarator) {
	if (
		node.parent.type !== 'VariableDeclaration' ||
		lastOf(node.parent.declarations) !== node ||
		(node.parent.parent.type !== 'BlockStatement' && node.parent.parent.type !== 'Program') ||
		Array.some(referencesOf(context, node), reference => reference.isWrite() && !reference.init)
	) {
		return undefined
	}
	const [, statement] = Array.dropWhile(node.parent.parent.body, one => one !== node.parent)
	const [read, ...others] = readsOf(variableOf(context, node.id))
	return Predicate.isUndefined(statement) || Predicate.isUndefined(read) || Array.isArrayNonEmpty(others)
		? undefined
		: {read, statement}
}

function isCallee(node: ESTree.Node) {
	return node.parent?.type === 'CallExpression' && node.parent.callee === node
}

// A method loses its receiver when detached; a suspension in a property or another effect obscures the order of work.
function changesOrder(context: Context, value: ESTree.Node, read: ESTree.Node, statement: ESTree.Node) {
	if (isCallee(read)) {
		return matches(/^(?:Chain|Member)Expression$/u)(value.type)
	}
	return (
		suspends(context, value) &&
		(read.parent?.type === 'Property' ||
			(matches(/^(?:CallExpression|SpreadElement)$/u)(read.parent?.type ?? '') && suspends(context, statement)))
	)
}

// A value read once, in the next statement, where it could stand itself.
function isMovable(context: Context, node: ESTree.VariableDeclarator) {
	const next = nextRead(context, node)
	if (
		Predicate.isNull(node.init) ||
		Predicate.isUndefined(next) ||
		!inside(next.read, next.statement) ||
		(node.init.type !== 'Identifier' && isFunction(resolve(context, node.init))) ||
		changesOrder(context, node.init, next.read, next.statement)
	) {
		return false
	}
	return reachesFirst(context, next.read, next.statement, {inert: isStable(context, node.init)})
}

export const noPassThroughName = rule([
	{
		message: 'Use the value itself, with ?? for a fallback; this undoes the Option it just made.',
		selector: 'CallExpression',
		when: node =>
			pipe(
				steps(node),
				Array.window(2),
				Array.some(pair => UNDOES[0].test(pair[0].name) && UNDOES[1].test(pair[1].name))
			)
	},
	{
		message: 'Use the referenced type directly; this second name is an alias.',
		selector:
			'TSTypeAliasDeclaration[typeParameters=null] > TSTypeReference.typeAnnotation[typeName.type="Identifier"][typeArguments=null]'
	},
	{
		message: 'Export the value under one name; this second name is an alias.',
		selector:
			'ExportNamedDeclaration > VariableDeclaration[kind="const"] > VariableDeclarator[id.type="Identifier"][init.type="Identifier"]',
		when: (node, context) => {
			const definition =
				node.type === 'VariableDeclarator' && Predicate.isNotNull(node.init)
					? variableOf(context, node.init)?.defs[0]
					: undefined
			return (
				matches(/^(?:ClassName|FunctionName|ImportBinding)$/u)(definition?.type ?? '') ||
				(definition?.node.type === 'VariableDeclarator' &&
					definition.node.parent.type === 'VariableDeclaration' &&
					definition.node.parent.kind === 'const')
			)
		}
	},
	{
		// Taking an imported list apart names its entries; one of the web's an app never hands on.
		files: APP,
		message: 'Import this list where it is used; an app never hands on what the web package owns.',
		selector:
			'ExportNamedDeclaration > VariableDeclaration[kind="const"] > VariableDeclarator[id.type!="Identifier"] > .init',
		when: (node, context) => String.startsWith(importOf(context, node)?.source ?? '', '@deslop/components/web/')
	},
	{
		message: 'Remove this identity map, or pass Function.identity from effect; use Array.copy for a separate array.',
		selector: 'CallExpression > ArrowFunctionExpression.arguments[params.length=1][returnType=null]',
		when: node =>
			node.type === 'ArrowFunctionExpression' &&
			node.params[0]?.type === 'Identifier' &&
			Predicate.isNullish(node.params[0].typeAnnotation) &&
			returned(node)?.type === 'Identifier' &&
			nameOf(returned(node)) === node.params[0].name
	},
	{
		message:
			'Use Function.constant (constVoid, constUndefined, constNull, constTrue or constFalse) for a fixed-value callback.',
		selector:
			':matches(ArrowFunctionExpression, FunctionExpression[generator=false])[async=false][params.length=0]:not(MethodDefinition > *, Property[kind=/^[gs]et$/] > *)',
		when: node => {
			const value = returned(node)
			return isFunction(node) && Predicate.isUndefined(value)
				? node.body?.type === 'BlockStatement' && Array.isArrayEmpty(node.body.body)
				: isPrimitive(value) || nameOf(value) === 'undefined' || (value?.type === 'Literal' && value.raw === 'null')
		}
	},
	{
		message: 'Inline this function at its only use; preserve its free bindings.',
		selector: ':function',
		when: (node, context) => isFunction(node) && isHelperOnce(context, node)
	},
	{
		message: 'Pass the function itself instead of forwarding its parameters.',
		selector: ':function[async=false][generator=false]',
		when: (node, context) => {
			const call = returned(node)
			if (!isFunction(node) || call?.type !== 'CallExpression' || call.callee.type !== 'Identifier') return false
			const target = resolve(context, call.callee)
			return (
				target.type === 'ArrowFunctionExpression' &&
				target.params.length === node.params.length &&
				node.params.length === call.arguments.length &&
				Array.every([...target.params, ...node.params], one => one.type === 'Identifier') &&
				Array.every(
					node.params,
					(one, index) => nameOf(one.type === 'Identifier' ? one : undefined) === nameOf(call.arguments[index])
				)
			)
		}
	},
	{
		message: 'Inline this literal at the call sites of the function that returns it.',
		selector: 'FunctionDeclaration[async=false][generator=false][params.length=0]',
		when: (node, context) =>
			node.type === 'FunctionDeclaration' &&
			isPrimitive(returned(node)) &&
			!isExported(context, node) &&
			Array.every(referencesOf(context, node), reference => isCallee(reference.identifier))
	},
	{
		message: 'Inline this function at every caller; its body is one call, constructor, field read or name.',
		selector:
			':matches(FunctionDeclaration, VariableDeclarator > :matches(ArrowFunctionExpression, FunctionExpression))[async=false][generator=false]',
		when: node =>
			isFunction(node) && node.returnType?.typeAnnotation.type !== 'TSTypePredicate' && !isView(node) && trivial(node)
	},
	{
		message: 'Inline this module value at its only read. Document the reason for a named limit.',
		selector: 'Program > VariableDeclaration[kind="const"][declarations.length=1] > VariableDeclarator',
		when: (node, context) =>
			node.type === 'VariableDeclarator' &&
			isUsedOnce(context, node) &&
			Array.isArrayEmpty(context.sourceCode.getCommentsBefore(node.parent)) &&
			!Array.some(
				context.sourceCode.getCommentsAfter(node.parent),
				comment => comment.loc.start.line === node.loc.end.line
			)
	},
	{
		message: 'Inline this binding at its only use in the next statement.',
		// An alias of a property is no-property-alias's, which knows when its read may move.
		selector: 'VariableDeclarator[id.type="Identifier"]:not([init.type="MemberExpression"])',
		when: (node, context) => node.type === 'VariableDeclarator' && isMovable(context, node)
	}
])

// Whether other code may change `this` while a node runs: a wait, a method of the same object or a call that is given it.
function lendsThis(node: ESTree.Node) {
	return (
		matches(/^(?:Await|Yield)Expression$/u)(node.type) ||
		(node.type === 'CallExpression' &&
			(matches(/^this\./u)(called(node)) ||
				(node.callee.type === 'MemberExpression' && node.callee.object.type === 'Super') ||
				Array.some(node.arguments, argument => argument.type === 'ThisExpression')))
	)
}

function isWrite(context: Context, node: ESTree.Node, root: string) {
	const changed =
		node.type === 'UpdateExpression' || (node.type === 'UnaryExpression' && node.operator === 'delete')
			? node.argument
			: undefined
	const target = node.type === 'AssignmentExpression' ? node.left : changed
	return (
		(root === 'this' && lendsThis(node)) ||
		(Predicate.isNotUndefined(target) &&
			Array.some(matches(/Pattern$/u)(target.type) ? within(context, target) : [target], part =>
				String.startsWith(`${nameOf(part)}.`, `${root}.`)
			))
	)
}

function isGuardInput(node: ESTree.Node) {
	// `schema` in `Schema.is(schema)(value)` builds the guard; only `value` is tested.
	return node.parent?.type === 'CallExpression' && node.parent.callee !== node && !isCallee(node.parent)
}

// Whether a condition, a comparison or a type guard reads a path, which narrows its type.
function isTested(node: ESTree.Node): boolean {
	if (Predicate.isNullish(node.parent)) return false
	if (matches(/^(?:ChainExpression|TSAsExpression|TSNonNullExpression)$/u)(node.parent.type)) {
		return isTested(node.parent)
	}
	if (isCondition(node.parent, node)) return true
	if (node.parent.type === 'LogicalExpression') return isTested(node.parent)
	if (node.parent.type === 'BinaryExpression') return matches(/^(?:[!=]==?|in|instanceof)$/u)(node.parent.operator)
	if (node.parent.type === 'UnaryExpression') return matches(/^(?:!|typeof)$/u)(node.parent.operator)
	if (node.parent.type === 'SwitchStatement') return node.parent.discriminant === node
	return (
		isGuardInput(node) && (matches(/(?:^|\.)(?:has|is)(?:[A-Z]\w*)?$/u)(called(node.parent)) || isTested(node.parent))
	)
}

// TypeScript keeps a narrowed alias in a callback but drops a narrowed path, so an alias is needed when a callback reads a path that a check narrows. One that is not among its function's first declarations may follow a check, which this cannot see.
function needsAlias(context: Context, declaration: ESTree.VariableDeclaration, reads: readonly ESTree.Node[]) {
	const first =
		declaration.parent.type === 'BlockStatement' &&
		isFunction(declaration.parent.parent) &&
		pipe(
			declaration.parent.body,
			Array.takeWhile(statement => statement !== declaration),
			Array.every(statement => statement.type === 'VariableDeclaration')
		)
	const paths = Array.map(reads, pathOf)
	return (
		!first ||
		Array.some(
			paths,
			checked =>
				isTested(checked) &&
				Array.some(
					paths,
					path =>
						Array.some(ancestors(path), around => isFunction(around) && inside(around, declaration.parent)) &&
						String.startsWith(`${context.sourceCode.getText(path)}.`, `${context.sourceCode.getText(checked)}.`)
				)
		)
	)
}

export const noPropertyAlias = visitRule(context => ({
	':function VariableDeclaration[kind="const"][declarations.length=1] > VariableDeclarator[init.type="MemberExpression"]:has(> Identifier.id:not(:has(TSTypeAnnotation)))':
		(node: ESTree.VariableDeclarator) => {
			const path = Predicate.isNull(node.init) ? '' : context.sourceCode.getText(node.init)
			const root = String.replace(path, /\..*$/u, '')
			const reads = readsOf(variableOf(context, node.id))
			if (
				node.parent.type !== 'VariableDeclaration' ||
				!matches(/^(?:Block|Static)/u)(node.parent.parent.type) ||
				!matches(/^[\w$]+(?:\.[\w$]+)+$/u)(path) ||
				Array.isArrayEmpty(reads)
			) {
				return
			}
			const writes = Array.filter(within(context, node.parent.parent), part => isWrite(context, part, root))
			const required = needsAlias(context, node.parent, reads)
			if (
				Array.every(reads, identifier => {
					const read = identifier.parent.type === 'TSNonNullExpression' ? identifier.parent : identifier
					const functions = pipe(
						ancestors(read),
						Array.takeWhile(around => around !== node.parent.parent),
						Array.filter(isFunction)
					)
					return (
						!(required && Array.isArrayNonEmpty(functions)) &&
						// A callback not passed straight to a call may run after the property changes, so its alias is a snapshot, as is one read after a write.
						Array.every(functions, one => one.parent.type === 'CallExpression' && among(one.parent.arguments, one)) &&
						!Array.some(writes, write => write.range[0] >= node.parent.range[1] && write.range[1] <= read.range[0]) &&
						// A called alias is a detached method, which runs without `this`.
						!(read.parent.type === 'CallExpression' && read.parent.callee === read) &&
						read.parent.type !== 'TaggedTemplateExpression' &&
						variableOf(context, read, root) === variableOf(context, node, root)
					)
				})
			) {
				context.report({
					message: `Read ${path} where it is used; TypeScript narrows the property path just as it narrows the alias. Keep an alias that reads a getter or a changing value once on purpose, with a type annotation.`,
					node
				})
			}
		},
	'ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.type="Identifier"][init.type="MemberExpression"]':
		(node: ESTree.VariableDeclarator) => {
			const root = String.replace(nameOf(node.init), /\..*$/u, '')
			const definitions = variableOf(context, node, root)?.defs ?? []
			if (
				Array.isArrayNonEmpty(definitions) &&
				Array.every(definitions, definition => definition.type === 'Variable')
			) {
				context.report({message: `Export ${root} and read its property where it is used.`, node})
			}
		}
}))

export const noRenamedImport = rule([
	{
		// `default` and a string name such as 'module.exports' are the module system's names, not a second name.
		message: 'Export this under its own name.',
		selector: 'ExportSpecifier:not([exported.type="Literal"], [exported.name="default"])',
		when: node => node.type === 'ExportSpecifier' && textOf(node.local) !== textOf(node.exported)
	},
	{
		message: 'Import this under its own name.',
		selector: 'ImportSpecifier',
		when: (node, context) =>
			node.type === 'ImportSpecifier' &&
			textOf(node.imported) !== node.local.name &&
			Array.isArrayEmpty(variableOf(context, node.local, textOf(node.imported))?.defs ?? [])
	}
])

// `read.name` reads a property, which TypeScript infers without the return type.
function isPropertyRead(part: ESTree.Node) {
	if (part.parent?.type === 'MemberExpression') {
		return part.parent.object === part ? !isCallee(part.parent) : !part.parent.computed
	}
	return part.parent?.type === 'Property' && part.parent.key === part && !part.parent.shorthand
}

// TypeScript cannot infer a function that reaches itself, directly or through others.
function reaches(
	context: Context,
	node: ESTree.Node,
	targets: readonly ESTree.Node[],
	seen: readonly ESTree.Node[] = []
): boolean {
	const declared = Array.flatMap(within(context, node), part => {
		const own = Predicate.hasProperty(part.parent, 'id') && part.parent.id === part
		if (part.type !== 'Identifier' || isPropertyRead(part) || own) return []
		return pipe(
			variableOf(context, part)?.defs ?? [],
			Array.filter(definition => matches(/^(?:FunctionName|Variable)$/u)(definition.type)),
			Array.map(Struct.get('node'))
		)
	})
	const next = Array.filter(declared, one => !among(seen, one) && !inside(one, node))
	return (
		Array.some(declared, one => among(targets, one)) ||
		Array.some(next, one => reaches(context, one, targets, [...seen, node, ...next]))
	)
}

function wrapperBinding(holder: Slot) {
	const call = holder?.type === 'CallExpression' ? holder.parent : holder
	return call?.type === 'VariableDeclarator' ? call : undefined
}

export const noRedundantAnnotation = rule([
	{
		message: 'Drop the return type and let inference supply it; check a returned object with satisfies.',
		selector: ':function[body] > TSTypeAnnotation.returnType:not([typeAnnotation.type="TSTypePredicate"])',
		when: (node, context) => {
			if (Predicate.isNullish(node.parent) || !isFunction(node.parent)) return false
			const binding = bindingOf(node.parent) ?? wrapperBinding(node.parent.parent)
			const method = node.parent.parent.type === 'MethodDefinition' ? propertyName(node.parent.parent) : ''
			return !(
				// An exported function's return type is its public contract, which can widen what inference would narrow.
				isExported(context, binding) ||
				called(node.parent.parent) === 'Schema.suspend' ||
				reaches(context, node.parent, [node.parent, binding ?? node.parent]) ||
				(String.isNonEmpty(method) && String.includes(context.sourceCode.getText(node.parent), `this.${method}(`))
			)
		}
	},
	{
		message: 'Drop the state type; its initializer supplies it.',
		selector:
			'CallExpression[callee.object.name=/^(?:MutableRef|Ref|SubscriptionRef)$/][callee.property.name="make"][arguments.length=1] > TSTypeParameterInstantiation[params.length=1] > :matches(TSBooleanKeyword, TSNumberKeyword, TSStringKeyword)',
		when: (node, context) => {
			const call = node.parent?.parent
			const value = call?.type === 'CallExpression' ? call.arguments[0] : undefined
			const kind = context.sourceCode.getText(node)
			if (value?.type !== 'Literal') return false
			if (kind === 'string') return Predicate.isString(value.value)
			return kind === 'number' ? Predicate.isNumber(value.value) : Predicate.isBoolean(value.value)
		}
	},
	{
		message: 'Write Array.empty<T>(); its initializer supplies the collection type.',
		selector:
			'VariableDeclarator[init.type="ArrayExpression"][init.elements.length=0] > .id > TSTypeAnnotation:matches([typeAnnotation.type="TSArrayType"], [typeAnnotation.typeName.name="Array"])'
	}
])
