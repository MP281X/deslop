import {Array, Function, Option, Predicate} from 'effect'

import {Control, accountMenu, signOutChoice} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {DeployScreen} from '#app'

import {detail} from '#app-detail/iphone.ts'
import {dialogSheet, failureSheet} from '#exposures/iphone.ts'
import {home} from '#home/iphone.ts'
import {directoryOf, historyStatus} from '#machine/iphone.ts'

// The question a Restart waits on, as the system's alert: Cancel, then Restart.
function restartQuestion(screen: DeployScreen) {
	const asked = Option.getOrUndefined(screen.restart)
	if (Predicate.isUndefined(asked)) return undefined
	return system
		.Alert<never>()
		.key('restart')
		.prop('isPresented', true)
		.prop('title', `Restart ${asked.name}?`)
		.children(
			system.Slot<never>().prop('name', 'trigger').children(system.Text<never>().prop('text', '')),
			system
				.Slot<never>()
				.prop('name', 'message')
				.children(system.Text<never>().prop('text', 'It stops, then starts again.')),
			system
				.Slot<never>()
				.prop('name', 'actions')
				.children(
					screen.restartCancel(
						system.Button<never>().prop('buttonRole', 'cancel').prop('label', 'Cancel'),
						'buttonPress'
					),
					screen.restartConfirm(system.Button<never>().prop('label', 'Restart'), 'buttonPress', asked.id)
				)
		)
}

// The count of services, or that the list isn't live, which takes its place so a saved or stale list never reads as current.
function listSubtitle(screen: DeployScreen) {
	const status = Option.getOrUndefined(screen.listStatus)
	if (Predicate.isNotUndefined(status)) return status
	if (Array.isReadonlyArrayEmpty(screen.list)) return undefined
	const errors = Array.countBy(screen.list, app => app.item.health === 'error')
	const total = `${screen.list.length} ${screen.list.length === 1 ? 'service' : 'services'}`
	if (errors > 0) return `${errors} failed · ${total}`
	return `${total} · ${screen.inventoryTime}`
}

// Deploy's one screen: the machine's CPU over the range and every service beside the one chosen.
export function Workspace(h: PhoneHost, screen: DeployScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(h, ui, screen), {
			onNone: () => {
				const directory = directoryOf(screen, theme)
				return h.view.style(frame(theme.scheme)).children(
					splitPane<never>(h, system, {
						detail: detail(h, screen, directory),
						list: {
							accessory: historyStatus(screen, directory),
							content: layout => home(h, screen, directory, layout),
							range: {choose: screen.choose, ranges: TimeFrame.literals, selected: screen.range},
							read: screen.inventoryRead,
							subtitle: listSubtitle(screen),
							subtitled: true,
							title: 'Deploy',
							// Who is signed in and the way out, which the list's profile picture takes over.
							toolbar: {
								actions: [
									...accountMenu({
										account: screen.signOutAccount,
										app: 'Deploy',
										pending: screen.accountSignOut.pending
									}),
									...(screen.canAskAlerts && Array.isReadonlyArrayNonEmpty(screen.list)
										? [
												Control.cases.Command.make({
													id: 'ask-alerts',
													label: 'Enable Service Alerts',
													nativeSymbol: Option.some('bell')
												})
											]
										: [])
								],
								choose: signOutChoice(screen.choose, screen.accountSignOut.pressWhen)
							}
						},
						presentation:
							overlay(h, system, {sheet: dialogSheet(screen, theme) ?? failureSheet(screen)}) ??
							restartQuestion(screen) ??
							accountAlert<never>(system, screen.accountSignOut),
						retry: screen.retry,
						// Each Restart or Expose that lands or fails, as one haptic.
						writes: screen.writes
					})
				)
			},
			onSome: Function.identity
		})
	})
}
