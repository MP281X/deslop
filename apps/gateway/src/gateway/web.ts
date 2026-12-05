import {Array, Option, Predicate} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {sectionRows} from '@deslop/components/components'
import type {Absent} from '@deslop/components/model'
import {shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {Icon, ListDetail} from '@deslop/components/web'
import {readLayouts, webComponents} from '@deslop/components/web/components'
import {HomeMark} from '@deslop/components/web/header'

import type {GatewayScreen} from '#app'

import {ADD_LABEL, ADD_PLACEHOLDER, DirectoryPane, entriesOf, inputValue} from './screen.ts'

import {ledgerSheet} from '#ai-metering/web.ts'
import {keyDetail, keyRow, logos} from '#ai-proxy/web.ts'
import type {WebLeaf, WebUi} from '#ai-proxy/web.ts'
import {serverDetail, serverRow} from '#connections/web.ts'
import {UsageHome} from '#usage/web.ts'
import icon from '#web/icon.svg'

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

// The directory of keys and servers drawn for the web: the home's page, then the list and detail.
export function Directory(h: Html.H<never>, screen: GatewayScreen) {
	const stale = Array.some(
		[screen.servers, screen.keys, screen.mcpUsage, screen.aiUsage, screen.directory.key],
		read => read.value !== undefined && read.problem !== undefined
	)
	const ui = {
		...webComponents<never>({hue: hues.gateway}),
		...readLayouts<never>(stale),
		board: (host, current) => UsageHome(host, current, {logos, mark: icon}),
		listDetail: (host, options) =>
			ListDetail(host, {
				...options,
				keepListFooterVisible: true,
				// The workspace bar outlives the list, so the directory's status stays beside the title.
				list: {...options.list, badge: options.list.top, bottom: undefined, top: undefined},
				...(options.list.bottom !== undefined && {listFooter: options.list.bottom}),
				stale,
				workspaceBar: 'always'
			}),
		logos,
		mark: icon,
		pasteField: (host, current) =>
			current.directory
				.submit(host.form, 'submit', (payload: unknown) => {
					if (!Predicate.hasProperty(payload, 'fields') || !Predicate.hasProperty(payload.fields, 'entry')) {
						return undefined
					}
					if (Predicate.isString(payload.fields.entry)) return payload.fields.entry
					return undefined
				})
				.children(
					host.label.class('design-key-list-field').children(
						Icon(host, 'link', 17),
						current.directory
							.edit(host.input, 'input', inputValue)
							.key(current.fieldVersion)
							.class('design-key-list-paste')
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
					),
					current.fieldError !== undefined &&
						host.p
							.class('design-key-list-alert')
							.id('gateway-add-error')
							.attr('role', 'alert')
							.children(current.fieldError)
				)
	} satisfies WebUi
	const problem = shellProblem<Html.H<never>, WebLeaf, Out>(h, ui, {...screen, selection: screen.directory.selection})
	if (problem !== undefined) return problem
	if (screen.home.open) return ui.board(h, screen)
	const directory = screen.directory
	const entries = entriesOf({keys: screen.keys.rows, servers: screen.servers.rows}, directory.open)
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
			bottom: ui.view(h, {key: 'add-entry', style: {padding: 8}}, [ui.pasteField(h, screen)]),
			commands: [...Array.map(entries.keys, item => item.entry), ...Array.map(entries.servers, item => item.entry)],
			// The mark opens the usage home again, as it opened this list from it.
			leading: Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(ui.mark), source =>
					HomeMark(
						h,
						{choose: screen.toolbar(true).choose, id: 'board', label: 'Usage'},
						ui.image(h, {pixel: true, size: 22, source})
					)
				)
			),
			rows: () => [
				...sectionRows<Html.H<never>, WebLeaf, Out>(h, ui, 'keys', 'AI keys', [
					...Array.map(entries.keys, item =>
						keyRow(h, ui, item.row, directory.selection.id === item.entry.id, (el, event) =>
							item.entry.press(el, event)
						)
					),
					...readNotice(h, ui, screen, screen.keys)
				]),
				...sectionRows<Html.H<never>, WebLeaf, Out>(h, ui, 'servers', 'MCP servers', [
					...Array.map(entries.servers, item => serverRow(h, screen, ui, item.row, item.entry)),
					...readNotice(h, ui, screen, screen.servers)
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
