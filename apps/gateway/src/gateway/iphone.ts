import {Array, Function, Option} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {rangeLabel} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'

import {directoryOf} from './screen.ts'

import {entrySheet} from '#entry/iphone.ts'
import {detail, home} from '#usage/iphone.ts'

// Gateway's one screen: the keys and servers over the range beside the one chosen.
export function Directory(h: PhoneHost, screen: GatewayScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(h, ui, {...screen, selection: screen.directory.selection}), {
			onNone: () => {
				const directory = directoryOf(screen)
				return h.view
					.style(frame(theme.scheme))
					.children(
						splitPane<never>(h, system, {
							detail: detail(screen, theme, directory),
							list: {
								content: layout => home(screen, theme, directory, layout),
								read: screen.directory.lists.read,
								subtitle: Option.getOrUndefined(screen.directory.lists.note),
								title: 'Gateway',
								toolbar: {
									actions: [
										...screen.toolbar.actions,
										Control.cases.Menu.make({
											id: 'range',
											items: Array.map(TimeFrame.literals, period =>
												Control.cases.Choice.make({
													checked: screen.directory.period === period,
													id: period,
													label: rangeLabel(period)
												})
											),
											label: `Range, ${rangeLabel(screen.directory.period)}`,
											symbol: Option.some('clock')
										})
									],
									choose: screen.toolbar.choose
								}
							},
							presentation:
								overlay(h, system, {
									sheet: Option.match(screen.directory.entrySheet, {
										onNone: () =>
											Option.getOrUndefined(
												Option.map(screen.fieldError, cause =>
													failureAlert({cause, dismiss: screen.directory.dismissSheet, title: 'Couldn’t Save'})
												)
											),
										onSome: sheet => entrySheet(h, screen, theme.scheme, sheet)
									})
								}) ?? accountAlert<never>(system, screen.accountSignOut),
							retry: screen.retry,
							writes: screen.writes
						})
					)
			},
			onSome: Function.identity
		})
	})
}
