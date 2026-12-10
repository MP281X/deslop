import {Array, Function, Option, Predicate, pipe} from 'effect'

import {READY} from '@deslop/components/panes'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, rangeControl, section, splitPane} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {GatewayScreen} from '#app'
import {GatewayRoute} from '#reads'

import {ADD_LABEL, ADD_PLACEHOLDER, inputValue} from './shared.ts'

import type {KeyRow} from '#ai-proxy/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import {boardOf} from '#usage/screen.ts'
import {detail, home} from '#usage/web.ts'

const ADD = 'gateway-add-entry'

// The one field a key or a server's address is pasted into, with its submit button and why it was refused.
function addField(h: WebHost, screen: GatewayScreen) {
	return screen.directory
		.submit(h.form, 'submit', (payload: unknown) => {
			if (!Predicate.hasProperty(payload, 'fields') || !Predicate.hasProperty(payload.fields, 'entry')) {
				return Option.none<string>()
			}
			return Option.liftPredicate(payload.fields.entry, Predicate.isString)
		})
		.attr('id', ADD)
		.class('split-add')
		.children(
			screen.directory
				.edit(h.input, 'input', inputValue)
				.key(screen.fieldVersion)
				.attrs({
					'aria-describedby': Option.isNone(screen.fieldError) ? undefined : 'gateway-add-error',
					'aria-invalid': Option.isNone(screen.fieldError) ? undefined : 'true',
					'aria-label': ADD_LABEL,
					autocapitalize: 'none',
					autocomplete: 'off',
					disabled: screen.busy ? '' : undefined,
					enterkeyhint: 'go',
					name: 'entry',
					placeholder: ADD_PLACEHOLDER,
					spellcheck: 'false',
					type: 'password'
				})
				.value(screen.directory.draft),
			h.button
				.class('split-button')
				.attrs({form: ADD, type: 'submit'})
				.disabled(screen.busy || screen.directory.draft === '')
				.children(screen.adding ? 'Saving…' : 'Add'),
			...pipe(
				screen.fieldError,
				Option.map(text => h.p.id('gateway-add-error').attr('role', 'alert').children(text)),
				Option.toArray
			)
		)
}

// Gateway's one screen: the keys and servers over the range beside the one chosen.
export function Directory(h: WebHost, screen: GatewayScreen) {
	const ui = webComponents<never>({hue: hues.gateway})
	return Option.match(shellProblem(h, ui, {...screen, selection: screen.directory.selection}, Option.none()), {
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
			const toolbar = screen.toolbar(true)
			return h.div.children(
				splitPane(h, {
					back: Option.map(screen.directory.pane, () => ({
						href: GatewayRoute.print(GatewayRoute.Home({search: {period: Option.some(screen.directory.period)}})),
						press: screen.directory.selection.back
					})),
					detail: detail(h, screen, directory),
					list: {
						content: () => [home(h, screen, directory), section(h, 'add', '', addField(h, screen))],
						controls: [
							rangeControl(h, {choose: toolbar.choose, ranges: TimeFrame.literals, selected: screen.directory.period}),
							headerActions(h, toolbar)
						],
						// Until the keys or the servers are read there is nothing to list.
						read:
							Option.isSome(screen.keys.value) || Option.isSome(screen.servers.value)
								? READY
								: pipe(
										[screen.keys, screen.servers],
										Array.findFirst(read => Option.isSome(read.problem)),
										Option.getOrElse(() => ({...READY, loading: true}))
									),
						title: 'Gateway'
					},
					retry: screen.retry
				}),
				...Option.toArray(accountNotice(h, ui, screen.signOutProblem))
			)
		},
		onSome: Function.identity
	})
}
