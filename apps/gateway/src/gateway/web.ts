import {String, Array, Effect, Function, Option, Predicate, pipe} from 'effect'

import {Component, Mount} from 'effect/ui'

import '@deslop/components/web/gateway.css'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, rangeControl, section, sheet, splitPane} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'
import {GatewayRoute} from '#reads'

import {ADD_LABEL, ADD_PLACEHOLDER, inputValue} from './shared.ts'

import {PROVIDERS} from '#ai-proxy/screen.ts'
import type {KeyRow} from '#ai-proxy/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import {entryContent} from '#entry/screen.ts'
import {boardOf} from '#usage/screen.ts'
import {detail, home} from '#usage/web.ts'

const ADD = 'gateway-add-entry'

const RetryField = Mount.make('Gateway/RetryField', {}, (node: unknown) =>
	Effect.sync(() => {
		if (node instanceof HTMLElement) {
			const form = node.closest('form')
			if (
				node.ownerDocument.activeElement === node.ownerDocument.body ||
				form?.contains(node.ownerDocument.activeElement) === true
			) {
				form?.querySelector('input')?.focus()
			}
		}
		return Component.noop
	})
)

// The one field a key or a server's address is pasted into, with its submit button and why it was refused.
function addField(h: WebHost, screen: GatewayScreen) {
	const entry = Option.getOrUndefined(screen.directory.entrySheet)
	const replacing =
		Predicate.isNotUndefined(entry) && Predicate.isTagged(entry, 'Replace') ? PROVIDERS[entry.provider] : undefined
	const label = Predicate.isUndefined(replacing) ? 'Add' : 'Replace'
	return screen.directory
		.submit(h.form, 'submit', (payload: unknown) => {
			if (!Predicate.hasProperty(payload, 'fields') || !Predicate.hasProperty(payload.fields, 'entry')) {
				return Option.none<string>()
			}
			return Option.liftPredicate(payload.fields.entry, Predicate.isString)
		})
		.attr('id', ADD)
		.class('split-add gateway-add')
		.children(
			screen.directory
				.edit(h.input, 'input', inputValue)
				.key(screen.fieldVersion)
				.attrs({
					'aria-describedby': Option.isNone(screen.fieldError) ? undefined : 'gateway-add-error',
					'aria-invalid': Option.isNone(screen.fieldError) ? undefined : 'true',
					'aria-label': Predicate.isUndefined(replacing) ? ADD_LABEL : `New ${replacing.name} key`,
					autocapitalize: 'none',
					autocomplete: 'off',
					autofocus: Predicate.isUndefined(entry) ? undefined : '',
					enterkeyhint: 'go',
					name: 'entry',
					placeholder: Predicate.isUndefined(replacing) ? ADD_PLACEHOLDER : `Paste ${replacing.prefix}…`,
					readonly: screen.busy || !screen.writable ? '' : undefined,
					spellcheck: 'false',
					// Masked as a key, shown as an address so a refused one can be corrected; the input keeps its text and focus as it turns.
					type: entryContent(screen.directory.entrySheet, screen.directory.draft) === 'key' ? 'password' : 'url'
				})
				.value(screen.directory.draft),
			h.button
				.class('split-button')
				.attrs({form: ADD, type: 'submit'})
				.disabled(screen.busy || !screen.writable || String.isEmpty(screen.directory.draft))
				.children(screen.adding ? 'Saving…' : label),
			...pipe(
				screen.fieldError,
				Option.map(text => h.p.id('gateway-add-error').attr('role', 'alert').onMount(RetryField({})).children(text)),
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
					back: Option.map(screen.directory.pane, () => ({
						href: GatewayRoute.print(GatewayRoute.Home({search: {period: Option.some(screen.directory.period)}})),
						press: screen.directory.selection.back
					})),
					detail: detail(h, screen, directory),
					detailKey: screen.directory.selection.id,
					list: {
						content: () => [
							home(h, screen, directory),
							Option.isNone(screen.directory.entrySheet) && section(h, 'add', '', addField(h, screen))
						],
						controls: [
							rangeControl(h, {
								choose: screen.toolbar.choose,
								ranges: TimeFrame.literals,
								selected: screen.directory.period
							}),
							headerActions(h, screen.toolbar)
						],
						read: screen.directory.lists.read,
						subtitle: Option.getOrUndefined(screen.directory.lists.note),
						title: 'Gateway'
					},
					retry: screen.retry,
					workspace: 'gateway'
				}),
				...Option.toArray(
					Option.map(screen.directory.entrySheet, entry =>
						sheet(h, {
							actions: screen.directory
								.dismissSheet(h.button.class('split-button').attr('type', 'button').disabled(screen.busy), 'click')
								.children('Cancel'),
							body: addField(h, screen),
							dismiss: screen.directory.dismissSheet,
							label: Predicate.isTagged(entry, 'Replace') ? `Replace ${PROVIDERS[entry.provider].name} key` : ADD_LABEL,
							open: true,
							pending: screen.busy
						})
					)
				),
				...Option.toArray(accountNotice(h, screen.signOutProblem))
			)
		},
		onSome: Function.identity
	})
}
