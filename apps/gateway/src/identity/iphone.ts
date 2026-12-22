import {Array, Option, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'

import {failureAlert} from '@deslop/components/components'
import {Control} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {sidebarPage} from '@deslop/components/native/sidebar'
import {system} from '@deslop/components/native/swift-ui'
import {frame} from '@deslop/components/native/theme'
import type {Theme} from '@deslop/components/native/theme'
import {problemScreen} from '@deslop/components/shell'
import {APP_TINTS} from '@deslop/components/tokens'
import {ACTS} from '@deslop/runtime/shared/identity'

import type {GatewayScreen} from '#app'

import {MISSING_PAGE, accessProblem} from './screen.ts'
import type {ListedScreen} from './screen.ts'

import {replaceSheet} from '#ai-proxy/iphone.ts'
import {beside, main, sidebarItems} from '#home/iphone.ts'
import {EVERYONE} from '#home/screen.ts'
import {answerId} from '#people/screen.ts'
import {SpendRange} from '#usage/contract.ts'

// How wide the people stand beside the spend, so its flow keeps the rest.
const PEOPLE_WIDTH = 340

// Remove, for the member whose page is open. It cannot be undone, so it is the one act that asks first.
function removal(screen: ListedScreen) {
	return Option.filter(
		screen.kind === 'directory' ? Option.flatMap(screen.person, Struct.get('member')) : Option.none(),
		person => person.role === 'Member'
	)
}

// Over the page: the key being replaced, else why the last write failed, else the question before a removal, asked by the system as it belongs to the whole page, else a sign-out the server did not confirm.
function over(h: PhoneHost, screen: ListedScreen, theme: Theme) {
	if (Option.isSome(screen.keys.replacing) || Option.isSome(screen.failure)) {
		return overlay(h, system, {
			sheet: Option.match(screen.keys.replacing, {
				onNone: () =>
					Option.getOrUndefined(
						Option.map(screen.failure, failed =>
							failureAlert({cause: failed.text, dismiss: screen.failureDismiss, title: failed.title})
						)
					),
				onSome: provider => replaceSheet(h, screen, theme, provider)
			})
		})
	}
	return pipe(
		screen.kind === 'directory' ? screen.ask : Option.none(),
		Option.flatMap(ask => Option.map(ask.prompt, prompt => ({ask, prompt}))),
		Option.match({
			onNone: () => accountAlert<never>(system, screen.accountSignOut),
			onSome: found =>
				found.ask.cancel(
					system
						.Alert<never>()
						.key('remove')
						.prop('isPresented', true)
						.prop('title', found.prompt.label)
						.children(
							system.Slot<never>().prop('name', 'trigger').children(system.Text<never>().prop('text', '')),
							system
								.Slot<never>()
								.prop('name', 'actions')
								.children(
									found.ask.cancel(
										system
											.Button<never>()
											.key('cancel')
											.prop('buttonRole', 'cancel')
											.prop('label', 'Cancel')
											.prop('systemImage', 'xmark'),
										'buttonPress'
									),
									found.ask.confirm(
										system
											.Button<never>()
											.key('confirm')
											.prop('buttonRole', 'destructive')
											.prop('label', found.prompt.confirm)
											.prop('systemImage', ACTS[found.prompt.act].symbol),
										'buttonPress',
										{act: found.prompt.act, id: found.prompt.id}
									)
								),
							system
								.Slot<never>()
								.prop('name', 'message')
								.children(system.Text<never>().prop('text', found.prompt.note))
						),
					'isPresentedChange'
				)
		})
	)
}

export function Workspace(h: PhoneHost, screen: GatewayScreen, theme: Theme): View.Content<never> {
	const ui = nativeComponents<never>(theme.scheme)
	if (screen.kind === 'not-found') {
		return problemScreen(h, ui, {back: screen.back, ...MISSING_PAGE, kind: 'missing'})
	}
	if (screen.kind === 'access') {
		return problemScreen(h, ui, {
			...accessProblem(screen),
			signOut: screen.canSignOut
				? {pending: screen.accountSignOut.pending, press: screen.accountSignOut.press}
				: undefined
		})
	}
	return h.view
		.style(frame(theme))
		.children(
			sidebarPage<never>(h, system, {
				accent: APP_TINTS.gateway[theme.scheme],
				account: screen.accountSignOut,
				beside: screen.kind === 'directory' ? layout => beside(screen, theme, layout) : undefined,
				breadth: PEOPLE_WIDTH,
				controls: {
					actions: Array.map(Option.toArray(removal(screen)), person =>
						Control.cases.Command.make({
							destructive: true,
							disabled: Option.isSome(screen.answering),
							id: answerId('remove', person.id),
							label: `${ACTS.remove.label} ${person.name}`,
							symbol: Option.some(ACTS.remove.symbol)
						})
					),
					choose: screen.choose
				},
				items: sidebarItems(screen),
				main: () => main(screen, theme),
				open: screen.pick,
				over: over(h, screen, theme),
				range: {choose: screen.pickRange, ranges: SpendRange.literals, selected: screen.picked.range},
				selected: Option.getOrElse(screen.picked.person, () => EVERYONE),
				theme,
				undo: Option.getOrUndefined(screen.undo),
				writes: screen.writes
			})
		)
}
