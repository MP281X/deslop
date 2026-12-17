import {Array, Option, Predicate} from 'effect'

import {defineRule} from 'vite-plus/lint/plugins'
import type {Context, ESTree} from 'vite-plus/lint/plugins'

import {appSource} from '#lib/app-file.ts'
import {optionKeys, propertyKey, resolveBinding} from '#lib/ast.ts'
import {isImportBinding} from '#lib/imports.ts'

const FEEDBACK = '@deslop/components/web/feedback'

// The primitives the examples import, as their modules declare them.
const DECLARATIONS = `declare module '@deslop/components/components' {
	export const ACTION_FAILED: string
	export function failureAlert(options: {cause: string; dismiss: () => void; title: string}): object
}
declare module '@deslop/components/web/components' {
	export function failureToast(h: object, alert: object): object
}
declare module '@deslop/components/web/feedback' {
	export function Notice(h: object, options: {action?: object; text: string; tone?: string}): object
	export function Toast(h: object, options: {text: string; tone?: string}): object
}`

// What the rule says wherever an app draws a failed write some other way.
const MESSAGE =
	"Draw a failed write as failureToast(h, failureAlert({title, cause, dismiss, retry})) from @deslop/components, the web's side of the iPhone's alert: one surface for every app."

// A failure's title, as every surface words one: "Couldn’t delete FR 206", with either apostrophe.
const FAILURE_TITLE = /^Couldn[’']t /u

function failureTitle(node: ESTree.Node) {
	if (node.type === 'Literal') return Predicate.isString(node.value) && FAILURE_TITLE.test(node.value)
	if (node.type === 'TemplateLiteral') return FAILURE_TITLE.test(node.quasis[0]?.value.cooked ?? '')
	return false
}

// A call to one of the web's feedback primitives, by the name it is imported under.
function feedbackCall(context: Context, node: ESTree.CallExpression, name: string) {
	return (
		node.callee.type === 'Identifier' &&
		isImportBinding({context, importedName: name, node: node.callee, source: FEEDBACK})
	)
}

// A Notice in the failure's tone with something to press is a failed write asking to be dismissed or retried; a read's failure says so without one.
function actionableFailure(context: Context, node: ESTree.CallExpression) {
	const options = node.arguments[1]
	if (Predicate.isUndefined(options) || options.type === 'SpreadElement') return false
	const found = resolveBinding(context, options)
	return (
		found.type === 'ObjectExpression' &&
		Array.contains(optionKeys(found), 'action') &&
		Array.some(
			found.properties,
			property =>
				property.type === 'Property' &&
				Option.contains(propertyKey(property), 'tone') &&
				property.value.type === 'Literal' &&
				property.value.value === 'error'
		)
	)
}

// An app draws a failed write one way: never a Toast of its own, an error Notice with a button, or a dialog titled with the failure.
export const oneFailureSurface = defineRule({
	create: context => {
		if (Predicate.isUndefined(appSource(context.filename))) return {}
		return {
			AssignmentPattern: node => {
				if (node.left.type === 'Identifier' && node.left.name === 'label' && failureTitle(node.right)) {
					context.report({message: MESSAGE, node})
				}
			},
			CallExpression: node => {
				if (feedbackCall(context, node, 'Notice') && actionableFailure(context, node)) {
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
						failureTitle(property.value)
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
import {Notice} from '@deslop/components/web/feedback'

export function failed(h: object, cause: string, dismiss: () => void) {
	return failureToast(h, failureAlert({cause, dismiss, title: ACTION_FAILED}))
}

export function readFailed(h: object, text: string) {
	return Notice(h, {text, tone: 'error'})
}

export function stale(h: object, text: string, retry: object) {
	return Notice(h, {action: retry, text, tone: 'warning'})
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
