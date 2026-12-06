import type {Native} from '@effect/ui-native'

import {Array, Boolean, Function, Option, Predicate, String, pipe} from 'effect'

import type {View} from 'effect/ui'

import {paneChildren} from '@deslop/components/model'
import type {Absent, ToolbarAction} from '@deslop/components/model'
import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {hosted} from '@deslop/components/native/expo-ui'
import {noteSplit, unavailable} from '@deslop/components/native/navigation'
import {systemText} from '@deslop/components/native/recycled'
import {pulledList} from '@deslop/components/native/refresh'
import {NO_SEPARATOR} from '@deslop/components/native/row-action'
import {NativeTheme} from '@deslop/components/native/theme'
import {formField} from '@deslop/components/native/writing-field'
import {shellProblem} from '@deslop/components/shell'
import {hues, palettes} from '@deslop/components/styles'
import {TimeFrame, timeFrameLabel, timeFrameMenu} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'

import {ADD_LABEL, DirectoryPane, entriesOf, inputValue} from './screen.ts'

import {ledgerSheet} from '#ai-metering/iphone.ts'
import {keyDetail, keyRow, listSection, marks, system} from '#ai-proxy/iphone.ts'
import type {PhoneLeaf, PhoneUi} from '#ai-proxy/iphone.ts'
import {serverDetail, serverRow} from '#connections/iphone.ts'
import {UsageBoard} from '#usage/iphone.ts'
import {attentionOf} from '#usage/screen.ts'

// Gateway's icon, rasterized for the Duo rail and the split view.
const ARTWORK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEsAAABOCAMAAABfXRtrAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAADAUExURQAAABERIiIiMzMzREREREREVVVVZmZVZmZmZmZmdyIiIjMzVVVVdzMzM0REZqpmiMx3mUQzRIhVZqpVd5lVd5lmd4hVd1VEZlUiRGYzVapmd913mbt3mXdVd2YiRJlVZt2ImZlmiIhmd7t3iHdVZt2IqplEZrtmiMx3iIhEZndEVXczVWYzRFUiM8yImd2Zqu6ZqjMiRFVEVVUzVTMiMxEiImZEVXdEZmZVdxEREUQzVap3iAAAAFUzRBEiMwAAEcAKnvoAAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oMAg0NJnuJ3y0AAAMKSURBVFjD7ZhtV5swGIZJYmjBrcVCLX2xxVVErGur67qxue3//6vlhdIAEQJhZ2fn7P7gB0+8fK7kyWOsYfyJAJ4uUBChC4zxBdQGQYhNs9fvW6YmCwBkmqZlYYQQtLVQCGMCMjFGpDyotWPgwrKsfh/DLBosIkjsTiBs4va1AZTakaBLbL5jZG0WPQKe9+1MKQtf8q4Q0soUoMFgQLQu6WGKsBamrC6SgZVntTKlG8VgA7OEa2wKqCarjbW/ninTHJg9swtT1g9DZ2h2YwqvRq43Hl9PujC1fX86my9uzC5MfX85dZ3FohNT3/dX8yBwbscf9E0pi8Kc9Z22KWOFwdB119pnylmhe+9FUTTWMz2xPBL3wRnqmIosz40fdbo3x/I2T/eeN75taVpg+bR7H1qallnL6aalqXCOQwJbPX0kODVTIGeR/opCx3WdbbzZLP16U+lfVd73c2cb7nZBsNttt2sqWm06YF/7xYdIeoeiyAn2JLv9PpyN60wt9n7AGMr3a+U+0NJY9rWm6fsByFmkUd2hw2n7t00tFvz8DCtZJNFsRk13JdNs9vbpSWbvhyoW6fuZc1IVTbPZK4BqWUQqlpieZ68665H+ZOyVTIXZe2bZdnVdvs+lcqbTZTp7o97LZJJtVukyFVlGenw50+lp9nqj0eiTHCRjse8VTSPeg3zNAX62pfdbxjJKpmFuT+03RoWUZRRNQ9maYq6Oo0hY9+UFCr/lbKrCgujrYi6su8NCzwimCizyoOstAmHdkXSNsBeZaVDLAvRxeL0O0nXu6vhcamZuGqmwEMI363VA18Xx4wHm68pMV7WshLLQt5fJd7IuvjoceBO+lo5agfXKCiPpXR+nP+BPVhVIiixDhXWGoeyKgUS5B8swCFMY/3/5l9GWRfY/sRmN2oEkUb9n0iSAmrKyXuUr1Fnc1JbaNWfxDxeMjljV+c/6a6yK2ds0lbO3Kap69jaIyuxtwKqfvYpRnL1KUZ29zWDVs1cZpjB7VaMye9VTP3ubmtpadjnTjj7V/efyG3KCsTMTbZJeAAAAJXRFWHRkYXRlOmNyZWF0ZQAyMDI2LTEyLTAyVDEzOjEzOjM4KzAwOjAwXwKEWQAAACV0RVh0ZGF0ZTptb2RpZnkAMjAyNi0xMi0wMlQxMzoxMzozOCswMDowMC5fPOUAAAAodEVYdGRhdGU6dGltZXN0YW1wADIwMjYtMTItMDJUMTM6MTM6MzgrMDA6MDB5Sh06AAAAAElFTkSuQmCC'

type Out = View.Content<never>

function readNotice(
	host: Native.H<never>,
	ui: PhoneUi,
	screen: GatewayScreen,
	read: {problem: string | Absent; retry: boolean}
) {
	return Array.map(Option.toArray(Option.fromUndefinedOr(read.problem)), text =>
		hosted(
			host,
			system,
			ui.notice(host, text, Option.getOrUndefined(Option.liftPredicate(screen.retry, () => read.retry)))
		)
	)
}

// What stands in a section while its rows are unread, when they failed, or when there are none.
function readState(
	host: Native.H<never>,
	ui: PhoneUi,
	screen: GatewayScreen,
	read: {problem: string | Absent; retry: boolean; rows: readonly unknown[] | Absent},
	empty: string
) {
	if (read.problem !== undefined && read.rows === undefined) {
		if (read.retry) return [unavailable(system, read.problem, 'Retry', screen.retry)]
		return [unavailable(system, read.problem)]
	}
	if (read.problem !== undefined) return readNotice(host, ui, screen, read)
	if (read.rows === undefined) return [system.Progress<never>()]
	if (Array.isReadonlyArrayEmpty(read.rows)) return [systemText<never>(system, empty, 'subheadline')]
	return []
}

// The directory of keys and servers drawn for the iPhone: the home's rail, then the list and detail.
export function Directory(h: Native.H<never>, screen: GatewayScreen) {
	return NativeTheme(h, scheme => {
		const components = nativeComponents<never>({hue: hues.gateway, scheme})
		const drawing: PhoneUi = {
			...components,
			board: (host, current) =>
				UsageBoard(host, {
					icon: ARTWORK,
					logos: marks(scheme),
					notice: (text, retry) =>
						hosted(
							host,
							system,
							components.notice(
								host,
								text,
								Boolean.match(retry, {onFalse: Function.constUndefined, onTrue: Function.constant(current.retry)})
							)
						),
					scheme,
					screen: current,
					system
				}),
			listDetail: (host, options) => {
				const directory = screen.directory
				const toolbar = options.list.toolbar
				function controls(edge: boolean) {
					if (toolbar === undefined) return undefined
					const menus = Array.filter(toolbar.actions, action => action.id !== 'range' && action.id !== 'copy')
					const copy = Array.findFirst(toolbar.actions, action => action.id === 'copy')
					const more = Array.findFirst(menus, action => action.id === 'options')
					const overflow = {
						id: 'native-more',
						label: 'Gateway controls',
						menu: [...Option.toArray(copy), ...(Option.getOrUndefined(more)?.menu ?? [])],
						symbol: 'ellipsis'
					} satisfies ToolbarAction
					return {
						actions: [
							...Boolean.match(edge, {
								onFalse: () => [
									{
										id: 'range',
										label: `Range: ${directory.period}`,
										menu: timeFrameMenu(directory.period, Function.identity),
										symbol: 'clock' as const
									}
								],
								onTrue: () =>
									Array.map(TimeFrame.literals, frame => ({
										id: frame,
										label: timeFrameLabel(frame),
										nativeText: frame,
										selected: frame === directory.period
									}))
							}),
							// Always listed, so typing in the field never rebuilds the controls and drops its focus.
							{
								disabled: screen.busy || String.trim(directory.draft) === '',
								id: 'submit-entry',
								label: 'Submit entry',
								symbol: 'checkmark' as const
							},
							overflow
						],
						choose: toolbar.choose
					}
				}

				const rows = paneChildren(options.list.rows?.(options.selection.id, false, false))
				// The status follows the open pane: a phone shows the detail instead of the list.
				const selected = options.selection.id !== undefined
				const status = options.list.top
				const sheet = ledgerSheet(host, screen, drawing, scheme)
				const detail = Boolean.match(options.detail === undefined, {
					onFalse: () =>
						system.Scroll<never>().children(
							system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 12)
								.prop('modifiers', [{$type: 'padding', all: 16}])
								.children(
									selected && status !== undefined && hosted(host, system, status),
									Array.map(paneChildren(options.detail?.content), row => hosted(host, system, row))
								)
						),
					onTrue: () => unavailable(system, 'Select a key or server')
				})
				return host.view.style({flex: 1}).children(
					noteSplit(
						host,
						system,
						options.selection,
						open => {
							const heading = Boolean.match(open, {
								onFalse: () => [{$type: 'navigationTitle', title: options.list.title}],
								onTrue: Array.empty
							})
							return pulledList(host, system, {
								children: [
									!selected && status !== undefined && hosted(host, system, status),
									...rows,
									options.list.bottom
								],
								key: 'directory',
								modifiers: [{$type: 'listStyle', style: 'plain'}, NO_SEPARATOR, ...heading, {$type: 'keyboardDismiss'}],
								press: screen.pull,
								pulling: screen.pulling,
								selection: Array.fromNullishOr(options.selection.id)
							})
						},
						detail,
						{
							accent: palettes[scheme].accent.gateway,
							detailTitle: pipe(
								Array.findFirst(options.list.commands ?? [], item => item.id === options.selection.id),
								Option.map(item => item.label),
								Option.getOrUndefined
							),
							duoArtwork: ARTWORK,
							duoToolbar: controls(true),
							list: controls(false),
							// The icon opens the usage home again, as it opened this list from it.
							rail: {choose: screen.toolbar(false).choose, icon: {id: 'board', label: 'Usage', source: ARTWORK}}
						}
					),
					sheet !== undefined &&
						system.Host<never>().style({height: 1, position: 'absolute', width: 1}).children(sheet),
					updateBar(host, system)
				)
			},
			logos: marks(scheme),
			mark: undefined,
			pasteField: (host, current) =>
				formField(host, system, {
					disabled: current.busy,
					events: field =>
						current.directory.submit(
							current.directory.focus(current.directory.focus(field, 'focus', true), 'blur', false),
							'globalEvent',
							payload => {
								if (Predicate.hasProperty(payload, 'onSubmit')) return current.directory.draft
								return undefined
							}
						),
					footer:
						current.fieldError ??
						Boolean.match(current.adding, {onFalse: Function.constUndefined, onTrue: Function.constant('Saving…')}),
					input: (el, event) => current.directory.edit(el, event, inputValue),
					key: 'add-entry',
					keyboard: 'url',
					label: ADD_LABEL,
					placeholder: ADD_LABEL,
					secret: true,
					submit: true,
					title: 'Add',
					value: current.directory.draft
				})
		}
		const problem = shellProblem<Native.H<never>, PhoneLeaf, Out>(h, drawing, {
			...screen,
			selection: screen.directory.selection
		})
		if (problem !== undefined) return problem
		if (screen.home.open) return drawing.board(h, screen)
		const entries = entriesOf({keys: screen.keys.rows, servers: screen.servers.rows}, screen.directory.open)
		const keys = attentionOf(entries.keys)
		const servers = attentionOf(entries.servers)
		return drawing.listDetail(h, {
			detail: {
				content: Option.match(Option.fromUndefinedOr(screen.directory.pane), {
					onNone: () => [drawing.empty(h, {line: 'Select a key or server', mark: ''})],
					onSome: pane =>
						DirectoryPane.match(pane, {
							Key: key => keyDetail(h, drawing, screen, scheme, key),
							Server: server => [
								...readNotice(h, drawing, screen, screen.mcpUsage),
								...serverDetail(h, screen, drawing, scheme, server.id)
							]
						})
				}),
				state: {state: 'ready'}
			},
			list: {
				bottom: drawing.pasteField(h, screen),
				commands: [...Array.map(entries.keys, item => item.entry), ...Array.map(entries.servers, item => item.entry)],
				leading: Option.getOrUndefined(
					Option.map(Option.fromUndefinedOr(drawing.mark), source => drawing.image(h, {pixel: true, size: 22, source}))
				),
				rows: () => [
					...Boolean.match(Array.isReadonlyArrayEmpty([...keys.needs, ...servers.needs]), {
						onFalse: () => [
							listSection(
								'attention',
								'Needs attention',
								[
									...Array.map(keys.needs, item => keyRow(h, scheme, item.row, item.entry)),
									...Array.map(servers.needs, item => serverRow(h, screen, scheme, item.row, item.entry))
								],
								Boolean.match(Array.isReadonlyArrayEmpty(keys.needs), {
									onFalse: Function.constant('Paste a new key below to replace a refused one.'),
									onTrue: Function.constUndefined
								})
							)
						],
						onTrue: Array.empty
					}),
					listSection('keys', 'AI keys', [
						...Array.map(keys.quiet, item => keyRow(h, scheme, item.row, item.entry)),
						...readState(h, drawing, screen, screen.keys, 'No keys yet')
					]),
					listSection('servers', 'MCP servers', [
						...Array.map(servers.quiet, item => serverRow(h, screen, scheme, item.row, item.entry)),
						...readState(h, drawing, screen, screen.servers, 'No MCP servers yet')
					])
				],
				state: {state: 'ready'},
				title: 'Gateway',
				toolbar: screen.toolbar(drawing.mark !== undefined),
				// A list row only while there is a status to show: an empty one leaves a blank band under the title.
				top: pipe(
					Array.getSomes([Option.fromUndefinedOr(screen.copyFeedback), Option.fromUndefinedOr(screen.signOutProblem)]),
					Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
					Option.map(texts =>
						drawing.view(
							h,
							{key: 'directory-status'},
							Array.map(texts, text => drawing.notice(h, text))
						)
					),
					Option.getOrUndefined
				)
			},
			selection: screen.directory.selection
		})
	})
}
