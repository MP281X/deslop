import {Array, Function, Option} from 'effect'

import {Control, accountMenu, signOutChoice} from '@deslop/components/model'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import {splitPane, type ColumnOptions} from '@deslop/components/native/split'
import {unavailable} from '@deslop/components/native/states'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame, type Theme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {shellProblem} from '@deslop/components/shell'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'
import {Page} from '#reads'

import {PAGES} from './screen.ts'

import {detail} from '#app-detail/iphone.ts'
import {exposuresList} from '#exposures/iphone.ts'
import {home} from '#home/iphone.ts'
import {directoryOf, machinePage} from '#machine/iphone.ts'

function content(h: PhoneHost, screen: DeployScreen, theme: Theme) {
	const directory = directoryOf(screen, theme)
	if (Option.isSome(screen.selection.id)) {
		return {
			...detail(h, screen, directory),
			accessory: screen.selection.back(
				system.Button<never>().prop('label', screen.title).prop('systemImage', 'chevron.left'),
				'buttonPress'
			),
			place: Option.getOrUndefined(screen.selection.id)
		}
	}
	return {
		...(screen.page === 'machine'
			? machinePage(h, screen, directory)
			: ({
					content: () => {
						if (screen.emptyExposures) {
							return unavailable<never>(system, {symbol: 'globe', title: 'No exposed services'})
						}
						return screen.exposuresPage ? exposuresList(screen, theme) : home(screen, directory)
					},
					read: screen.inventoryRead,
					title: screen.title
				} satisfies ColumnOptions<never>)),
		place: screen.page,
		titleMenu: {
			choose: screen.choose,
			items: Array.map(Page.literals, id =>
				Control.cases.Choice.make({
					checked: id === screen.page,
					id,
					label: PAGES[id].label,
					symbol: Option.some(PAGES[id].symbol)
				})
			)
		}
	}
}

export function Workspace(h: PhoneHost, screen: DeployScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(h, ui, screen), {
			onNone: () =>
				h.view.style(frame(theme.scheme)).children(
					splitPane<never>(h, system, {
						compactDetail: true,
						detail: content(h, screen, theme),
						list: {
							content: () => {
								const pages = Array.map(Page.literals, id =>
									row<never>(system, theme, {
										id,
										mark: system
											.Image<never>()
											.prop('systemName', PAGES[id].symbol)
											.prop('modifiers', [
												Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].progress}),
												Modifier.cases.accessibilityHidden.make({hidden: true})
											]),
										name: PAGES[id].label,
										nameLines: 2
									})
								)
								return list<never>(system, {
									key: 'pages',
									rows: [
										section<never>(system, 'workloads', '', Array.take(pages, 3)),
										section<never>(system, 'host', '', Array.drop(pages, 3))
									],
									selection: {id: Option.some(screen.page), select: screen.pageChosen}
								})
							},
							notice: screen.notice,
							read: READY,
							title: 'Deploy',
							toolbar: {
								actions: accountMenu({
									account: screen.signOutAccount,
									app: 'Deploy',
									pending: screen.accountSignOut.pending
								}),
								choose: signOutChoice(screen.choose, screen.accountSignOut.pressWhen)
							}
						},
						listWidth: 192,
						presentation: accountAlert<never>(system, screen.accountSignOut),
						retry: screen.retry
					})
				),
			onSome: Function.identity
		})
	})
}
