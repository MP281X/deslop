import {Array, Function, Option, Predicate} from 'effect'

import {signOutChoice} from '@deslop/components/model'
import {overlay, updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {system} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'

import type {DeployScreen} from '#app'

import {detail} from '#app-detail/iphone.ts'
import {dialogSheet} from '#exposures/iphone.ts'
import {directoryOf, home} from '#machine/iphone.ts'

// The question a Restart waits on, as the system's alert: Cancel, then Restart.
function restartQuestion(screen: DeployScreen) {
	const asked = Option.getOrUndefined(screen.restart)
	if (asked === undefined) return undefined
	return system
		.Host<never>()
		.key('restart')
		.style({height: 1, left: 0, position: 'absolute', top: 0, width: 1})
		.children(
			system
				.Alert<never>()
				.prop('isPresented', true)
				.prop('title', `Restart ${asked.name}?`)
				.children(
					system.Slot<never>().prop('name', 'trigger').children(system.Text<never>().prop('text', ' ')),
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
		)
}

function listSubtitle(screen: DeployScreen) {
	if (Array.isReadonlyArrayEmpty(screen.list)) return undefined
	const errors = Array.countBy(screen.list, app => app.item.health === 'error')
	const total = `${screen.list.length} ${screen.list.length === 1 ? 'service' : 'services'}`
	if (errors > 0) return `${errors} failed · ${total}`
	return total
}

// Deploy's one screen: the machine's CPU over the range and every service beside the one chosen.
export function Workspace(h: PhoneHost, screen: DeployScreen) {
	return NativeTheme(h, scheme => {
		const ui = nativeComponents<never>({hue: hues.deploy, scheme, system})
		return Option.match(shellProblem(h, ui, screen, Option.none()), {
			onNone: () => {
				const directory = directoryOf(screen, scheme)
				const signOut = screen.accountSignOut
				return h.view.style(NATIVE_STYLES[scheme].frame).children(
					splitPane<never>(h, system, {
						detail: detail(h, screen, directory),
						list: {
							content: () => home(h, screen, directory),
							// Until the inventory is read there is nothing to list.
							read: Option.isSome(screen.machine)
								? READY
								: {...READY, loading: !screen.inventoryFailed, problem: screen.listStatus, retry: true},
							subtitle: listSubtitle(screen),
							title: 'Deploy',
							// Who is signed in and the way out, which the list's profile picture takes over.
							toolbar: {
								actions: Option.match(screen.signOutAccount, {
									onNone: Array.empty,
									onSome: account => [
										{
											id: 'options',
											label: 'Deploy controls',
											menu: [
												...(Predicate.isString(account) ? [{disabled: true, id: 'account', label: `@${account}`}] : []),
												{
													disabled: signOut.pending,
													id: 'sign-out',
													label: 'Sign out',
													symbol: 'rectangle.portrait.and.arrow.right' as const
												}
											],
											symbol: 'ellipsis' as const
										}
									]
								}),
								choose: signOutChoice(screen.choose, signOut.pressWhen)
							}
						},
						retry: screen.retry
					}),
					overlay(h, system, {sheet: dialogSheet(h, screen, scheme)}),
					restartQuestion(screen),
					...Option.toArray(accountNotice(h, ui, signOut.problem)),
					updateBar(h, system)
				)
			},
			onSome: Function.identity
		})
	})
}
