import {Array, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {
	ancestors,
	called,
	globalOf,
	importOf,
	isFunction,
	matches,
	nameOf,
	optionOf,
	readsOf,
	resolve,
	variableOf
} from '#lib/node.ts'
import {APP, rule, visitorOf, visitRule} from '#lib/rule.ts'
import {APP_FOLDER, ENTRY_POINT} from '#lib/side-effects.ts'

const SIDE_EFFECT = 'Move this initialization into the entry point so importing the module runs no work.'
// A discarded call has no purpose except its effect.
const DISCARDED =
	'ExpressionStatement > CallExpression, ExpressionStatement > :matches(ChainExpression, TSNonNullExpression, UnaryExpression[operator="void"]) > CallExpression, ExpressionStatement > UnaryExpression[operator="void"] > ChainExpression > CallExpression'

// A file named for its kind rather than its topic.
const GENERIC = '(?:common|constants|helpers|index|lib|types|utils)(?:\\.test|\\.d)?\\.[cm]?[jt]sx?$'

// What is wrong with a file at a path below its app's root; the first pattern that matches says it, and an empty message allows the file.
const LAYOUT = [
	[/^(?:(?:app|metro)\.config\.ts|fingerprint\.config\.js)$|^(?:\.expo|bin|dist|ios|node_modules)\//u, ''],
	[/^[^/]*$/u, "Keep the app's root to its configuration; code lives in src."],
	[
		/^src\/(?:(?:app|contracts|reads|server)(?:\.test)?\.ts|(?:iphone\/main|web\/(?:document|main))\.ts|targets\/(?:activities|share)\/expo-target\.config\.js)$/u,
		''
	],
	[
		/^src\/(?:iphone|web)\//u,
		'Keep only main.ts in src/iphone, and in src/web beside document.ts for a page with a design of its own: the runtime shell supplies sign-in, origin, session and router, and each screen has one web view and one iPhone view in its feature folder.'
	],
	[/^(?!src\/)/u, 'Keep code in src.'],
	[
		/^src\/[^/]+$/u,
		"Keep src to server.ts, app.ts, reads.ts and contracts.ts, the host entries and feature folders; each screen's web.ts and iphone.ts sit in its feature folder."
	],
	[
		/^src\/(?:client|common|components|helpers|hooks|lib|models|pages|routes|screens|server|services|shared|stores|types|utils)\//u,
		'Group by feature, not by layer: give each feature one folder directly under src.'
	],
	[/^src\/[^/]+\/.*\//u, 'Keep a feature folder flat: its files sit directly in it, with no folders of their own.'],
	[
		new RegExp(`^src/[^/]+/${GENERIC}`, 'u'),
		'Name this file for its topic; a feature holds contract, server, handlers, migrations, screen, web and iphone, and a few files named for what they do, each beside its test.'
	]
] as const

export const appLayout = visitRule(context => ({
	Program: node => {
		const path = String.replace(context.filename, new RegExp(`^.*/${APP_FOLDER}/`, 'u'), '')
		const problem = pipe(
			LAYOUT,
			Array.findFirst(entry => entry[0].test(path)),
			Option.map(Struct.get(1)),
			Option.filter(String.isNonEmpty)
		)
		if (path !== context.filename) Option.map(problem, message => context.report({message, node}))
	}
}))

export const topicFileName = rule([
	{
		// app-layout names an app's files; this names a package's and a tool's.
		files: new RegExp(`^(?!.*/${APP_FOLDER}/).*/${GENERIC}`, 'u'),
		message: 'Name this file for its topic, as in format.ts or keyed-lock.ts.',
		selector: 'Program'
	}
])

// The protocol a client is made with, through the const that may hold it.
function protocolOf(context: Context, client: ESTree.CallExpression) {
	const protocol = optionOf(context, client.arguments[1], 'protocol')
	return Predicate.isUndefined(protocol) ? protocol : resolve(context, protocol)
}

// Whether a read of a client is its type, or hands it to one of the shell's own calls.
function asksShell(read: ESTree.Node) {
	return (
		matches(/^TS(?:QualifiedName|TypeQuery|TypeReference)$/u)(read.parent?.type ?? '') ||
		(read.parent?.type === 'CallExpression' &&
			read.parent.arguments[0] === read &&
			matches(/\.(?:ask|connect|stream|write)$/u)(nameOf(read.parent.callee)))
	)
}

export const featureRpc = rule([
	{
		files: new RegExp(`/${APP_FOLDER}/src/(?![^/]+/contract\\.ts$)`, 'u'),
		message:
			'Define RPCs and their groups in the owning feature’s contract.ts. Compose feature groups at the app root.',
		selector: 'CallExpression[callee.object.name=/^Rpc(?:Group)?$/][callee.property.name="make"]'
	},
	{
		files: APP,
		message: 'Assign RpcGroup.make(...) to a const, retaining its middleware. This subclass adds no behavior.',
		selector: ':matches(ClassDeclaration, ClassExpression)[body.body.length=0] > .superClass',
		when: (node, context) => matches(/^RpcGroup\.make\b/u)(nameOf(resolve(context, node)))
	},
	{
		message:
			'Reach the server only through the shell whose protocol this client uses, as in shell.ask(Client, call => …), shell.write or shell.stream: they check the account, and know an outage from a refusal.',
		selector: 'ClassDeclaration[superClass.type="CallExpression"]',
		when: (node, context) =>
			node.type === 'ClassDeclaration' &&
			node.superClass?.type === 'CallExpression' &&
			called(node.superClass) === 'AtomRpc.Service' &&
			matches(/\.protocol$/u)(nameOf(protocolOf(context, node.superClass))) &&
			Array.some(readsOf(variableOf(context, node.parent, nameOf(node.id))), read => !asksShell(read))
	}
])

export const noBarrelModule = rule([
	{
		message: 'Import from the module that defines each name; never re-export a whole module.',
		selector: 'ExportAllDeclaration'
	},
	{
		message: 'Import from the module that defines this name; never re-export it.',
		selector: 'ExportNamedDeclaration[source.type="Literal"]'
	},
	{
		message: 'Import this name from its defining module; remove the indirect export.',
		selector: 'ExportNamedDeclaration[source=null] > ExportSpecifier > .local',
		when: (node, context) => Predicate.isNotUndefined(importOf(context, node))
	},
	{
		// The only files that may have a default export; one that also reads the import, as to check it, keeps it.
		files: /\.config\.ts$/u,
		message: 'Import this name from its defining module; remove the indirect export.',
		selector: 'ExportDefaultDeclaration > Identifier.declaration',
		when: (node, context) =>
			Predicate.isNotUndefined(importOf(context, node)) && variableOf(context, node)?.references.length === 1
	}
])

// A directive is its whole first word: `oxlint-disablement` is prose.
const DIRECTIVE = matches(
	/^\s*(?:(?:eslint|oxlint)-(?:disable|enable)(?:-next-line|-line)?|fallow-ignore(?:-next-line|-file)?|@effect-diagnostics(?:-next-line)?)(?:\s|$)/u
)
// The one disable: the next line only, exactly one rule, and a reason of several words that is no stock excuse; review still checks the reason against the code.
const JUSTIFIED = matches(
	/^ oxlint-disable-next-line [^\s,]+ -- (?!(?:(?:this is |an? |the )*(?:edge case|false positive|special case|known issue|workaround|intentional|temporary|test only|by design|for now|trust me|not applicable|legacy code|because reasons)|(?:todo|fixme)\b.*)[.! ]*$)(?=\S).*\p{L}.*\s.*\p{L}/iu
)

export const noDisableComment = visitRule(context => ({
	Program: () => {
		for (const comment of context.sourceCode.getAllComments()) {
			if (DIRECTIVE(comment.value) && !(comment.type === 'Line' && JUSTIFIED(comment.value))) {
				context.report({
					message:
						'Change the code so the check passes; for a real edge case write `// oxlint-disable-next-line <rule> -- <why>`, naming one rule and the specific invariant that makes the exception safe.',
					node: comment
				})
			}
		}
	}
}))

// Static blocks and immediately invoked functions run as their module loads; instance fields and callbacks run later.
function runsOnImport(node: ESTree.Node) {
	return Array.every([node, ...ancestors(node)], part => {
		if (part.parent?.type === 'PropertyDefinition') return part.parent.static || part.parent.value !== part
		const invoked = part.parent?.type === 'CallExpression' && part.parent.callee === part
		return !isFunction(part) || (invoked && !part.generator)
	})
}

// The sources whose loading may start no work: every one but the entry points, which exist to start it.
const LOADED = new RegExp(
	`^(?!.*(?:\\.test\\.ts|/(?:${ENTRY_POINT}))$).*/(?:(?:apps|packages|tools)/[^/]+|tools/create/app/template)/src/`,
	'u'
)
// The style sheets a module loads with itself, and the native setup.
const ALLOWED = [
	[new RegExp(`/${APP_FOLDER}/src/[^/]+/web\\.ts$`, 'u'), /^\.\/layout\.css$/u],
	[new RegExp(`/${APP_FOLDER}/src/`, 'u'), /^@deslop\/components\/web\/[\w-]+\.css$/u],
	[/\/packages\/components\/src\/web\//u, /^\.\/[\w-]+\.css$/u],
	[/\/packages\/components\/src\/native\/app\.ts$/u, /^react-native\/setup-env$/u]
] as const

export const noImportSideEffects = rule([
	{
		files: LOADED,
		message: SIDE_EFFECT,
		selector: ':matches(AssignmentExpression, ImportExpression, UnaryExpression[operator="delete"], UpdateExpression)',
		when: runsOnImport
	},
	{files: LOADED, message: SIDE_EFFECT, selector: DISCARDED, when: runsOnImport},
	{
		files: LOADED,
		message: SIDE_EFFECT,
		selector: `:matches(NewExpression, CallExpression:not(${DISCARDED}))`,
		when: (node, context) =>
			matches(
				/^(?:addEventListener|fetch|requestAnimationFrame|requestIdleCallback|set(?:Immediate|Interval|Timeout)|BroadcastChannel|EventSource|SharedWorker|WebSocket|Worker)$/u
			)(globalOf(context, node)) && runsOnImport(node)
	},
	{
		files: LOADED,
		message: SIDE_EFFECT,
		// Oxlint rejects other bare imports, so what is left is a style sheet, or an exception whose comment must still agree with this.
		selector: 'ImportDeclaration[importKind="value"][specifiers.length=0]',
		when: (node, context) => {
			const source = node.type === 'ImportDeclaration' ? node.source.value : ''
			return (
				(String.endsWith(source, '.css') ||
					Array.some(context.sourceCode.getCommentsBefore(node), comment =>
						String.includes(comment.value, 'oxlint-disable-next-line import/no-unassigned-import')
					)) &&
				!Array.some(ALLOWED, entry => entry[0].test(context.filename) && entry[1].test(source))
			)
		}
	}
])

// ESLint's no-restricted-syntax, which Oxlint lacks: each option reports the nodes its selector matches with its message.
export const noRestrictedSyntax = defineRule({
	create: context =>
		pipe(
			context.options,
			// oxlint-disable-next-line effecttsgo/schema-sync -- Oxlint requires the visitor synchronously, and only the preset's own tables reach these options.
			Schema.decodeUnknownSync(Schema.Array(Schema.Struct({message: Schema.String, selector: Schema.String}))),
			findings => visitorOf(context, findings)
		),
	meta: {schema: {type: 'array'}, type: 'problem'}
})
