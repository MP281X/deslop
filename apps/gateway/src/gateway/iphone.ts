import {Array, Function, Option, pipe} from 'effect'

import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {system} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {splitPane} from '@deslop/components/native/pane'
import {NATIVE_STYLES, NativeTheme} from '@deslop/components/native/theme'
import {READY} from '@deslop/components/panes'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues, palettes} from '@deslop/components/styles'

import type {GatewayScreen} from '#app'

import type {KeyRow} from '#ai-proxy/screen.ts'
import type {ServerRow} from '#connections/screen.ts'
import {detail, home} from '#usage/iphone.ts'
import {boardOf} from '#usage/screen.ts'

// Gateway's one screen: the keys and servers over the range beside the one chosen.
export function Directory(h: PhoneHost, screen: GatewayScreen) {
	return NativeTheme(h, scheme => {
		const ui = nativeComponents<never>({hue: hues.gateway, scheme, system})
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
							title: 'Gateway',
							toolbar: screen.toolbar(false)
						},
						retry: screen.retry
					}),
					...Option.toArray(accountNotice(h, ui, screen.signOutProblem)),
					updateBar(h, system)
				)
			},
			onSome: Function.identity
		})
	})
}
