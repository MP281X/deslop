import {Array, Boolean, Function, Option, Predicate, Record, pipe} from 'effect'

import {gaugeStyle, tint} from '@expo/ui/swift-ui/modifiers'

import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {section, system, text, titled} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {failed, loading, noteSplit, unavailable, withState} from '@deslop/components/native/navigation'
import {pulledList} from '@deslop/components/native/refresh'
import {NativeField} from '@deslop/components/native/search-binding'
import {NativeTheme, nativeStyles} from '@deslop/components/native/theme'
import {formField} from '@deslop/components/native/writing-field'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues, palettes} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'

import type {GatewayScreen} from '#app'

import {ADD_LABEL, ADD_PLACEHOLDER, DirectoryPane, inputValue} from './screen.ts'

import {keyDetail} from '#ai-proxy/iphone.ts'
import {providerName} from '#ai-proxy/screen.ts'
import {serverDetail} from '#connections/iphone.ts'
import {keySummary, usageSections} from '#usage/iphone.ts'
import {boardOf, colorIndexes, failedFill, failing} from '#usage/screen.ts'

// Gateway's icon, rasterized for the open Duo's split view.
const ARTWORK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEsAAABOCAMAAABfXRtrAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAADAUExURQAAABERIiIiMzMzREREREREVVVVZmZVZmZmZmZmdyIiIjMzVVVVdzMzM0REZqpmiMx3mUQzRIhVZqpVd5lVd5lmd4hVd1VEZlUiRGYzVapmd913mbt3mXdVd2YiRJlVZt2ImZlmiIhmd7t3iHdVZt2IqplEZrtmiMx3iIhEZndEVXczVWYzRFUiM8yImd2Zqu6ZqjMiRFVEVVUzVTMiMxEiImZEVXdEZmZVdxEREUQzVap3iAAAAFUzRBEiMwAAEcAKnvoAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oMAg0NJnuJ3y0AAAMKSURBVFjD7ZhtV5swGIZJYmjBrcVCLX2xxVVErGur67qxue3//6vlhdIAEQJhZ2fn7P7gB0+8fK7kyWOsYfyJAJ4uUBChC4zxBdQGQYhNs9fvW6YmCwBkmqZlYYQQtLVQCGMCMjFGpDyotWPgwrKsfh/DLBosIkjsTiBs4va1AZTakaBLbL5jZG0WPQKe9+1MKQtf8q4Q0soUoMFgQLQu6WGKsBamrC6SgZVntTKlG8VgA7OEa2wKqCarjbW/ninTHJg9swtT1g9DZ2h2YwqvRq43Hl9PujC1fX86my9uzC5MfX85dZ3FohNT3/dX8yBwbscf9E0pi8Kc9Z22KWOFwdB119pnylmhe+9FUTTWMz2xPBL3wRnqmIosz40fdbo3x/I2T/eeN75taVpg+bR7H1qallnL6aalqXCOQwJbPX0kODVTIGeR/opCx3WdbbzZLP16U+lfVd73c2cb7nZBsNttt2sqWm06YF/7xYdIeoeiyAn2JLv9PpyN60wt9n7AGMr3a+U+0NJY9rWm6fsByFmkUd2hw2n7t00tFvz8DCtZJNFsRk13JdNs9vbpSWbvhyoW6fuZc1IVTbPZK4BqWUQqlpieZ68665H+ZOyVTIXZe2bZdnVdvs+lcqbTZTp7o97LZJJtVukyFVlGenw50+lp9nqj0eiTHCRjse8VTSPeg3zNAX62pfdbxjJKpmFuT+03RoWUZRRNQ9maYq6Oo0hY9+UFCr/lbKrCgujrYi6su8NCzwimCizyoOstAmHdkXSNsBeZaVDLAvRxeL0O0nXu6vhcamZuGqmwEMI363VA18Xx4wHm68pMV7WshLLQt5fJd7IuvjoceBO+lo5agfXKCiPpXR+nP+BPVhVIiixDhXWGoeyKgUS5B8swCFMY/3/5l9GWRfY/sRmN2oEkUb9n0iSAmrKyXuUr1Fnc1JbaNWfxDxeMjljV+c/6a6yK2ds0lbO3Kap69jaIyuxtwKqfvYpRnL1KUZ29zWDVs1cZpjB7VaMye9VTP3ubmtpadjnTjj7V/efyG3KCsTMTbZJeAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTEyLTAyVDEzOjEzOjM4KzAwOjAwXwKEWQAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMi0wMlQxMzoxMzozOCswMDowMC5fPOUAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTItMDJUMTM6MTM6MzgrMDA6MDB5Sh06AAAAAElFTkSuQmCC'

// A ring with its number inside and what it counts beside it.
function ring(key: string, fill: number, count: number, title: string, line: string, color: string) {
	return system
		.Stack<never>()
		.key(key)
		.prop('spacing', 16)
		.children(
			system
				.Gauge<never>()
				.prop('value', fill)
				.prop('modifiers', [gaugeStyle('circularCapacity'), tint(color)])
				.children(
					system
						.Slot<never>()
						.prop('name', 'currentValue')
						.children(text(`${count}`))
				),
			titled(title, line)
		)
}

// The keys and servers over the range, as the home's one list; a key or server opens beside it on the open Duo and over it otherwise.
export function Directory(h: PhoneHost, screen: GatewayScreen) {
	return NativeTheme(h, scheme => {
		const ui = nativeComponents<never>({hue: hues.gateway, scheme, system})
		const problem = shellProblem(h, ui, {...screen, selection: screen.directory.selection})
		if (problem !== undefined) return problem
		const board = boardOf(screen.directory.period, {
			ai: screen.aiUsage.value,
			keys: screen.keys.value,
			mcp: screen.mcpUsage.value,
			servers: screen.servers.value
		})
		const indexes = Option.match(Option.fromUndefinedOr(board), {
			onNone: Record.empty<string, number>,
			onSome: colorIndexes
		})
		// Until the keys or servers are read there is nothing to list: one spinner, or the one failure with Retry when it can be asked for again.
		const state = Boolean.match(screen.keys.value !== undefined || screen.servers.value !== undefined, {
			onFalse: () =>
				pipe(
					[screen.keys, screen.servers],
					Array.findFirst(read => read.problem !== undefined),
					Option.match({
						onNone: () => loading(system),
						onSome: read => {
							if (read.retry) return failed(system, read.problem ?? '', screen.retry)
							return unavailable(system, read.problem ?? '', undefined, undefined, 'exclamationmark.triangle')
						}
					})
				),
			onTrue: Function.constUndefined
		})
		// What stands and what does not: the connected servers and the accepted keys, each as a ring.
		const down = Array.length(Array.filter(screen.servers.value ?? [], failing))
		const refused = Array.length(Array.filter(screen.keys.rows ?? [], row => row.refused))
		const rings = [
			...Array.match(screen.servers.value ?? [], {
				onEmpty: Array.empty,
				onNonEmpty: servers => [
					ring(
						'servers',
						1 - failedFill(servers),
						servers.length - down,
						'Servers',
						Boolean.match(down === 0, {
							onFalse: () => `${down} failing of ${servers.length}`,
							onTrue: () => `All ${servers.length} connected`
						}),
						Boolean.match(down === 0, {
							onFalse: Function.constant(palettes[scheme].error),
							onTrue: () => systemColor(scheme, 3)
						})
					)
				]
			}),
			...Array.match(screen.keys.rows ?? [], {
				onEmpty: Array.empty,
				onNonEmpty: keys => [
					ring(
						'keys',
						(keys.length - refused) / keys.length,
						keys.length - refused,
						'Keys',
						Boolean.match(refused === 0, {
							onFalse: () => `${refused} refused of ${keys.length}`,
							onTrue: () => `All ${keys.length} accepted`
						}),
						Boolean.match(refused === 0, {
							onFalse: Function.constant(palettes[scheme].error),
							onTrue: () => systemColor(scheme, 3)
						})
					)
				]
			})
		]
		// The field that adds a key or an MCP server, at the foot of the list: the keyboard fits a pasted link and its Go key saves.
		const add = formField(h, system, {
			disabled: screen.busy,
			events: field =>
				screen.directory.submit(
					screen.directory.focus(screen.directory.focus(field, 'focus', true), 'blur', false),
					'globalEvent',
					payload => {
						if (Predicate.hasProperty(payload, 'onSubmit')) return screen.directory.draft
						return undefined
					}
				),
			footer:
				screen.fieldError ??
				Boolean.match(screen.adding, {onFalse: Function.constUndefined, onTrue: Function.constant('Saving…')}),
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
		return h.view.style(nativeStyles(scheme).frame).children(
			noteSplit(
				h,
				system,
				screen.directory.selection,
				openDirectory =>
					BoardState(h, {
						key: 'board',
						props: {first: board?.first ?? 0},
						view: boardState =>
							NativeField(h, {
								key: 'heading',
								view: field =>
									withState(
										system,
										pulledList(h, system, {
											children: Boolean.match(state === undefined, {
												onFalse: Array.empty,
												onTrue: () => [
													...usageSections(h, {
														board,
														health: Array.match(rings, {
															onEmpty: Function.constUndefined,
															onNonEmpty: items => section('health', '', items)
														}),
														indexes,
														open: openDirectory,
														scheme,
														screen,
														state: boardState
													}),
													add
												]
											}),
											key: 'directory',
											modifiers: field.modifiers('Gateway', '', openDirectory),
											press: screen.pull,
											pulling: screen.pulling,
											selection: Array.fromNullishOr(screen.directory.selection.id)
										}),
										state
									)
							})
					}),
				// The Duo's second pane shows the first key, else the first server, until one is chosen; folded, it is never seen unchosen.
				Option.match(Option.fromUndefinedOr(screen.directory.pane), {
					onNone: () =>
						Option.match(Option.fromUndefinedOr(screen.keys.rows?.[0]), {
							onNone: () =>
								Option.match(Option.fromUndefinedOr(screen.servers.rows?.[0]), {
									onNone: () =>
										unavailable(system, 'Paste a key or a server link to begin', undefined, undefined, 'key'),
									onSome: row => serverDetail(screen, scheme, row.id)
								}),
							onSome: row =>
								Option.match(Option.fromUndefinedOr(board), {
									onNone: () => loading(system),
									onSome: found => keySummary(h, {board: found, indexes, row, scheme, screen})
								})
						}),
					onSome: pane =>
						DirectoryPane.match(pane, {
							Key: key =>
								keyDetail(h, screen, scheme, {
									color: systemColor(scheme, indexes[key.provider] ?? 0),
									provider: key.provider
								}),
							Server: server => serverDetail(screen, scheme, server.id)
						})
				}),
				{
					accent: palettes[scheme].accent.gateway,
					detailTitle: pipe(
						Option.fromUndefinedOr(screen.directory.pane),
						Option.match({
							// The open Duo's right half shows the first key, else the first server, until one is chosen.
							onNone: () =>
								Option.fromUndefinedOr(screen.keys.rows?.[0]?.item.title ?? screen.servers.rows?.[0]?.item.title),
							onSome: pane =>
								Option.some(
									DirectoryPane.match(pane, {
										Key: key => providerName(key.provider),
										Server: server =>
											pipe(
												screen.servers.rows ?? [],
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
			accountNotice(h, ui, screen.signOutProblem),
			updateBar(h, system)
		)
	})
}
