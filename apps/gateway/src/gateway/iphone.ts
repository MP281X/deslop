import {String, Array, Function, Option, pipe} from 'effect'

import {failureAlert} from '@deslop/components/components'
import {countPart} from '@deslop/components/format'
import {Control} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {accountAlert} from '@deslop/components/native/confirmation'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NativeTheme, frame} from '@deslop/components/native/theme'
import {shellProblem} from '@deslop/components/shell'
import {iphonePalettes} from '@deslop/components/tokens'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'

import type {KeyRow} from '#ai-proxy/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import {entrySheet} from '#entry/iphone.ts'
import {ADD_ITEMS} from '#entry/screen.ts'
import {drawingOf} from '#figure/iphone.ts'
import {detail, home} from '#usage/iphone.ts'
import {boardOf} from '#usage/screen.ts'

// Gateway's one screen: the keys and servers over the range beside the one chosen.
export function Directory(h: PhoneHost, screen: GatewayScreen) {
	return NativeTheme(h, theme => {
		const ui = nativeComponents<never>(theme.scheme)
		return Option.match(shellProblem(h, ui, {...screen, selection: screen.directory.selection}), {
			onNone: () => {
				const ink = iphonePalettes[theme.scheme].ink
				const board = boardOf(screen.directory.usagePeriod, {
					ai: screen.aiUsage.value,
					keys: screen.keys.value,
					mcp: screen.mcpUsage.value,
					servers: screen.servers.value
				})
				const directory = {
					board,
					// Drawn once here: the home and every page scrub over the same axis and bars.
					drawing: Option.map(board, found => drawingOf(found, screen.directory.usagePeriod, ink)),
					ink,
					keys: Option.getOrElse(screen.keys.rows, Array.empty<KeyRow>),
					servers: Option.getOrElse(screen.servers.rows, Array.empty<ServerRow>)
				}
				return h.view.style(frame(theme.scheme)).children(
					splitPane<never>(h, system, {
						detail: detail(h, screen, theme, directory),
						list: {
							content: layout => home(h, screen, theme, directory, layout),
							range: {choose: screen.toolbar.choose, ranges: TimeFrame.literals, selected: screen.directory.period},
							read: screen.directory.lists.read,
							subtitle: pipe(
								screen.directory.lists.note,
								Option.orElse(() =>
									pipe(
										[
											countPart(directory.keys.length, 'key', 'keys'),
											countPart(directory.servers.length, 'server', 'servers')
										],
										Array.filter(part => !String.isEmpty(part)),
										Array.join(' · '),
										Option.liftPredicate(text => !String.isEmpty(text))
									)
								),
								Option.getOrUndefined
							),
							subtitled: true,
							title: 'Gateway',
							toolbar: {
								actions: [
									...screen.toolbar.actions,
									Control.cases.Menu.make({
										disabled: !screen.writable,
										id: 'add',
										items: ADD_ITEMS,
										label: 'Add',
										primary: true,
										symbol: Option.some('plus')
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
