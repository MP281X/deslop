import {Array, Boolean, Function, Option, pipe} from 'effect'

import type {Choice, PaneLeaf, SheetOptions} from '@deslop/components/model'
import {styles} from '@deslop/components/styles'

import type {DeployScreen} from '#app'
import type {DeployUi, SheetCommon} from '#view'

const EXPOSURE = 'deploy-exposure'
const SHEET_BODY = {display: 'flex', flexDirection: 'column', gap: 8} as const

// A sheet's heading above what it holds.
export function sheetBody<H, C, S>(host: H, ui: DeployUi<H, C, S>, title: string, content: PaneLeaf<C>) {
	return ui.view(host, {style: SHEET_BODY}, [ui.text(host, styles.heading, title), content])
}

// The ports of the app the admin can publish.
export function portChoices(screen: DeployScreen, app: NonNullable<DeployScreen['detail']>) {
	const items = Array.map(
		app.ports,
		port =>
			({
				description: `Expose ${app.name} ${port.label}`,
				disabled: screen.pending,
				id: port.id,
				label: port.label,
				press: pipe(
					port.target,
					Option.filter(() => screen.admin),
					Option.match({
						onNone: Function.constUndefined,
						onSome: target => (element, event) => screen.expose(element, event, target)
					})
				)
			}) satisfies Choice
	)
	if (Array.isReadonlyArrayEmpty(items)) return undefined
	return {items, label: 'Port'}
}

// The sheet that publishes a port: its form, its toolbar menu and the button that submits it.
export function exposeSheetOptions<H, C, S>(
	host: H,
	screen: DeployScreen,
	ui: DeployUi<H, C, S>,
	dialog: Extract<NonNullable<DeployScreen['dialog']>, {readonly _tag: 'Expose'}>,
	common: SheetCommon<C>
) {
	return {
		...common,
		actions: ui.button(host, {
			disabled: dialog.disabled,
			form: EXPOSURE,
			label: Boolean.match(screen.pending, {
				onFalse: Function.constant('Expose'),
				onTrue: Function.constant('Exposing…')
			}),
			press: screen.submit
		}),
		body: sheetBody(
			host,
			ui,
			dialog.label,
			ui.form(host, EXPOSURE, screen.submit, [
				ui.caption(host, dialog.subtitle),
				Boolean.match(dialog.kind === 'tailnet', {
					onFalse: () =>
						ui.textField(host, {
							disabled: screen.pending,
							input: screen.hostname,
							label: 'Hostname',
							placeholder: 'app.example.com',
							value: dialog.hostname
						}),
					onTrue: () => ui.paragraph(host, dialog.text)
				})
			])
		),
		height: ui.regularSheetHeight
	} satisfies SheetOptions<C>
}
