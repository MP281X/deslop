import {Array, Boolean, Function, Predicate, String} from 'effect'

import type {SheetOptions} from '@deslop/components/model'

import type {DeployScreen} from '#app'

import {ReachInput} from './contract.ts'

import type {SheetCommon, WebLeaf, WebHost, WebUi} from '#inventory/web.ts'

const EXPOSURE = 'deploy-exposure'
// The sheet that publishes a port: a form of who can reach it, the hostname for a public one, and the button that submits it.
export function exposeSheetOptions(
	host: WebHost,
	screen: DeployScreen,
	ui: WebUi,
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
			host.fieldset
				.style({border: '0', display: 'grid', gap: '10px', margin: '0 0 16px', padding: '0'})
				.disabled(screen.pending)
				.children(
					host.legend.style({marginBottom: '6px', padding: '0'}).children('Who can reach it'),
					Array.map(ReachInput.fields.kind.literals, kind =>
						host.label
							.key(kind)
							.style({alignItems: 'center', display: 'flex', gap: '10px'})
							.children(
								screen
									.choose(host.input, 'change', event => {
										if (Predicate.hasProperty(event, 'value') && Predicate.isString(event.value)) return event.value
										return undefined
									})
									.attrs({name: 'reach', type: 'radio', value: kind})
									.checked(dialog.kind === kind),
								String.capitalize(kind)
							)
					)
				),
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
	} satisfies SheetOptions<WebLeaf>
}
