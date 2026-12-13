import {Option} from 'effect'

import type {View} from 'effect/ui'

import type {Press, SymbolName} from '@deslop/components/model'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN, RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import type {RowMark} from '@deslop/components/web/split'

import type {GatewayScreen} from '#app'

import {paneId} from '#gateway/screen.ts'
import type {DirectoryPane} from '#gateway/screen.ts'
import type {Flag} from '#gateway/shared.ts'

// A row's one answer to what it needs, as its glyph and word in the app's hue.
export function inlineAction(
	h: WebHost,
	options: {readonly disabled: boolean; readonly label: string; readonly symbol: SymbolName},
	press: Press
) {
	return press(h.button.class('gateway-act').attr('type', 'button').disabled(options.disabled), 'click').children(
		Icon(h, options.symbol, 16),
		options.label
	)
}

// A list's title with what its rows' numbers count at the trailing edge.
export function counted(h: WebHost, key: string, title: string, unit: string, rows: View.Input<never>) {
	return h.div
		.key(key)
		.class('split-section gateway-section')
		.children(h.h2.children(title, h.small.children(unit)), h.div.attr('role', 'list').children(rows))
}

// A key or server as one line that opens its page: its name, then its tail or why it needs him, then its number or the one action that answers it.
export function compactRow(
	h: WebHost,
	screen: GatewayScreen,
	shown: Option.Option<DirectoryPane>,
	pane: DirectoryPane,
	options: {
		readonly action: Option.Option<View.Input<never>>
		readonly flag: Option.Option<Flag>
		readonly name: string
		readonly note: Option.Option<string>
		readonly problem: Option.Option<string>
		readonly value: string
	}
) {
	const id = paneId(pane)
	const mark: RowMark = Option.isSome(screen.directory.pane) ? 'chosen' : 'shown'
	const active = Option.exists(shown, found => paneId(found) === id) ? mark : undefined
	const aside = Option.match(options.flag, {
		onNone: () => Option.map(options.note, note => h.span.class('gateway-tail').children(note)),
		onSome: flag =>
			Option.some(
				h.span
					.class('gateway-flag')
					.attrs({'data-tone': flag.tone, title: Option.getOrUndefined(options.problem)})
					.children(
						Option.getOrUndefined(Option.map(flag.symbol, symbol => Icon(h, symbol, 16))),
						flag.label,
						// The whole reason for a screen reader, where the flag says it in a word.
						Option.getOrUndefined(
							Option.map(options.problem, problem => h.span.class('gateway-hidden').children(`, ${problem}`))
						)
					)
			)
	})
	return h.div
		.key(id)
		.class('split-row gateway-row')
		.attrs({'data-active': active, role: 'listitem'})
		.children(
			screen.directory
				.open(RowLink(h, Option.some(screen.directory.href(pane))).class('split-row-label'), ROW_OPEN, pane)
				.attr('aria-current', active === 'chosen' ? 'true' : undefined)
				.children(
					h.span.class('split-name').children(options.name),
					Option.getOrUndefined(aside),
					Option.isNone(options.action) && h.span.class('gateway-value').children(options.value)
				),
			Option.getOrUndefined(options.action)
		)
}
