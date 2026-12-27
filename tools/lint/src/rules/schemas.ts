import {Array, Option, Predicate, String, pipe} from 'effect'
import type {Record} from 'effect'

import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {
	among,
	ancestors,
	called,
	importOf,
	inside,
	lastOf,
	matches,
	nameOf,
	optionOf,
	pipeline,
	propertyName,
	readsOf,
	resolve,
	rootOf,
	variableOf
} from '#lib/node.ts'
import type {Slot} from '#lib/node.ts'
import {rule, visitRule} from '#lib/rule.ts'

const CHOICE =
	'Declare this choice once as a named schema: Schema.Literals for fixed values, Schema.TaggedUnion with _tag for shapes, or Schema.Union to extend existing schemas; use its paired type (typeof Choice.Type).'
const OPERATION = /^Schema\.(?:(?:decode|encode)(?:Unknown)?(?:Effect|Exit|Option|Promise|Result|Sync)|asserts|is)$/u
// A base and the refinement of it that Effect ships as one schema.
const SHIPPED: Record.ReadonlyRecord<string, string> = {
	'Schema.Int Schema.isGreaterThanOrEqualTo(0)': 'Natural',
	'Schema.Number Schema.isInt()': 'Int',
	'Schema.String Schema.isMinLength(1)': 'NonEmptyString',
	'Schema.String Schema.isNonEmpty()': 'NonEmptyString',
	'Schema.String Schema.isTrimmed()': 'Trimmed'
}
// Each of these takes nothing numeric but its delay; a schedule's growth factor comes after its base delay.
const DELAY =
	/^(?:Effect\.(?:delay|sleep|timeout|timeoutOption)|Schedule\.(?:during|duration|exponential|fibonacci|fixed|spaced|windowed)|Stream\.(?:debounce|tick)|TestClock\.adjust)$/u
const STRUCTURAL =
	'or keep it structural with `// oxlint-disable-next-line @deslop/lint/schema-class -- <why it must stay a plain record>`'
// Schema members that return a schema: not an operation, a filter, or a derivation for another module.
const BUILDER =
	/^(?:Schema\.(?!(?:(?:decode|encode)(?:Unknown)?(?:Effect|Exit|Option|Promise|Result|Sync)|asserts|is|is[A-Z]\w*|make(?:Filter(?:Group)?|Is[A-Z]\w*)|to(?!(?:Type|Encoded|TaggedUnion|Codec[A-Z]\w*)\b)[A-Z]\w*)\b)\w+|UiSchema\.TaggedEnum|AsyncResult\.Schema)(?<methods>(?:\.\w+)*)$/u
// A type that spells a schema's own out, such as `Schema.Schema<Row>`.
const SCHEMA_TYPE = '> TSTypeReference[typeName.left.name="Schema"][typeName.right.name="Schema"]'
// Methods every schema has that return another schema.
const METHODS = /^(?:\.(?:annotate|annotateKey|check|mapElements|mapFields|mapMembers|pipe|rebuild))*$/u

// What a type's name stands in where it is used as a type, or exported in a list.
const TYPE_USE = /^(?:ExportSpecifier|TS(?:ClassImplements|InterfaceHeritage|TypeReference))$/u
const ABSENT =
	'Type an absent value as Option.Option<A>. `?:` marks only a key a caller may omit from a parameter’s options object (inline, or a type named …Options); `?:`, `undefined` and `null` describe JSON only in a type named …Encoded, the encoded side of a schema.'
// Each schema whose decoded value can be missing, alone or around another, and the Option schema with the same encoded side.
const OPTION_SCHEMAS: Record.ReadonlyRecord<string, string> = {
	NullOr: 'OptionFromNullOr',
	NullishOr: 'OptionFromNullishOr',
	UndefinedOr: 'OptionFromUndefinedOr',
	optional: 'OptionFromOptional',
	'optional NullOr': 'OptionFromOptionalNullOr',
	'optional NullishOr': 'OptionFromOptionalNullOr',
	'optional UndefinedOr': 'OptionFromOptional',
	optionalKey: 'OptionFromOptionalKey',
	'optionalKey NullishOr': 'OptionFromOptionalNullOr',
	'optionalKey UndefinedOr': 'OptionFromOptional'
}
const ABSENT_CALL =
	'CallExpression[callee.object.name="Schema"][callee.property.name=/^(?:NullOr|NullishOr|UndefinedOr|optional|optionalKey)$/]'
// A shape another program defines, or the encoded side of a schema, whose keys and nulls are the JSON shape.
const FOREIGN =
	'[declare=true], [declare=true] *, :matches(TSTypeAliasDeclaration, TSInterfaceDeclaration)[id.name=/Encoded$/] *'
const OPTIONAL =
	':matches(Identifier, PropertyDefinition, TSMethodSignature, TSNamedTupleMember, TSPropertySignature)[optional=true]'
// An options object's keys, which a caller may leave out: a parameter's inline type, or a type named …Options.
const OPTIONS_KEY =
	':matches(TSTypeAliasDeclaration[id.name=/Options$/] > TSTypeLiteral, TSTypeAliasDeclaration[id.name=/Options$/] > TSIntersectionType > TSTypeLiteral, .params > TSTypeAnnotation > TSTypeLiteral, .params > TSTypeAnnotation > TSIntersectionType > TSTypeLiteral, AssignmentPattern.params > Identifier > TSTypeAnnotation > TSTypeLiteral, AssignmentPattern.params > Identifier > TSTypeAnnotation > TSIntersectionType > TSTypeLiteral) > TSPropertySignature'

function absent(node: ESTree.Node) {
	return String.slice(called(node), 'Schema.'.length)
}

export const absenceIsOption = rule([
	{
		message: node => {
			const inner = node.type === 'CallExpression' ? absent(node.arguments[0] ?? node) : ''
			const nested = OPTION_SCHEMAS[`${absent(node)} ${inner}`]
			if (Predicate.isUndefined(nested) && Predicate.isNotUndefined(OPTION_SCHEMAS[inner])) {
				return `Decode it with Schema.${OPTION_SCHEMAS[inner]}(…) inside the key, so the decoded value is an Option.`
			}
			return `Decode it with Schema.${nested ?? OPTION_SCHEMAS[absent(node)]}(…), so the decoded value is an Option.`
		},
		selector: `${ABSENT_CALL}:not(${ABSENT_CALL} > *)`
	},
	{
		files: /(?<!\.d\.ts)$/u,
		message: ABSENT,
		selector: `:matches(TSNullKeyword, TSOptionalType, TSUndefinedKeyword, TSMappedType[optional=true], TSMappedType[optional="+"], TSQualifiedName[left.name="Schema"][right.name=/^(?:Null|Undefined)$/], TSTypeReference[typeName.name="Absent"]):not(${FOREIGN}, ${OPTIONAL} > *, ${OPTIONAL} > TSTypeAnnotation > *, ${OPTIONAL} > TSTypeAnnotation > TSUnionType > *)`
	},
	{
		files: /(?<!\.d\.ts)$/u,
		message: node =>
			Predicate.hasProperty(node, 'typeAnnotation') &&
			Predicate.hasProperty(node.typeAnnotation, 'typeAnnotation') &&
			Predicate.isTagged(node.typeAnnotation.typeAnnotation, 'TSBooleanKeyword')
				? 'Make the flag a required boolean; `?:` marks only a key a caller may omit from a parameter’s options object.'
				: ABSENT,
		selector: `${OPTIONAL}:not(${FOREIGN}, ${OPTIONS_KEY})`
	}
])

function fixedChoice(node: ESTree.Node) {
	if (node.type !== 'TSUnionType') return false
	const members = Array.filter(node.types, member => !matches(/^TS(?:Null|Undefined|Void)Keyword$/u)(member.type))
	return (
		members.length > 1 &&
		(Array.some(members, member => member.type === 'TSLiteralType') ||
			Array.every(members, member => member.type === 'TSTypeLiteral'))
	)
}

// `typeof VALUE` read by index or key; a schema's own members, as in `typeof Note.Type`, describe its type.
function valueQuery(node: ESTree.TSType): boolean {
	if (node.type === 'TSParenthesizedType') return valueQuery(node.typeAnnotation)
	if (node.type === 'TSIndexedAccessType') return valueQuery(node.objectType)
	return (
		node.type === 'TSTypeQuery' &&
		!(
			node.exprName.type === 'TSQualifiedName' &&
			matches(/^(?:Encoded|Type|cases|fields|literals|members)$/u)(node.exprName.right.name)
		)
	)
}

export const choicesAreSchemas = rule([
	{
		message: 'Match tags with the schema match method or Match.tag, not a hand-written _tag pattern.',
		selector:
			'CallExpression[callee.object.name="Match"][callee.property.name="when"]:has(> ObjectExpression:has(> :matches([key.name="_tag"], [key.value="_tag"])))'
	},
	{
		message:
			'Build tagged values with the schema case constructor (Union.cases.Tag.make), a tagged class constructor, or the machine event protocol.',
		selector: 'ObjectExpression:has(> :matches([key.name="_tag"], [key.value="_tag"]))',
		when: node =>
			!matches(/^(?:Match\.when|(?:Schema|Model)\.(?:Struct|Class|Error|Tagged(?:Class|Error|Struct)))$/u)(
				called(node.parent)
			)
	},
	{
		message: CHOICE,
		selector: 'TSUnionType',
		when: node => fixedChoice(node) && !Array.some(ancestors(node), fixedChoice)
	},
	{
		message: CHOICE,
		selector: 'TSIndexedAccessType:not(TSIndexedAccessType > .objectType)',
		when: node => node.type === 'TSIndexedAccessType' && valueQuery(node)
	},
	{
		message: CHOICE,
		selector: 'TSTypeOperator[operator="keyof"]:not(TSIndexedAccessType > .objectType)',
		when: node => node.type === 'TSTypeOperator' && valueQuery(node.typeAnnotation)
	}
])

// The schema inside single-argument wrappers, such as Schema.Array, Schema.OptionFromNullOr or Model.FieldOption, by its name.
function innermost(node: ESTree.Node): string {
	const inner = node.type === 'CallExpression' && node.arguments.length === 1 ? node.arguments[0] : undefined
	if (Predicate.isNotUndefined(inner) && matches(/^(?:Schema|Model)\.\w+$/u)(called(node))) return innermost(inner)
	return node.type === 'MemberExpression' ? nameOf(node) : ''
}

export const typedId = rule([
	{
		message:
			"An id names one kind of thing: brand it, as in `Schema.String.pipe(Schema.brand('NoteId'))`, or make it a literal union with `Schema.Literals([...])`.",
		selector:
			'ObjectExpression > Property[key.name=/^(?:ids?|[a-z][A-Za-z0-9]*Ids?)$/] > .value:not(:matches(VariableDeclarator, ClassDeclaration)[id.name=/^Legacy/] *)',
		when: node => matches(/^Schema\.(?:NonEmptyString|String|Trimmed)$/u)(innermost(node))
	}
])

export const tagChoice = rule([
	{
		message:
			"Test one tag with Predicate.isTagged(value, 'Tag'), and decide between several with an exhaustive Match.valueTags or Match.tagsExhaustive.",
		selector: 'BinaryExpression[operator=/^[!=]==?$/]',
		when: node =>
			node.type === 'BinaryExpression' &&
			Array.some(
				[
					[node.left, node.right],
					[node.right, node.left]
				] as const,
				sides => matches(/\._tag$/u)(nameOf(sides[0])) && sides[1].type === 'Literal'
			)
	}
])

// A failure schema named by an options object's own `error`, through the consts that hold them.
function failsWith(context: Context, options: Slot, schema: string) {
	const error = optionOf(context, options, 'error')
	return Predicate.isNotUndefined(error) && nameOf(resolve(context, error)) === schema
}

export const typedRpcReadFailure = rule([
	{
		message: 'Use the typed RPC read failure schema here; preserve domain, AuthError and client failures.',
		selector: 'CallExpression[callee.object.name="AsyncResult"][callee.property.name="Schema"]',
		when: (node, context) => node.type === 'CallExpression' && failsWith(context, node.arguments[0], 'Schema.Unknown')
	}
])

export const typedCommandFailure = rule([
	{
		message: 'Keep the tagged command failure in its error schema; choose its display text in the feature.',
		selector: 'CallExpression[callee.callee.object.name="Command"][callee.callee.property.name="Service"]',
		when: (node, context) => node.type === 'CallExpression' && failsWith(context, node.arguments[1], 'Schema.String')
	}
])

// An options object passed straight to a call, such as a router's `{validateSearch: Schema.decodeUnknownEffect(Search)}`, hands the operation to its consumer; an `Object` helper only keeps it.
export const noStoredSchemaOperation = rule([
	{
		message: 'Inline this Schema operation at its consumption site; never store compiled operations.',
		selector:
			'CallExpression[callee.object.name="Schema"]:matches(VariableDeclarator > *, PropertyDefinition > *, ArrayExpression > *, AssignmentExpression > .right, Property > .value):not(:matches(CallExpression, NewExpression):not([callee.object.name="Object"]) > ObjectExpression > Property > *)',
		when: (node, context) =>
			OPERATION.test(called(node)) && (!matches(/Sync$/u)(called(node)) || matches(/\.test\.ts$/u)(context.filename))
	}
])

export const noUnvalidatedJsonDecode = rule([
	{
		message: 'Replace Schema.Unknown with the protocol Schema at this JSON boundary.',
		selector: 'CallExpression',
		when: (node, context) => {
			const schema = node.type === 'CallExpression' ? node.arguments[0] : undefined
			if (node.type !== 'CallExpression' || Predicate.isUndefined(schema)) return false
			const read = resolve(context, schema)
			const decoder = nameOf(resolve(context, node.callee))
			const json =
				matches(/^Schema\.decode/u)(decoder) &&
				called(read) === 'Schema.fromJsonString' &&
				read.type === 'CallExpression'
					? read.arguments[0]
					: undefined
			const body = matches(/^Http(?:ClientResponse|IncomingMessage|ServerRequest)\.schemaBodyJson$/u)(decoder)
				? read
				: json
			return Predicate.isNotUndefined(body) && nameOf(resolve(context, body)) === 'Schema.Unknown'
		}
	}
])

const DECODES = matches(
	/(?:^|\.)(?:Trim|decode|decodeTo|encodeKeys|encodeTo|fromJsonString|withDecodingDefault\w*|[A-Z]\w*From[A-Z]\w*)$/u
)

// Whether a schema's decoded value still differs from what a caller sends after these steps, by the names it is built with; taking one side of it ends that.
function decodes(context: Context, applied: readonly ESTree.Node[]): boolean {
	return pipe(
		applied,
		Array.reverse,
		Array.takeWhile(step => !matches(/^Schema\.to(?:Encoded|Type)$/u)(nameOf(step))),
		Array.map(step => resolve(context, step)),
		Array.some(schema => {
			const piped = pipeline(schema)
			if (Array.isArrayNonEmpty(piped)) return decodes(context, piped)
			if (DECODES(nameOf(schema))) return true
			if (schema.type !== 'CallExpression' || schema.callee.type !== 'MemberExpression') return false
			if (matches(/^Schema\.optionalKey$/u)(nameOf(schema))) return decodes(context, schema.arguments)
			return (
				matches(/^(?:annotate|annotateKey|check)$/u)(propertyName(schema.callee)) &&
				decodes(context, [schema.callee.object])
			)
		})
	)
}

export const encodedDescription = rule([
	{
		message:
			'Describe what a caller sends with Schema.annotateEncoded({description: …}): a JSON Schema is made from the encoded side, so the models and agents that read it never see this one.',
		selector:
			'CallExpression[callee.property.name=/^annotate(?:Key)?$/]:has(> ObjectExpression:has(> Property[key.name=/^(?:description|examples|title)$/]))',
		when: (node, context) =>
			node.type === 'CallExpression' &&
			node.callee.type === 'MemberExpression' &&
			decodes(
				context,
				matches(/^Schema\.annotate(?:Key)?$/u)(called(node))
					? Array.takeWhile(pipeline(node.parent), step => step !== node)
					: [node.callee.object]
			)
	}
])

function shipped(node: ESTree.Node, context: Context) {
	if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return undefined
	const piped = pipeline(node.parent)
	const [subject] = piped.length === 2 && piped[1] === node ? piped : []
	const base = nameOf(node.callee) === 'Schema.check' ? subject : node.callee.object
	return pipe(
		node.arguments,
		Array.map(filter => SHIPPED[`${nameOf(base)} ${context.sourceCode.getText(filter)}`]),
		Array.findFirst(Predicate.isNotUndefined),
		Option.getOrUndefined
	)
}

export const noReinventedSchema = rule([
	{
		message: (node, context) =>
			`Replace this base and its matching refinement with Schema.${shipped(node, context)}, keeping every other check.`,
		selector: 'CallExpression[callee.property.name="check"]',
		when: (node, context) => Predicate.isNotUndefined(shipped(node, context))
	}
])

function numeric(context: Context, node: ESTree.Node): boolean {
	const value = resolve(context, node)
	if (value.type === 'UnaryExpression') return value.operator === '-' && numeric(context, value.argument)
	if (value.type === 'BinaryExpression') return numeric(context, value.left) && numeric(context, value.right)
	return value.type === 'Literal' && Predicate.isNumber(value.value)
}

export const timeAsDateTime = visitRule(context => ({
	CallExpression: node => {
		const name = nameOf(node.callee)
		const growing = matches(/^Schedule\.(?:exponential|fibonacci)$/u)(name)
		const delays = DELAY.test(name) ? node.arguments : []
		const named = matches(/^(?:Effect|Schedule|Stream)\./u)(name)
			? Array.map(node.arguments, argument => optionOf(context, argument, 'duration'))
			: []
		for (const delay of Array.filter(
			[...(growing ? Array.take(delays, 1) : delays), ...named],
			Predicate.isNotUndefined
		)) {
			// effecttsgo/effect-sleep-zero-to-yield-now owns `Effect.sleep(0)`.
			if (numeric(context, delay) && !(name === 'Effect.sleep' && context.sourceCode.getText(delay) === '0')) {
				context.report({
					message:
						'A delay is a Duration: write it with a Duration constructor such as Duration.seconds(5), never as milliseconds.',
					node: delay
				})
			}
		}
	},
	// The Effect compiler's global-date diagnostic owns Date.now() and new Date().
	'MemberExpression:matches([property.name=/^currentTimeMillis(?:Unsafe)?$/], [object.name="Date"]:not([property.name="now"]))':
		(node: ESTree.Node) => {
			if (
				nameOf(node) === 'Clock.currentTimeMillis' &&
				Array.some(
					context.sourceCode.ast.body,
					statement => statement.type === 'ImportDeclaration' && statement.source.value === 'effect/sql'
				)
			) {
				return
			}
			context.report({
				message:
					'An instant is a DateTime: read it with DateTime.now, build a fixed one with DateTime.makeUnsafe, a parsed one with DateTime.make, and time a step with Effect.timed, which gives a Duration. Only a module that binds it into SQL may read Clock.currentTimeMillis.',
				node
			})
		},
	'ObjectExpression > Property[key.name=/(?:[a-z]At|^since|^until|^expires|^deadline)$/] > .value': (
		node: ESTree.Node
	) => {
		if (!matches(/^Schema\.(?:Finite|Int|Natural|NonNegativeInt|Number|PositiveInt)$/u)(innermost(node))) return
		context.report({
			message:
				'An instant decodes to a DateTime: use Schema.DateTimeUtcFromMillis, which still encodes to the stored int.',
			node
		})
	}
}))

export const noFloatingDerivedType = rule([
	{
		message:
			"Import the library's exported type, else write ReturnType<typeof f> in the signature that needs it, or pass the value straight to the call that types it.",
		selector: 'TSTypeAliasDeclaration:not(ExportNamedDeclaration > *)',
		when: (node, context) =>
			node.type === 'TSTypeAliasDeclaration' &&
			matches(/^(?:[\w.]+<(?:[\w.]+, )*)*(?:Awaited|ConstructorParameters|InstanceType|Parameters|ReturnType)</u)(
				context.sourceCode.getText(node.typeAnnotation)
			) &&
			!Array.some(
				variableOf(context, node.id)?.references ?? [],
				reference => reference.identifier.parent.type === 'ExportSpecifier'
			)
	}
])

// The record a named schema is underneath its annotations, checks and brands: its Schema.Struct, or the mapFields over another schema.
function recordBase(node: Slot): string {
	const [subject, ...applied] = pipeline(node)
	if (Predicate.isNotUndefined(subject)) {
		return Array.every(applied, step => matches(/^Schema\.(?:annotate|annotateKey|brand|check)$/u)(called(step)))
			? recordBase(subject)
			: ''
	}
	if (node?.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return ''
	if (matches(/^(?:annotate|annotateKey|check)$/u)(propertyName(node.callee))) return recordBase(node.callee.object)
	return nameOf(node.callee) === 'Schema.Struct' ? 'Struct' : propertyName(node.callee)
}

function classFor(name: string) {
	return `class ${name} extends Schema.Class<${name}, {readonly brand: unique symbol}>('<scope>/${name}')({...}) {}`
}

function boundaryRecord(read: ESTree.Node) {
	if (read.parent?.type !== 'Property' || read.parent.value !== read) return false
	const owner = called(read.parent.parent.parent)
	const key = nameOf(read.parent.key)
	return (
		(matches(/^SqlSchema\./u)(owner) && matches(/^(?:Request|Result)$/u)(key)) ||
		(owner === 'Tool.make' && key === 'success') ||
		(owner === 'ask' && key === 'schema')
	)
}

export const schemaClass = visitRule(context => ({
	':matches(Program, ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator[id.name=/^[A-Z]/]': (
		node: ESTree.VariableDeclarator
	) => {
		const base = recordBase(node.init)
		const name = nameOf(node.id)
		if (base === 'mapFields') {
			context.report({
				message: `\`${name}\` maps another schema's fields into an unbranded Struct; declare \`${classFor(name)}\` over the mapped fields, ${STRUCTURAL}.`,
				node
			})
		}
		if (base !== 'Struct') return
		// Across modules only the schema name travels with a SQL result, request or wire record.
		if (matches(/(?:Wire|Row|Columns|SqlParams)$/u)(name)) return
		if (matches(/Model$/u)(name) && matches(/\/screen\.ts$/u)(context.filename)) return
		if (Array.some(readsOf(variableOf(context, node.id)), boundaryRecord)) return
		context.report({
			message: `Declare \`${classFor(name)}\` for this named record, ${STRUCTURAL}. An inline Schema.Struct stays structural.`,
			node
		})
	},
	'ClassDeclaration > CallExpression.superClass': (node: ESTree.CallExpression) => {
		if (called(node) !== 'Schema.Opaque' || recordBase(node.arguments[0]) !== 'Struct') return
		context.report({
			message:
				'Declare a Schema.Class instead of Schema.Opaque over Schema.Struct; values decode to the branded class.',
			node
		})
	}
}))

// A name another module exports, or a member of one: `Title` or `Model.json`, but no call such as `Tool.make(…)`.
function isImportedSchema(context: Context, node: ESTree.Node) {
	return (
		matches(/^[A-Z][\w.]*$/u)(context.sourceCode.getText(node)) &&
		Predicate.isNotUndefined(importOf(context, rootOf(node) ?? node))
	)
}

// A schema this file defines: a schema constructor, a combinator over one, or a schema method on a schema this module defines or imports.
export function definesSchema(context: Context, init: ESTree.Node): boolean {
	const node = resolve(context, init)
	const [subject, ...applied] = pipeline(node)
	const built = Array.isArrayNonEmpty(applied) && Array.every(applied, step => BUILDER.test(nameOf(step)))
	if (Predicate.isNotUndefined(subject)) return built || definesSchema(context, subject)
	const found = pipe(
		String.match(nameOf(node), BUILDER),
		Option.map(match => METHODS.test(match.groups?.['methods'] ?? '')),
		Option.getOrUndefined
	)
	if (Predicate.isNotUndefined(found)) return found
	if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return false
	if (!METHODS.test(`.${propertyName(node.callee)}`)) return false
	return isImportedSchema(context, node.callee.object) || definesSchema(context, node.callee.object)
}

function declarationOf(statement: Slot) {
	return statement?.type === 'ExportNamedDeclaration' ? statement.declaration : statement
}

function isTypeOf(node: Slot, name: string) {
	return (node?.type === 'TSTypeAliasDeclaration' || node?.type === 'TSInterfaceDeclaration') && node.id.name === name
}

// Whether a value is built from itself, directly or through the values built from it.
function isCyclic(
	context: Context,
	value: ESTree.VariableDeclarator,
	from: readonly ESTree.VariableDeclarator[] = [value],
	seen: readonly ESTree.Node[] = []
): boolean {
	const users = pipe(
		from,
		Array.flatMap(declared => context.sourceCode.scopeManager.getDeclaredVariables(declared)),
		Array.flatMap(readsOf),
		Array.flatMap(read =>
			pipe(
				ancestors(read),
				Array.filter(around => around.type === 'VariableDeclarator'),
				Array.filter(around => Predicate.isNotNull(around.init) && inside(read, around.init))
			)
		),
		Array.dedupeWith((left, right) => left === right),
		Array.filter(user => !among(seen, user))
	)
	return among(users, value) || (Array.isArrayNonEmpty(users) && isCyclic(context, value, users, [...seen, ...users]))
}

function checkSchemaType(context: Context, variable: ESTree.VariableDeclarator, type: ESTree.Node) {
	const name = nameOf(variable.id)
	const statement = variable.parent.parent?.type === 'ExportNamedDeclaration' ? variable.parent.parent : variable.parent
	const placed = type === declarationOf(lastOf(Array.takeWhile(context.sourceCode.ast.body, one => one !== statement)))
	// The type of a recursive schema is written by hand: the compiler refuses the inferred one as circular.
	if (isCyclic(context, variable)) {
		if (Predicate.isNotNullish(variable.id.typeAnnotation)) {
			context.report({message: 'Annotate the Schema.suspend thunk, not the recursive Schema.', node: variable})
		}
		if (!placed) {
			context.report({message: `Write \`type ${name}\` immediately before its Schema.`, node: variable})
		}
		return
	}
	if (
		!placed ||
		type.type !== 'TSTypeAliasDeclaration' ||
		context.sourceCode.getText(type.typeAnnotation) !== `typeof ${name}.Type`
	) {
		context.report({
			message: `Infer this type from its Schema: \`type ${name} = typeof ${name}.Type\` immediately before it, in place of any other \`${name}\` type.`,
			node: variable
		})
	}
}

// A schema needs a type of its name only where one is used, and fallow reports an unused one; a type that exists is the schema's own.
export const schemaTypePair = visitRule(context => ({
	':matches(Program, ExportNamedDeclaration) > VariableDeclaration > VariableDeclarator:first-child[id.name=/^[A-Z]/]':
		(variable: ESTree.VariableDeclarator) => {
			const name = nameOf(variable.id)
			const type = pipe(
				context.sourceCode.ast.body,
				Array.map(declarationOf),
				Array.findFirst(one => isTypeOf(one, name)),
				Option.getOrUndefined
			)
			// The compiler counts a schema's use as its type's too, and fallow sees exports alone.
			if (
				type?.parent?.type === 'Program' &&
				!Array.some(readsOf(variableOf(context, variable.id)), read => TYPE_USE.test(read.parent.type))
			) {
				context.report({message: 'Remove this type: nothing names it.', node: type})
				return
			}
			if (Predicate.isNull(variable.init) || Predicate.isNullish(type) || !definesSchema(context, variable.init)) {
				return
			}
			checkSchemaType(context, variable, type)
		},
	[`VariableDeclarator > TSSatisfiesExpression ${SCHEMA_TYPE}, VariableDeclarator > Identifier > TSTypeAnnotation ${SCHEMA_TYPE}`]:
		(node: ESTree.Node) => context.report({message: 'Infer this schema instead of restating Schema.Schema.', node})
}))
