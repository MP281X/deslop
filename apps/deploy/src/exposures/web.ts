import {Array, Option, Predicate, String} from 'effect'

import type {SheetOptions} from '@deslop/components/model'

import type {DeployScreen} from '#app'

import type {SheetCommon, WebLeaf, WebHost, WebUi} from '#inventory/web.ts'

const EXPOSURE = 'deploy-exposure'
// The sheet that publishes a port: a form of who can reach it, the address it gets, and the button that submits it.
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
			label: screen.pending ? 'Exposing…' : 'Expose',
			press: screen.submit
		}),
		body: ui.form(host, EXPOSURE, screen.submit, [
			host.fieldset
				.style({border: '0', display: 'grid', gap: '10px', margin: '0 0 16px', padding: '0'})
				.disabled(screen.pending)
				.children(
					host.legend.style({marginBottom: '6px', padding: '0'}).children('Who can reach it'),
					Array.map(dialog.kinds, kind =>
						host.label
							.key(kind)
							.style({alignItems: 'center', display: 'flex', gap: '10px'})
							.children(
								screen
									.choose(host.input, 'change', event => {
										if (Predicate.hasProperty(event, 'value') && Predicate.isString(event.value)) {
											return Option.some(event.value)
										}
										return Option.none()
									})
									.attrs({name: 'reach', type: 'radio', value: kind})
									.checked(dialog.kind === kind),
								String.capitalize(kind)
							)
					)
				),
			ui.paragraph(host, dialog.text, false)
		]),
		height: Option.getOrUndefined(ui.regularSheetHeight)
	} satisfies SheetOptions<WebLeaf>
}
