import {Option} from 'effect'

import type {View} from 'effect/ui'

import type {Press, SymbolName} from '@deslop/components/model'
import {Icon} from '@deslop/components/web'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {designTile} from '@deslop/components/web/styles/tile'

import type {GatewayScreen} from '#app'

import {paneId} from '#gateway/screen.ts'
import type {DirectoryPane} from '#gateway/screen.ts'
import type {Flag} from '#gateway/shared.ts'

// A row's one answer to what it needs, as its glyph and word in the app's hue.
export function inlineAction(
	h: WebHost,
	options: {readonly disabled: boolean; readonly label: string; readonly name: string; readonly symbol: SymbolName},
	press: Press
) {
	return press(
		h.button
			.class('gateway-act')
			.attrs({'aria-label': `${options.label} ${options.name}`, type: 'button'})
			.disabled(options.disabled),
		'click'
	).children(Icon(h, options.symbol, 16), options.label)
}

// A list's title with what its rows' numbers count over their column at the trailing edge.
export function counted(h: WebHost, key: string, title: string, unit: string, rows: View.Input<never>) {
	return h.div
		.key(key)
		.class('split-section gateway-section')
		.attr('data-slot', 'section')
		.children(
			h.h2.attr('data-slot', 'heading').children(title, h.small.attr('aria-hidden', 'true').children(unit)),
			h.div.attrs({'aria-label': title, role: 'list'}).children(rows)
		)
}

// A key's mark where no provider logo is bundled: the lock on the same neutral tile a server's logo sits on.
export function keyMark(h: WebHost) {
	return h.span
		.class('design-tile gateway-mark')
		.style(designTile)
		.attr('aria-hidden', 'true')

		.children(Icon(h, 'lock', 16))
}

// A key or server as one line that opens its page: its logo and name, then its tail or why it needs him, then its number or the one action that answers it in the same trailing column.
export function compactRow(
	h: WebHost,
	screen: GatewayScreen,
	pane: DirectoryPane,
	options: {
		readonly action: Option.Option<View.Input<never>>
		readonly flag: Option.Option<Flag>
		readonly mark: View.Input<never>
		readonly name: string
		readonly note: Option.Option<string>
		readonly problem: Option.Option<string>
		readonly value: string
	}
) {
	const id = paneId(pane)
	const aside = Option.match(options.flag, {
		onNone: () => Option.map(options.note, note => h.span.class('gateway-tail').children(note)),
		onSome: flag =>
			Option.some(
				Row.Status(h, {tone: flag.tone === 'quiet' ? 'secondary' : flag.tone})
					.class('gateway-flag')
					.attr('title', Option.getOrUndefined(options.problem))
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
	return Row.Root(h, {key: id})
		.class('gateway-row')
		.children(
			Row.Content(h, {
				current: Option.exists(screen.directory.pane, found => paneId(found) === id),
				target: {
					href: screen.directory.href(pane),
					open: (link: ReturnType<typeof RowLink<never>>) => screen.directory.open(link, ROW_OPEN, pane)
				}
			})
				.class('gateway-row-content')
				.children(
					options.mark,
					Row.Title(h, {text: options.name}).class('gateway-row-title'),
					Option.getOrUndefined(aside),
					Option.isNone(options.action) && h.span.class('gateway-value').children(options.value)
				),
			Option.getOrUndefined(options.action)
		)
}
