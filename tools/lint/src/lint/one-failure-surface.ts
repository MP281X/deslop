import {Array, Option, Predicate, String} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {optionKeys, propertyKey, resolveBinding} from '#lib/ast.ts'
import {isImportBinding} from '#lib/imports.ts'

const FEEDBACK = '@deslop/components/web/feedback'

// The names a surface titles itself by: a dialog's label or title, or the state that opens one.
const TITLE_KEYS = ['label', 'title'] as const

// The primitives the examples import, as their modules declare them.
const DECLARATIONS = `declare module '@deslop/components/components' {
	export const ACTION_FAILED: string
	export function failureAlert(options: {cause: string; dismiss: () => void; title: string}): object
}
declare module '@deslop/components/sections' {
	export const STATE_SYMBOLS: {readonly failed: string}
}
declare module '@deslop/components/web/components' {
	export function failureToast(h: object, alert: object): object
}
declare module '@deslop/components/web/feedback' {
	export function Notice(h: object, options: {action?: object; text: string; tone?: string}): object
	export function Toast(h: object, options: {text: string; tone?: string}): object
	export function Dialog(h: object, options: {actions: object; dismiss: () => void; label: string; open: boolean; title?: string}): object
	export function Empty(h: object, options: {cause?: string; symbol: string; title: string}): object
}`

// What the rule says wherever an app draws a failed write some other way.
const MESSAGE =
	"Draw a failed write as failureToast(h, failureAlert({title, cause, dismiss, retry})) from @deslop/components, the web's side of the iPhone's alert: one surface for every app."

// A failure's title, as every surface words one: "Couldn’t delete FR 206", with either apostrophe.
const FAILURE_TITLE = /^Couldn[’']t /u

// A member read off a const object, such as `WORDS.failed`, as the value it names.
function memberValue(context: Context, node: ESTree.MemberExpression) {
	const object = resolveBinding(context, node.object)
	if (object.type !== 'ObjectExpression' || node.computed || node.property.type !== 'Identifier') return Option.none()
	const name = node.property.name
	return Array.findFirst(object.properties, property =>
		property.type === 'Property' && Option.contains(propertyKey(property), name)
			? Option.some(property.value)
			: Option.none()
	)
}

// Whether a value can read as a failure's title, however it is spelled: a literal or template, a const or a member that holds one, a concatenation that starts with one, or either side of a choice.
function failureTitle(context: Context, node: ESTree.Node): boolean {
	const value = resolveBinding(context, node)
	if (value.type === 'Literal') return Predicate.isString(value.value) && FAILURE_TITLE.test(value.value)
	if (value.type === 'TemplateLiteral') {
		const lead = value.quasis[0]?.value.cooked ?? ''
		const first = value.expressions[0]
		// A template that opens on a value reads as that value first.
		if (String.isEmpty(lead) && Predicate.isNotUndefined(first)) return failureTitle(context, first)
		return FAILURE_TITLE.test(lead)
	}
	if (value.type === 'BinaryExpression') return value.operator === '+' && failureTitle(context, value.left)
	if (value.type === 'ConditionalExpression') {
		return failureTitle(context, value.consequent) || failureTitle(context, value.alternate)
	}
	if (value.type === 'MemberExpression') {
		return Option.exists(memberValue(context, value), found => failureTitle(context, found))
	}
	return false
}

// Whether a value is the error tone, spelled out or held in a const or a member; a tone chosen by state, such as a note's, is that state's notice, not a failed write.
function errorTone(context: Context, node: ESTree.Node): boolean {
	const value = resolveBinding(context, node)
	if (value.type === 'Literal') return value.value === 'error'
	if (value.type === 'MemberExpression') {
		return Option.exists(memberValue(context, value), found => errorTone(context, found))
	}
	return false
}

// A call to one of the web's feedback primitives, by the name it is imported under.
function feedbackCall(context: Context, node: ESTree.CallExpression, name: string) {
	return (
		node.callee.type === 'Identifier' &&
		isImportBinding({context, importedName: name, node: node.callee, source: FEEDBACK})
	)
}

// A primitive's options, where the call spells them out or names a const that holds them.
function callOptions(context: Context, node: ESTree.CallExpression) {
	const options = node.arguments[1]
	if (Predicate.isUndefined(options) || options.type === 'SpreadElement') return Option.none()
	const found = resolveBinding(context, options)
	return found.type === 'ObjectExpression' ? Option.some(found) : Option.none()
}

// Whether options carry a property under one of `keys` whose value passes `test`.
function hasOption(options: ESTree.ObjectExpression, keys: readonly string[], test: (value: ESTree.Node) => boolean) {
	return Array.some(
		options.properties,
		property =>
			property.type === 'Property' &&
			Array.some(keys, key => Option.contains(propertyKey(property), key)) &&
			test(property.value)
	)
}

// An app draws a failed write one way: never a Toast of its own, an error Notice with a button, or a dialog titled with the failure.
export const oneFailureSurface = defineRule({
	create: context => {
		if (Predicate.isUndefined(appSource(context.filename))) return {}
		return {
			AssignmentPattern: node => {
				if (
					node.left.type === 'Identifier' &&
					Array.contains(TITLE_KEYS, node.left.name) &&
					failureTitle(context, node.right)
				) {
					context.report({message: MESSAGE, node})
				}
			},
			CallExpression: node => {
				const options = callOptions(context, node)
				// A Notice in the failure's tone with something to press is a failed write asking to be dismissed or retried; a read's failure says so without one.
				const actionable = Option.exists(
					options,
					found =>
						Array.contains(optionKeys(found), 'action') &&
						hasOption(found, ['tone'], value => errorTone(context, value))
				)
				// A Dialog titled with a failure, under either name its options give a title.
				const titled = Option.exists(options, found =>
					hasOption(found, TITLE_KEYS, value => failureTitle(context, value))
				)
				if (
					(feedbackCall(context, node, 'Notice') && actionable) ||
					(feedbackCall(context, node, 'Dialog') && titled)
				) {
					context.report({message: MESSAGE, node})
				}
			},
			ImportSpecifier: node => {
				if (
					node.parent.type === 'ImportDeclaration' &&
					node.parent.source.value === FEEDBACK &&
					node.imported.type === 'Identifier' &&
					node.imported.name === 'Toast'
				) {
					context.report({message: MESSAGE, node})
				}
			},
			ObjectExpression: node => {
				for (const property of node.properties) {
					if (
						property.type === 'Property' &&
						Option.contains(propertyKey(property), 'label') &&
						failureTitle(context, property.value)
					) {
						context.report({message: MESSAGE, node: property})
					}
				}
			}
		}
	},
	meta: {
		docs: {
			examples: {
				accepted: [
					{
						'apps/trips/src/workspace/web.ts': `import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {failureToast} from '@deslop/components/web/components'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {Empty, Notice} from '@deslop/components/web/feedback'

export function failed(h: object, cause: string, dismiss: () => void) {
	return failureToast(h, failureAlert({cause, dismiss, title: ACTION_FAILED}))
}

export function readFailed(h: object, text: string) {
	return Notice(h, {text, tone: 'error'})
}

export function stale(h: object, text: string, retry: object) {
	return Notice(h, {action: retry, text, tone: 'warning'})
}

export function unread(h: object, cause: string) {
	return Empty(h, {cause, symbol: STATE_SYMBOLS.failed, title: 'Couldn’t read legs'})
}`,
						'feedback.d.ts': DECLARATIONS
					},
					{
						'apps/portfolio/src/app.ts':
							"export const alert = {cause: 'This iPhone could not print the CV.', title: 'Couldn’t print the CV'}"
					}
				],
				rejected: [
					{
						'apps/gateway/src/identity/web.ts': `import {Toast} from '@deslop/components/web/feedback'

export function failed(h: object, text: string) {
	return Toast(h, {text, tone: 'error'})
}`,
						'feedback.d.ts': DECLARATIONS
					},
					{
						'apps/stash/src/home/web.ts': `import {Notice} from '@deslop/components/web/feedback'

export function failed(h: object, problem: string, dismiss: object) {
	return Notice(h, {action: dismiss, text: problem, tone: 'error'})
}`,
						'feedback.d.ts': DECLARATIONS
					},
					{
						'apps/trips/src/workspace/web.ts': `export function failure(text: string, label = 'Couldn’t complete the action') {
	return {label, open: true, text}
}`
					},
					{'apps/trips/src/workspace/web.ts': 'export const failed = {label: "Couldn\'t save the leg", open: true}'},
					{
						'apps/opm/src/bookshelf/web.ts': `import {Dialog} from '@deslop/components/web/feedback'

const WORDS = {saveFailed: 'Couldn’t save the chapter'} as const

export function failed(h: object, dismiss: () => void) {
	return Dialog(h, {actions: {}, dismiss, label: 'Chapter', open: true, title: WORDS.saveFailed})
}`,
						'feedback.d.ts': DECLARATIONS
					},
					{
						'apps/opm/src/bookshelf/web.ts': `const TITLE = 'Couldn’t ' + 'save'

export function failure(chapter: string) {
	return {label: \`\${TITLE} \${chapter}\`, open: true}
}`
					},
					{
						'apps/stash/src/home/web.ts': `import {Notice} from '@deslop/components/web/feedback'

const ERROR = 'error'

export function failed(h: object, problem: string, retry: object) {
	return Notice(h, {action: retry, text: problem, tone: ERROR})
}`,
						'feedback.d.ts': DECLARATIONS
					},
					{
						'apps/trips/src/workspace/web.ts': `export function asked(names: string) {
	return {label: \`Couldn’t delete \${names}\`, open: true}
}`
					}
				]
			}
		},
		type: 'problem'
	}
})
