import {Boolean, Function} from 'effect'

import type {SheetOptions} from '@deslop/components/model'

import type {DeployScreen} from '#app'

import type {PhoneHost, PhoneLeaf, PhoneUi, SheetCommon} from '#metrics/iphone.ts'

const EXPOSURE = 'deploy-exposure'
// The sheet that publishes a port: its form, its toolbar menu and the button that submits it.
export function exposeSheetOptions(
	host: PhoneHost,
	screen: DeployScreen,
	ui: PhoneUi,
	dialog: Extract<NonNullable<DeployScreen['dialog']>, {readonly _tag: 'Expose'}>,
	common: SheetCommon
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
		body: ui.form(host, EXPOSURE, screen.submit, [
			ui.caption(host, dialog.subtitle),
			Boolean.match(dialog.kind === 'tailnet', {
				onFalse: () =>
					ui.textField(host, {
						disabled: screen.pending,
						input: screen.hostname,
						keyboard: 'url',
						label: 'Hostname',
						placeholder: 'app.example.com',
						value: dialog.hostname
					}),
				onTrue: () => ui.paragraph(host, dialog.text)
			})
		]),
		height: ui.regularSheetHeight
	} satisfies SheetOptions<PhoneLeaf>
}
