import {Array, Option, Predicate, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {readLayouts, webComponents} from '@deslop/components/web/components'
import {ListDetail} from '@deslop/components/web/list-detail'

import type {GatewayScreen} from '#app'

import {ADD_LABEL, ADD_PLACEHOLDER, DirectoryPane, entriesOf, inputValue} from './screen.ts'

import {keyDetail, keyRow, logos, webSection} from '#ai-proxy/web.ts'
import type {WebLeaf, WebUi} from '#ai-proxy/web.ts'
import {serverDetail, serverRow} from '#connections/web.ts'
import {attentionOf} from '#usage/screen.ts'
import {GatewayHeader, ProblemHeader, UsageHome} from '#usage/web.ts'
import icon from '#web/icon.svg'

const ADD = 'gateway-add-entry'
const FORM = {alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: 8, padding: 8} as const
const FIELD = {flex: 1, minWidth: 0} as const

type Out = View.Content<never>

function readNotice(
	host: Html.H<never>,
	ui: WebUi,
	screen: GatewayScreen,
	read: {problem: Option.Option<string>; retry: boolean}
) {
	return pipe(
		read.problem,
		Option.map(text =>
			ui.notice(
				host,
				text,
				Option.liftPredicate(screen.retry, () => read.retry)
			)
		),
		Option.toArray
	)
}

// The directory of keys and servers drawn for the web: the home's hard header over the list and detail.
export function Directory(h: Html.H<never>, screen: GatewayScreen) {
	const stale = Array.some(
		[screen.servers, screen.keys, screen.directory.key],
		(read: {readonly problem: Option.Option<string>; readonly value: Option.Option<unknown>}) =>
			Option.isSome(read.value) && Option.isSome(read.problem)
	)
	const base = webComponents<never>({hue: hues.gateway})
	const ui = {
		...base,
		...readLayouts<never>({stale}),
		board: (host, current) => UsageHome(host, current, {logos, mark: icon}),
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
		mark: Option.some(icon),
		// One form: the field, its submit button and what is happening to it.
		pasteField: (host, current) =>
			current.directory
				.submit(host.form, 'submit', (payload: unknown) => {
					if (!Predicate.hasProperty(payload, 'fields') || !Predicate.hasProperty(payload.fields, 'entry')) {
						return Option.none<string>()
					}
					return Option.liftPredicate(payload.fields.entry, Predicate.isString)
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
									'aria-describedby': Option.isNone(current.fieldError) ? undefined : 'gateway-add-error',
									'aria-invalid': Option.isNone(current.fieldError) ? undefined : 'true',
									'aria-label': ADD_LABEL,
									autocapitalize: 'none',
									autocomplete: 'off',
									disabled: current.busy ? '' : undefined,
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
							label: current.adding ? 'Saving…' : 'Add',
							// The form submits; this is never pressed.
							press: current.back
						}),
						current.adding && host.progress.attr('aria-label', 'Saving…')
					]),
					...pipe(
						current.fieldError,
						Option.map(text => host.p.id('gateway-add-error').attr('role', 'alert').children(text)),
						Option.toArray
					)
				)
	} satisfies WebUi
	return Option.getOrElse(
		shellProblem<Html.H<never>, WebLeaf, Out>(
			h,
			ui,
			{...screen, selection: screen.directory.selection},
			Option.some(ProblemHeader(h, screen, icon))
		),
		() => {
			if (screen.home.open) return ui.board(h, screen)
			const directory = screen.directory
			const entries = entriesOf({keys: screen.keys.rows, servers: screen.servers.rows}, directory.open)
			const keys = attentionOf(entries.keys)
			const servers = attentionOf(entries.servers)
			return ui.listDetail(h, {
				detail: {
					content: Option.match(directory.pane, {
						onNone: () => [ui.empty(h, {line: 'Select a key or server', mark: ''})],
						onSome: pane =>
							DirectoryPane.match(pane, {
								Key: key => keyDetail(h, ui, screen, key),
								Server: server => serverDetail(h, screen, ui, server.id)
							})
					}),
					state: {state: 'ready'}
				},
				list: {
					bottom: ui.view(h, {key: 'add-entry'}, [ui.pasteField(h, screen)]),
					rows: () => [
						...webSection(h, ui, 'attention', 'Needs attention', [
							...Array.map(keys, item =>
								keyRow(h, ui, item.row, {
									active: Option.contains(directory.selection.id, item.entry.id),
									href: directory.href(DirectoryPane.cases.Key.make({provider: item.row.provider})),
									select: (el, event) => item.entry.press(el, event)
								})
							),
							...Array.map(servers, item => serverRow(h, screen, ui, item.row, item.entry)),
							...(Array.isReadonlyArrayEmpty(keys)
								? Array.empty<WebLeaf>()
								: [ui.paragraph(h, 'Paste a new key below to replace a refused one.', false)])
						]),
						...readNotice(h, ui, screen, screen.keys),
						...readNotice(h, ui, screen, screen.servers)
					],
					state: {state: 'ready'},
					title: 'Gateway',
					toolbar: screen.toolbar(true),
					top: ui.view(
						h,
						{key: 'directory-status'},
						pipe(
							screen.signOutProblem,
							Option.map(text => ui.notice(h, text, Option.none())),
							Option.toArray
						)
					)
				},
				selection: directory.selection
			})
		}
	)
}
