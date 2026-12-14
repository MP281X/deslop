import {Option, Predicate} from 'effect'

import type {View} from 'effect/ui'

import {Icon} from '@deslop/components/web'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import type {Tone} from '@deslop/components/web/row'

import type {GatewayScreen} from '#app'

import {paneId} from '#gateway/screen.ts'
import type {DirectoryPane} from '#gateway/screen.ts'

export function counted(h: WebHost, key: string, title: string, unit: string, rows: View.Input<never>) {
	return h.div
		.key(key)
		.class('split-section gateway-section')
		.children(
			h.h2.children(title, h.span.children(unit)),
			h.div.attrs({'aria-label': title, role: 'list'}).children(rows)
		)
}

export function problemLabel(h: WebHost, problem: string, tone: Tone) {
	return Row.Status(h, {tone})
		.class('gateway-problem')
		.children(
			tone !== 'secondary' && Icon(h, tone === 'warning' ? 'exclamationmark.triangle' : 'xmark.octagon', 14),
			h.span.children(problem)
		)
}

export function compactRow(
	h: WebHost,
	screen: GatewayScreen,
	pane: DirectoryPane,
	options: {
		readonly action?: View.Input<never>
		readonly mark: View.Input<never>
		readonly name: string
		readonly note?: string
		readonly problem: Option.Option<string>
		readonly tone: Tone
		readonly value: string
	}
) {
	const id = paneId(pane)
	return Row.Root(h, {key: id})
		.class('gateway-row')
		.children(
			Row.Content(h, {
				current: Option.exists(screen.directory.pane, found => paneId(found) === id),
				target: {
					href: screen.directory.href(pane),
					open: (link: ReturnType<typeof RowLink<never>>) => screen.directory.open(link, ROW_OPEN, pane)
				}
			}).children(
				options.mark,
				h.span
					.class('gateway-name')
					.children(
						Row.Title(h, {text: options.name}),
						Option.match(options.problem, {
							onNone: () =>
								Predicate.isNotUndefined(options.note) && h.span.class('gateway-tail').children(options.note),
							onSome: problem => problemLabel(h, problem, options.tone)
						})
					)
			),
			options.action,
			Row.Value(h, {text: options.value, tone: options.value === '0' ? 'secondary' : undefined})
		)
}
