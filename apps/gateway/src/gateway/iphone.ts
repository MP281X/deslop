import {Array, Function, Option, pipe} from 'effect'

import type {SheetOptions} from '@deslop/components/model'
import {overlay} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {Modifier} from '@deslop/components/native/modifiers'
import type {Content} from '@deslop/components/native/pane'
import {systemText} from '@deslop/components/native/recycled'
import {splitPane} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {formField} from '@deslop/components/native/writing-field'
import {READY} from '@deslop/components/panes'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues, palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'

import type {KeyRow} from '#ai-proxy/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import type {EntrySheet} from '#gateway/screen.ts'
import {ADD_LABEL, ADD_PLACEHOLDER, inputValue} from '#gateway/shared.ts'
import {detail, home} from '#usage/iphone.ts'
import {boardOf} from '#usage/screen.ts'

// The sheet that takes a pasted key or MCP server URL: the list's Add, or a key's Replace.
function entrySheet(h: PhoneHost, screen: GatewayScreen, scheme: Scheme, sheet: EntrySheet) {
	const replace = sheet === 'replace'
	return {
		body: system.Group<never>().children(
			formField(h, system, {
				disabled: screen.busy,
				input: (el, event) => screen.directory.edit(el, event, inputValue),
				key: `entry:${screen.fieldVersion}`,
				label: replace ? 'New key' : ADD_LABEL,
				placeholder: ADD_PLACEHOLDER,
				title: replace ? 'Paste the new key' : 'Paste a key or an MCP server URL',
				value: screen.directory.draft
			}),
			Option.getOrUndefined(
				Option.map(screen.fieldError, text =>
					system
						.Section<never>()
						.key('error')
						.children(
							system
								.Slot<never>()
								.prop('name', 'content')
								.children(
									systemText<never>(system, text, 'footnote').prop('modifiers', [
										Modifier.cases.foregroundStyle.make({style: palettes[scheme].error})
									])
								)
						)
				)
			)
		),
		dismiss: screen.directory.dismissSheet,
		height: 0.4,
		label: replace ? 'Replace Key' : 'Add',
		open: true,
		pending: screen.busy,
		toolbar: {
			actions: [
				{
					disabled: screen.busy || screen.directory.draft === '',
					id: 'submit-entry',
					label: replace ? 'Replace' : 'Add',
					symbol: 'checkmark' as const
				}
			],
			choose: screen.toolbar(false).choose
		}
	} satisfies SheetOptions<Content<never>>
}

function countPart(count: number, singular: string, plural: string) {
	if (count === 0) return ''
	return `${count} ${count === 1 ? singular : plural}`
}

// Gateway's one screen: the keys and servers over the range beside the one chosen.
export function Directory(h: PhoneHost, screen: GatewayScreen) {
	return NativeTheme(h, scheme => {
		const ui = nativeComponents<never>({hue: hues.gateway, scheme})
		return Option.match(shellProblem(h, ui, {...screen, selection: screen.directory.selection}, Option.none()), {
			onNone: () => {
				const directory = {
					board: boardOf(screen.directory.usagePeriod, {
						ai: screen.aiUsage.value,
						keys: screen.keys.value,
						mcp: screen.mcpUsage.value,
						servers: screen.servers.value
					}),
					hue: palettes[scheme].accent.gateway,
					keys: Option.getOrElse(screen.keys.rows, Array.empty<KeyRow>),
					servers: Option.getOrElse(screen.servers.rows, Array.empty<ServerRow>)
				}
				const toolbar = screen.toolbar(false)
				return h.view.style(NATIVE_STYLES[scheme].frame).children(
					splitPane<never>(h, system, {
						detail: detail(h, screen, scheme, directory),
						list: {
							content: () => home(h, screen, scheme, directory),
							// Until the keys or the servers are read there is nothing to list.
							read:
								Option.isSome(screen.keys.value) || Option.isSome(screen.servers.value)
									? READY
									: pipe(
											[screen.keys, screen.servers],
											Array.findFirst(read => Option.isSome(read.problem)),
											Option.getOrElse(() => ({...READY, loading: true}))
										),
							subtitle: pipe(
								[
									countPart(directory.keys.length, 'key', 'keys'),
									countPart(directory.servers.length, 'server', 'servers')
								],
								Array.filter(part => part !== ''),
								Array.join(' · '),
								Option.liftPredicate(text => text !== ''),
								Option.getOrUndefined
							),
							title: 'Gateway',
							toolbar: {
								actions: [...toolbar.actions, {id: 'add', label: 'Add', symbol: 'plus'}],
								choose: toolbar.choose
							}
						},
						retry: screen.retry
					}),
					overlay(h, system, {
						sheet: Option.getOrUndefined(
							Option.map(screen.directory.entrySheet, sheet => entrySheet(h, screen, scheme, sheet))
						)
					}),
					...Option.toArray(accountNotice(h, ui, screen.signOutProblem))
				)
			},
			onSome: Function.identity
		})
	})
}
