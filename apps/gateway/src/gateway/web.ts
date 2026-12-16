import {String, Array, Effect, Function, Option, Predicate, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'

import {shellProblem} from '@deslop/components/shell'
import '@deslop/components/web/gateway.css'
import {Icon} from '@deslop/components/web'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {Menu} from '@deslop/components/web/controls'
import type {WebHost} from '@deslop/components/web/page'
import {stateMark} from '@deslop/components/web/row'
import {PrimaryButton, headerActions, searchField, sheet, splitPane} from '@deslop/components/web/split'

import type {GatewayScreen} from '#app'
import {GatewayRoute} from '#reads'

import {inputValue} from './shared.ts'

import type {KeyRow} from '#ai-proxy/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import {ADD, ADD_ITEMS, entryWords, entryContent} from '#entry/screen.ts'
import {boardOf} from '#usage/screen.ts'
import {detail, home} from '#usage/web.ts'

const ADD_FORM = 'gateway-add-entry'

const RetryField = Mount.make('Gateway/RetryField', {}, (node: unknown) =>
	Effect.sync(() => {
		if (node instanceof HTMLElement) {
			const dialog = node.closest('dialog')
			if (
				node.ownerDocument.activeElement === node.ownerDocument.body ||
				dialog?.contains(node.ownerDocument.activeElement) === true
			) {
				dialog?.querySelector('input')?.focus()
			}
		}
		return Component.noop
	})
)

function addField(h: WebHost, screen: GatewayScreen, field: ReturnType<typeof entryWords>) {
	return screen.directory
		.submit(h.form, 'submit', (payload: unknown) => {
			if (!Predicate.hasProperty(payload, 'fields') || !Predicate.hasProperty(payload.fields, 'entry')) {
				return Option.none<string>()
			}
			return Option.liftPredicate(payload.fields.entry, Predicate.isString)
		})
		.attrs({id: ADD_FORM, novalidate: ''})
		.class('split-add gateway-add')
		.children(
			screen.directory
				.edit(h.input, 'input', inputValue)
				.key(screen.fieldVersion)
				.attrs({
					'aria-describedby': Option.isNone(screen.fieldError) ? undefined : 'gateway-add-error',
					'aria-invalid': Option.isNone(screen.fieldError) ? undefined : 'true',
					'aria-label': field.field,
					autocapitalize: 'none',
					autocomplete: 'off',
					autofocus: '',
					enterkeyhint: 'go',
					name: 'entry',
					placeholder: field.hint,
					readonly: screen.busy || !screen.writable ? '' : undefined,
					spellcheck: 'false',
					// Masked as a key, shown as an address so a refused one can be corrected; the input keeps its text and focus as it turns.
					type: entryContent(screen.directory.entrySheet, screen.directory.draft) === 'key' ? 'password' : 'url'
				})
				.value(screen.directory.draft),
			...pipe(
				screen.fieldError,
				Option.map(text =>
					h.p
						.id('gateway-add-error')
						.attr('role', 'alert')
						.onMount(RetryField({}))
						.children(stateMark(h, 'error'), h.span.children(text))
				),
				Option.toArray
			)
		)
}

// Gateway's one screen: the keys and servers over the range beside the one chosen.
export function Directory(h: WebHost, screen: GatewayScreen) {
	const ui = webComponents<never>()
	return Option.match(shellProblem(h, ui, {...screen, selection: screen.directory.selection}), {
		onNone: () => {
			const directory = {
				board: boardOf(screen.directory.usagePeriod, {
					ai: screen.aiUsage.value,
					keys: screen.keys.value,
					mcp: screen.mcpUsage.value,
					servers: screen.servers.value
				}),
				keys: Option.getOrElse(screen.keys.rows, Array.empty<KeyRow>),
				servers: Option.getOrElse(screen.servers.rows, Array.empty<ServerRow>)
			}
			return h.div.children(
				splitPane(h, {
					app: 'gateway',
					back: Option.map(screen.directory.pane, pane => ({
						href: GatewayRoute.print(GatewayRoute.Home({search: {period: Option.some(screen.directory.period)}})),
						label: Predicate.isTagged(pane, 'Key') ? 'Keys' : 'Servers',
						press: screen.directory.selection.back,
						symbol: Predicate.isTagged(pane, 'Key') ? 'key' : 'server.rack'
					})),
					// A key or server is always open beside the list where it has room: the one chosen, else the one needing him, else the busiest key.
					beside: !screen.directory.lists.empty,
					detail: detail(h, screen, directory),
					detailKey: screen.directory.selection.id,
					list: {
						content: () => [
							h.div.class('gateway-tools').children(
								searchField(
									h,
									screen.directory
										.searchServers(h.input, 'input', inputValue)
										.attrs({
											'aria-label': 'Search servers',
											autocomplete: 'off',
											placeholder: 'Search servers…',
											type: 'search'
										})
										.value(screen.directory.serverQuery)
								),
								PrimaryButton(h, {disabled: !screen.writable || screen.busy})
									.attrs({'aria-controls': 'gateway-choices', popovertarget: 'gateway-choices'})
									.children(Icon(h, 'plus', 16), ADD, Icon(h, 'chevron.down', 14)),
								Menu(h, {choose: screen.toolbar.choose, id: 'gateway-choices', items: ADD_ITEMS, label: ADD}).attr(
									'popover',
									'auto'
								)
							),
							screen.directory.lists.empty
								? h.div
										.class('split-state')
										.attr('role', 'status')
										.children(Icon(h, 'key', 32), h.p.children('No keys or servers'))
								: home(h, screen, directory)
						],
						controls: headerActions(h, screen.toolbar),
						read: screen.directory.lists.read,
						title: 'Gateway'
					},
					notice: Option.getOrUndefined(screen.directory.lists.note),
					retry: screen.retry
				}),
				...Option.toArray(
					Option.map(screen.directory.entrySheet, entry => {
						const field = entryWords(entry)
						return sheet(h, {
							actions: [
								screen.directory
									.dismissSheet(h.button.class('split-button').attr('type', 'button').disabled(screen.busy), 'click')
									.children('Cancel'),
								PrimaryButton(h, {
									disabled: screen.busy || !screen.writable || String.isEmpty(screen.directory.draft),
									form: ADD_FORM
								}).children(screen.adding ? 'Saving…' : field.submit)
							],
							body: addField(h, screen, field),
							dismiss: screen.directory.dismissSheet,
							label: field.title,
							open: true,
							pending: screen.busy
						})
					})
				),
				...Option.toArray(accountNotice(h, screen.signOutProblem))
			)
		},
		onSome: Function.identity
	})
}
