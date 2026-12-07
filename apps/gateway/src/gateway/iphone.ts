import {Array, DateTime, Function, Option, Predicate, Record, pipe} from 'effect'

import {gaugeStyle, tint} from '@expo/ui/swift-ui/modifiers'

import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {KEPT_ROW, systemRow} from '@deslop/components/native/expo-ui'
import {RevealState, section, system, text, titled} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {loading, unavailable, withState} from '@deslop/components/native/navigation'
import {noteSplit} from '@deslop/components/native/note-split'
import {pulledList} from '@deslop/components/native/refresh'
import {NativeField} from '@deslop/components/native/search-binding'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {formField} from '@deslop/components/native/writing-field'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues, palettes} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'

import type {GatewayScreen} from '#app'

import {ADD_LABEL, ADD_PLACEHOLDER, DirectoryPane, inputValue} from './screen.ts'

import {chevron, keyDetail} from '#ai-proxy/iphone.ts'
import {PROVIDERS} from '#ai-proxy/screen.ts'
import type {KeyRow} from '#ai-proxy/screen.ts'
import type {WatchedConnection} from '#connections/contract.ts'
import {serverDetail} from '#connections/iphone.ts'
import type {ServerRow} from '#connections/screen.ts'
import {keySummary, serversSection, usageSections} from '#usage/iphone.ts'
import {boardOf, colorIndexes, failedFill, failing} from '#usage/screen.ts'

// Gateway's icon, rasterized for the open Duo's split view.
const ARTWORK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEsAAABOCAMAAABfXRtrAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAADAUExURQAAABERIiIiMzMzREREREREVVVVZmZVZmZmZmZmdyIiIjMzVVVVdzMzM0REZqpmiMx3mUQzRIhVZqpVd5lVd5lmd4hVd1VEZlUiRGYzVapmd913mbt3mXdVd2YiRJlVZt2ImZlmiIhmd7t3iHdVZt2IqplEZrtmiMx3iIhEZndEVXczVWYzRFUiM8yImd2Zqu6ZqjMiRFVEVVUzVTMiMxEiImZEVXdEZmZVdxEREUQzVap3iAAAAFUzRBEiMwAAEcAKnvoAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oMAg0NJnuJ3y0AAAMKSURBVFjD7ZhtV5swGIZJYmjBrcVCLX2xxVVErGur67qxue3//6vlhdIAEQJhZ2fn7P7gB0+8fK7kyWOsYfyJAJ4uUBChC4zxBdQGQYhNs9fvW6YmCwBkmqZlYYQQtLVQCGMCMjFGpDyotWPgwrKsfh/DLBosIkjsTiBs4va1AZTakaBLbL5jZG0WPQKe9+1MKQtf8q4Q0soUoMFgQLQu6WGKsBamrC6SgZVntTKlG8VgA7OEa2wKqCarjbW/ninTHJg9swtT1g9DZ2h2YwqvRq43Hl9PujC1fX86my9uzC5MfX85dZ3FohNT3/dX8yBwbscf9E0pi8Kc9Z22KWOFwdB119pnylmhe+9FUTTWMz2xPBL3wRnqmIosz40fdbo3x/I2T/eeN75taVpg+bR7H1qallnL6aalqXCOQwJbPX0kODVTIGeR/opCx3WdbbzZLP16U+lfVd73c2cb7nZBsNttt2sqWm06YF/7xYdIeoeiyAn2JLv9PpyN60wt9n7AGMr3a+U+0NJY9rWm6fsByFmkUd2hw2n7t00tFvz8DCtZJNFsRk13JdNs9vbpSWbvhyoW6fuZc1IVTbPZK4BqWUQqlpieZ68665H+ZOyVTIXZe2bZdnVdvs+lcqbTZTp7o97LZJJtVukyFVlGenw50+lp9nqj0eiTHCRjse8VTSPeg3zNAX62pfdbxjJKpmFuT+03RoWUZRRNQ9maYq6Oo0hY9+UFCr/lbKrCgujrYi6su8NCzwimCizyoOstAmHdkXSNsBeZaVDLAvRxeL0O0nXu6vhcamZuGqmwEMI363VA18Xx4wHm68pMV7WshLLQt5fJd7IuvjoceBO+lo5agfXKCiPpXR+nP+BPVhVIiixDhXWGoeyKgUS5B8swCFMY/3/5l9GWRfY/sRmN2oEkUb9n0iSAmrKyXuUr1Fnc1JbaNWfxDxeMjljV+c/6a6yK2ds0lbO3Kap69jaIyuxtwKqfvYpRnL1KUZ29zWDVs1cZpjB7VaMye9VTP3ubmtpadjnTjj7V/efyG3KCsTMTbZJeAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTEyLTAyVDEzOjEzOjM4KzAwOjAwXwKEWQAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMi0wMlQxMzoxMzozOCswMDowMC5fPOUAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTItMDJUMTM6MTM6MzgrMDA6MDB5Sh06AAAAAElFTkSuQmCC'

// A read that has not arrived: one spinner, or its failure with Retry when it can be asked for again.
function readView(
	screen: GatewayScreen,
	read: Pick<GatewayScreen['keys'], 'problem'> & Pick<GatewayScreen['keys'], 'retry'>
) {
	return Option.match(read.problem, {
		onNone: () => loading(system),
		onSome: problem =>
			unavailable(
				system,
				problem,
				Option.liftPredicate({label: 'Retry', press: screen.retry}, () => read.retry),
				'exclamationmark.triangle'
			)
	})
}

// The key or server saved last, with what its page is titled; a tie goes to the later row.
function newest(screen: GatewayScreen) {
	return Array.match(
		[
			...pipe(
				screen.keys.rows,
				Option.getOrElse(Array.empty<KeyRow>),
				Array.map(row => ({
					addedAt: row.addedAt,
					pane: DirectoryPane.cases.Key.make({provider: row.provider}),
					title: row.item.title
				}))
			),
			...pipe(
				screen.servers.rows,
				Option.getOrElse(Array.empty<ServerRow>),
				Array.map(row => ({
					addedAt: row.addedAt,
					pane: DirectoryPane.cases.Server.make({id: row.id}),
					row,
					title: row.item.title
				}))
			)
		],
		{
			onEmpty: Option.none,
			onNonEmpty: found =>
				Option.some(
					Array.reduce(Array.tailNonEmpty(found), Array.headNonEmpty(found), (best, next) => {
						if (DateTime.isLessThan(next.addedAt, best.addedAt)) return best
						return next
					})
				)
		}
	)
}

// The keys and servers over the range, as the home's one list; a key or server opens beside it on the open Duo and over it otherwise.
export function Directory(h: PhoneHost, screen: GatewayScreen) {
	return NativeTheme(h, scheme => {
		const ui = nativeComponents<never>({hue: hues.gateway, scheme, system})
		return Option.match(shellProblem(h, ui, {...screen, selection: screen.directory.selection}, Option.none()), {
			onNone: () => {
				const board = boardOf(screen.directory.usagePeriod, {
					ai: screen.aiUsage.value,
					keys: screen.keys.value,
					mcp: screen.mcpUsage.value,
					servers: screen.servers.value
				})
				const indexes = Option.match(board, {onNone: Record.empty<string, number>, onSome: colorIndexes})
				// Until the keys or servers are read there is nothing to list: one spinner, or the one failure with Retry when it can be asked for again.
				const state =
					Option.isSome(screen.keys.value) || Option.isSome(screen.servers.value)
						? Option.none()
						: Option.some(
								pipe(
									[screen.keys, screen.servers],
									Array.findFirst((read: {readonly problem: Option.Option<string>; readonly retry: boolean}) =>
										Option.isSome(read.problem)
									),
									Option.match({onNone: () => loading(system), onSome: read => readView(screen, read)})
								)
							)
				// What stands and what does not: the connected servers and the accepted keys, each as a ring; one that has a failure opens it, and several failing servers scroll the home to its Servers section.
				const down = pipe(screen.servers.value, Option.getOrElse(Array.empty<WatchedConnection>), Array.filter(failing))
				const refused = pipe(
					screen.keys.rows,
					Option.getOrElse(Array.empty<KeyRow>),
					Array.filter(row => row.refused)
				)
				const rings = [
					...pipe(
						screen.servers.value,
						Option.getOrElse(Array.empty<WatchedConnection>),
						Array.match({
							onEmpty: Array.empty,
							onNonEmpty: servers => [
								{
									color: Array.isReadonlyArrayEmpty(down) ? systemColor(scheme, 3) : palettes[scheme].error,
									count: servers.length - down.length,
									fill: 1 - failedFill(Option.some(servers)),
									key: 'servers',
									line: Array.isReadonlyArrayEmpty(down)
										? `All ${servers.length} connected`
										: `${down.length} failing of ${servers.length}`,
									open: screen.directory.open,
									reveals: down.length > 1,
									target: Option.flatMap(Array.head(down), server =>
										Option.some<DirectoryPane>(DirectoryPane.cases.Server.make({id: server.id}))
									),
									title: 'Servers'
								}
							]
						})
					),
					...pipe(
						screen.keys.rows,
						Option.getOrElse(Array.empty<KeyRow>),
						Array.match({
							onEmpty: Array.empty,
							onNonEmpty: keys => [
								{
									color: Array.isReadonlyArrayEmpty(refused) ? systemColor(scheme, 3) : palettes[scheme].error,
									count: keys.length - refused.length,
									fill: (keys.length - refused.length) / keys.length,
									key: 'keys',
									line: Array.isReadonlyArrayEmpty(refused)
										? `All ${keys.length} accepted`
										: `${refused.length} refused of ${keys.length}`,
									open: screen.directory.open,
									reveals: false,
									target: Option.flatMap(Array.head(refused), row =>
										Option.some<DirectoryPane>(DirectoryPane.cases.Key.make({provider: row.provider}))
									),
									title: 'Keys'
								}
							]
						})
					)
				]
				// The field that adds a key or an MCP server, at the foot of the list: the keyboard fits a pasted link and its Go key saves.
				const add = formField(h, system, {
					disabled: screen.busy,
					events: field =>
						screen.directory.submit(
							screen.directory.focus(screen.directory.focus(field, 'focus', true), 'blur', false),
							'globalEvent',
							payload => {
								if (Predicate.hasProperty(payload, 'onSubmit')) return Option.some(screen.directory.draft)
								return Option.none<string>()
							}
						),
					footer: pipe(
						screen.fieldError,
						Option.orElse(() => Option.liftPredicate('Saving…', () => screen.adding)),
						Option.getOrUndefined
					),
					input: (el, event) => screen.directory.edit(el, event, inputValue),
					key: 'add-entry',
					keyboard: 'url',
					label: ADD_LABEL,
					placeholder: ADD_PLACEHOLDER,
					secret: true,
					submit: true,
					title: 'Add',
					value: screen.directory.draft
				})
				const account = screen.toolbar(false)
				return h.view.style(NATIVE_STYLES[scheme].frame).children(
					noteSplit(
						h,
						system,
						screen.directory.selection,
						pane =>
							RevealState(h, {
								key: 'reveal',
								view: reveal =>
									BoardState(h, {
										key: 'board',
										props: {
											first: Option.match(board, {onNone: Function.constant(0), onSome: found => found.first}),
											span: Option.some(screen.directory.usagePeriod)
										},
										view: boardState =>
											NativeField(h, {
												key: 'heading',
												view: field =>
													withState(
														system,
														pulledList(h, system, {
															children: Option.isNone(state)
																? [
																		...usageSections(h, {
																			board,
																			health: pipe(
																				rings,
																				Array.map(option => {
																					const content = system
																						.Stack<never>()
																						.key(option.key)
																						.prop('spacing', 16)
																						.children(
																							system
																								.Gauge<never>()
																								.prop('value', option.fill)
																								.prop('modifiers', [gaugeStyle('circularCapacity'), tint(option.color)])
																								.children(
																									system
																										.Slot<never>()
																										.prop('name', 'currentValue')
																										.children(text(`${option.count}`))
																								),
																							titled(option.title, option.line),
																							Option.isSome(option.target) && !pane.openDirectory && chevron()
																						)
																					// What is wrong opens on a tap.
																					return Option.match(option.target, {
																						onNone: () => content.prop('modifiers', [KEPT_ROW]),
																						onSome: target =>
																							systemRow(
																								h,
																								system,
																								content,
																								{
																									active: false,
																									item: {
																										id: option.key,
																										line: option.line,
																										overline: Option.none(),
																										problem: Option.none(),
																										summary: Option.none(),
																										title: option.title,
																										trailing: Option.none()
																									},
																									select: (el, event) =>
																										option.reveals
																											? reveal.press(el, event)
																											: option.open(el, event, target)
																								},
																								{inList: true}
																							)
																					})
																				}),
																				Array.match({
																					onEmpty: () => Option.none(),
																					onNonEmpty: items => Option.some(section('health', '', items))
																				})
																			),
																			indexes,
																			open: pane.openDirectory,
																			scheme,
																			screen,
																			state: boardState
																		}),
																		add
																	]
																: Array.empty(),
															key: 'directory',
															modifiers: field.modifiers('Gateway', '', pane.openDirectory),
															press: screen.pull,
															pulling: screen.pulling,
															reveal: {request: reveal.request, section: serversSection(screen)},
															selection: Option.toArray(screen.directory.selection.id)
														}),
														state
													)
											})
									})
							}),
						// The Duo's second pane shows the newest key or server until one is chosen; folded, it is never seen unchosen. Until they are read it waits or fails as the list does.
						Option.match(screen.directory.pane, {
							onNone: () =>
								Option.match(newest(screen), {
									onNone: () =>
										pipe(
											[screen.keys, screen.servers],
											Array.findFirst(
												(read: {
													readonly problem: Option.Option<string>
													readonly retry: boolean
													readonly value: Option.Option<unknown>
												}) => Option.isNone(read.value)
											),
											Option.match({
												onNone: () =>
													unavailable(system, 'Paste a key or a server link to begin', Option.none(), 'key'),
												onSome: read => readView(screen, read)
											})
										),
									onSome: found =>
										DirectoryPane.match(found.pane, {
											Key: key =>
												Option.match(
													Option.all({
														board,
														row: pipe(
															screen.keys.rows,
															Option.getOrElse(Array.empty<KeyRow>),
															Array.findFirst(row => row.provider === key.provider)
														)
													}),
													{
														onNone: () => loading(system),
														onSome: ready => keySummary(h, {...ready, indexes, scheme, screen})
													}
												),
											Server: server => serverDetail(screen, scheme, server.id)
										})
								}),
							onSome: chosen => (detail: {openDirectory: boolean}) =>
								DirectoryPane.match(chosen, {
									Key: key =>
										keyDetail(h, screen, scheme, {
											color: systemColor(scheme, indexes[key.provider] ?? 0),
											provider: key.provider,
											// Beside the open Duo's list the range is the list's; alone, the key's page has its own.
											range: !detail.openDirectory
										}),
									Server: server => serverDetail(screen, scheme, server.id)
								})
						}),
						{
							accent: palettes[scheme].accent.gateway,
							detailTitle: pipe(
								screen.directory.pane,
								Option.match({
									// The open Duo's right half shows the newest key or server until one is chosen.
									onNone: () => Option.map(newest(screen), found => found.title),
									onSome: pane =>
										Option.some(
											DirectoryPane.match(pane, {
												Key: key => PROVIDERS[key.provider].name,
												Server: server =>
													pipe(
														screen.servers.rows,
														Option.getOrElse(Array.empty<ServerRow>),
														Array.findFirst(row => row.id === server.id),
														Option.match({onNone: Function.constant(''), onSome: row => row.item.title})
													)
											})
										)
								}),
								Option.getOrUndefined
							),
							duoArtwork: ARTWORK,
							// The account button at the top right; the range is in the list.
							list: {actions: Array.filter(account.actions, action => action.id === 'options'), choose: account.choose}
						}
					),
					...Option.toArray(accountNotice(h, ui, screen.signOutProblem)),
					updateBar(h, system)
				)
			},
			onSome: Function.identity
		})
	})
}
