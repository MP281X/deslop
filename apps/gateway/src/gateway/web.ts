import {Array, Boolean, Function, Option, Predicate} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {Absent} from '@deslop/components/model'
import {shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {ListDetail} from '@deslop/components/web'
import {readLayouts, webComponents} from '@deslop/components/web/components'

import type {GatewayScreen} from '#app'

import {ADD_LABEL, ADD_PLACEHOLDER, DirectoryPane, entriesOf, inputValue} from './screen.ts'

import {ledgerSheet} from '#ai-metering/web.ts'
import {keyDetail, keyRow, logos, webSection} from '#ai-proxy/web.ts'
import type {WebLeaf, WebUi} from '#ai-proxy/web.ts'
import {serverDetail, serverRow} from '#connections/web.ts'
import {attentionOf} from '#usage/screen.ts'
import {GatewayHeader, ProblemHeader, UsageHome} from '#usage/web.ts'
import icon from '#web/icon.svg'

const ADD = 'gateway-add-entry'
const FORM = {alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 8, padding: 8} as const
const FIELD = {flex: 1, minWidth: 0} as const

function attributeWhen<A extends string>(condition: boolean, value: A) {
	if (condition) return value
	return undefined
}

type Out = View.Content<never>

function readNotice(
	host: Html.H<never>,
	ui: WebUi,
	screen: GatewayScreen,
	read: {problem: string | Absent; retry: boolean}
) {
	return Array.map(Option.toArray(Option.fromUndefinedOr(read.problem)), text =>
		ui.notice(host, text, Option.getOrUndefined(Option.liftPredicate(screen.retry, () => read.retry)))
	)
}

// What stands in a section until its rows are read, or when it has none.
function sectionState(
	host: Html.H<never>,
	ui: WebUi,
	read: {problem: string | Absent; rows: readonly unknown[] | Absent},
	empty: string
) {
	if (read.rows === undefined) {
		return Boolean.match(read.problem === undefined, {
			onFalse: Array.empty<WebLeaf>,
			onTrue: () => [ui.message(host, 'Loading…', [])]
		})
	}
	return Boolean.match(Array.isReadonlyArrayEmpty(read.rows), {
		onFalse: Array.empty<WebLeaf>,
		onTrue: () => [ui.paragraph(host, empty)]
	})
}

// The directory of keys and servers drawn for the web: the home's hard header over the list and detail.
export function Directory(h: Html.H<never>, screen: GatewayScreen) {
	const stale = Array.some(
		[screen.servers, screen.keys, screen.mcpUsage, screen.aiUsage, screen.directory.key],
		read => read.value !== undefined && read.problem !== undefined
	)
	const base = webComponents<never>({hue: hues.gateway})
	const ui = {
		...base,
		...readLayouts<never>(stale),
		board: (host, current) =>
			UsageHome(host, current, {logos, mark: icon, sheet: ledgerSheet(host, current, {...base, logos})}),
		listDetail: (host, options) =>
			ListDetail(host, {
				...options,
				header: cells => GatewayHeader(host, screen, icon, [], cells),
				keepListFooterVisible: true,
				...(options.list.bottom !== undefined && {listFooter: options.list.bottom}),
				list: {...options.list, bottom: undefined},
				stale
			}),
		logos,
		mark: icon,
		// One form: the field, its submit button and what is happening to it.
		pasteField: (host, current) =>
			current.directory
				.submit(host.form, 'submit', (payload: unknown) => {
					if (!Predicate.hasProperty(payload, 'fields') || !Predicate.hasProperty(payload.fields, 'entry')) {
						return undefined
					}
					if (Predicate.isString(payload.fields.entry)) return payload.fields.entry
					return undefined
				})
				.attr('id', ADD)
				.children(
					base.view(host, {style: FORM}, [
						base.view(host, {style: FIELD}, [
							current.directory
								.edit(host.input, 'input', inputValue)
								.key(current.fieldVersion)
								.class('design-field')
								.attrs({
									'aria-describedby': attributeWhen(current.fieldError !== undefined, 'gateway-add-error'),
									'aria-invalid': attributeWhen(current.fieldError !== undefined, 'true'),
									'aria-label': ADD_LABEL,
									autocapitalize: 'none',
									autocomplete: 'off',
									disabled: attributeWhen(current.busy, ''),
									enterkeyhint: 'go',
									name: 'entry',
									placeholder: ADD_PLACEHOLDER,
									spellcheck: 'false',
									type: 'password'
								})
								.value(current.directory.draft)
						]),
						base.button(host, {
							disabled: current.busy || current.directory.draft === '',
							form: ADD,
							label: Boolean.match(current.adding, {
								onFalse: Function.constant('Add'),
								onTrue: Function.constant('Saving…')
							}),
							// The form submits; this is never pressed.
							press: current.back
						}),
						current.adding && host.progress.attr('aria-label', 'Saving…')
					]),
					current.fieldError !== undefined &&
						host.p.id('gateway-add-error').attr('role', 'alert').children(current.fieldError)
				)
	} satisfies WebUi
	const problem = shellProblem<Html.H<never>, WebLeaf, Out>(
		h,
		ui,
		{...screen, selection: screen.directory.selection},
		ProblemHeader(h, screen, icon)
	)
	if (problem !== undefined) return problem
	if (screen.home.open) return ui.board(h, screen)
	const directory = screen.directory
	const entries = entriesOf({keys: screen.keys.rows, servers: screen.servers.rows}, directory.open)
	const keys = attentionOf(entries.keys)
	const servers = attentionOf(entries.servers)
	function keyEntries(items: typeof entries.keys) {
		return Array.map(items, item =>
			keyRow(h, ui, item.row, {
				active: directory.selection.id === item.entry.id,
				href: directory.href(DirectoryPane.cases.Key.make({provider: item.row.provider})),
				select: (el, event) => item.entry.press(el, event)
			})
		)
	}
	function serverEntries(items: typeof entries.servers) {
		return Array.map(items, item => serverRow(h, screen, ui, item.row, item.entry))
	}
	return ui.listDetail(h, {
		detail: {
			content: Option.match(Option.fromUndefinedOr(directory.pane), {
				onNone: () => [ui.empty(h, {line: 'Select a key or server', mark: ''})],
				onSome: pane =>
					DirectoryPane.match(pane, {
						Key: key => keyDetail(h, ui, screen, key),
						Server: server => [...readNotice(h, ui, screen, screen.mcpUsage), ...serverDetail(h, screen, ui, server.id)]
					})
			}),
			state: {state: 'ready'}
		},
		list: {
			bottom: ui.view(h, {key: 'add-entry'}, [ui.pasteField(h, screen)]),
			commands: [...Array.map(entries.keys, item => item.entry), ...Array.map(entries.servers, item => item.entry)],
			rows: () => [
				...webSection(h, ui, 'attention', 'Needs attention', [
					...keyEntries(keys.needs),
					...serverEntries(servers.needs),
					...Boolean.match(Array.isReadonlyArrayEmpty(keys.needs), {
						onFalse: () => [ui.paragraph(h, 'Paste a new key below to replace a refused one.')],
						onTrue: Array.empty<WebLeaf>
					})
				]),
				...webSection(h, ui, 'keys', 'AI keys', [
					...keyEntries(keys.quiet),
					...readNotice(h, ui, screen, screen.keys),
					...sectionState(h, ui, screen.keys, 'No keys yet. Paste one below.')
				]),
				...webSection(h, ui, 'servers', 'MCP servers', [
					...serverEntries(servers.quiet),
					...readNotice(h, ui, screen, screen.servers),
					...sectionState(h, ui, screen.servers, 'No MCP servers yet. Paste a URL below.')
				])
			],
			state: {state: 'ready'},
			title: 'Gateway',
			toolbar: screen.toolbar(true),
			top: ui.view(
				h,
				{key: 'directory-status'},
				Array.map(
					Array.getSomes([Option.fromUndefinedOr(screen.copyFeedback), Option.fromUndefinedOr(screen.signOutProblem)]),
					text => ui.notice(h, text)
				)
			)
		},
		selection: directory.selection,
		sheet: ledgerSheet(h, screen, ui)
	})
}
