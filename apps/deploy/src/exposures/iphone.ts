import {Array, Option, Predicate, String, Struct, pipe} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {Control, SheetKind} from '@deslop/components/model'
import type {SheetOptions} from '@deslop/components/model'
import {row} from '@deslop/components/native/pane'
import {segments} from '@deslop/components/native/range'
import {systemText} from '@deslop/components/native/recycled'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'

import type {DeployScreen} from '#app'

import {failureOver, logsPage} from '#inventory/iphone.ts'
import type {PhoneLeaf, SheetCommon} from '#inventory/iphone.ts'

// The one sheet that publishes a port, as a native form: who can reach it, asked only when there is a choice, over the address it gets. Its ✓ in the bar publishes, and waits there as a spinner while it does.
function exposeSheet(
	screen: DeployScreen,
	theme: Theme,
	dialog: Extract<NonNullable<DeployScreen['dialog']>, {readonly _tag: 'Expose'}>,
	common: SheetCommon
) {
	const kinds = segments<never>(system, {
		choices: Array.map(dialog.kinds, id => ({id, label: String.capitalize(id)})),
		choose: screen.choose,
		disabled: dialog.pending,
		key: 'reach',
		label: 'Who can reach it',
		selected: dialog.kind
	})
	return {
		...common,
		body: system
			.Section<never>()
			.key('reach')
			.children(
				system
					.Slot<never>()
					.prop('name', 'content')
					.children(
						// A failed Expose is said over the form, which keeps the port and the reach chosen.
						failureOver(
							screen,
							// One way to reach it is a fact, not a choice.
							dialog.kinds.length > 1
								? kinds
								: row<never>(system, theme, {id: 'reach', name: 'Access', value: 'Tailnet only'})
						)
					),
				// The address it gets, which follows the reach chosen.
				system
					.Slot<never>()
					.prop('name', 'footer')
					.children(systemText<never>(system, dialog.text, 'caption'))
			),
		kind: SheetKind.cases.Form.make({
			pending: dialog.pending,
			toolbar: {
				actions: [
					Control.cases.Command.make({
						disabled: dialog.disabled,
						id: 'expose',
						label: 'Expose',
						symbol: Option.some('checkmark')
					})
				],
				choose: screen.choose
			}
		})
	} satisfies SheetOptions<PhoneLeaf>
}

// The sheet an open dialog asks for: a port to expose, or a service's logs.
export function dialogSheet(screen: DeployScreen, theme: Theme) {
	return pipe(
		Option.fromUndefinedOr(screen.dialog),
		Option.filter(Struct.get('open')),
		Option.map(dialog => {
			const common = {dismiss: screen.dismiss, label: dialog.label, open: true} satisfies SheetCommon
			if (Predicate.isTagged(dialog, 'Expose')) return exposeSheet(screen, theme, dialog, common)
			return logsPage(screen, theme.scheme, dialog, common)
		}),
		Option.getOrUndefined
	)
}

// A failed operation with no sheet open to stand over, as the system's alert over the page.
export function failureSheet(screen: DeployScreen) {
	return pipe(
		screen.failure,
		Option.filter(() => screen.dialog?.open !== true),
		Option.map(failed =>
			failureAlert({
				cause: failed.cause,
				dismiss: screen.dismissFailure,
				retry: failed.retry ? screen.retryFailure : undefined,
				title: failed.title
			})
		),
		Option.getOrUndefined
	)
}
