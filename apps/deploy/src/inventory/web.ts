import {Option} from 'effect'

import type {Figure} from '@deslop/components/format'
import {Icon} from '@deslop/components/web'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {visuallyHidden} from '@deslop/components/web/styles'

import {Mark} from './screen.ts'

// A workload's 16 px mark: its app's pixel icon, a letter on a tile, or a symbol in the secondary ink.
export function markView(h: WebHost, mark: Mark) {
	return Mark.match(mark, {
		Icon: icon => h.img.class('deploy-mark').attrs({alt: '', height: '16', src: icon.source, width: '16'}),
		Letter: letter => h.span.class('deploy-letter').attr('aria-hidden', 'true').children(letter.letter),
		Symbol: symbol => h.span.class('deploy-symbol').children(Icon(h, symbol.symbol, 16))
	})
}

// A column's figure, its column named for VoiceOver; a dash where the range read nothing, its unit slot kept so the digits stay on one edge.
export function figureCell(h: WebHost, column: string, figure: Option.Option<Figure>, slot: Figure['slot']) {
	return h.span
		.class('deploy-figure')
		.children(
			h.span.style(visuallyHidden).children(`${column} `),
			Option.match(figure, {
				onNone: () =>
					h.span
						.class('design-figure deploy-none')
						.attr('data-slot', slot)
						.children('—', h.i.attr('aria-hidden', 'true').children(' ')),
				onSome: found => Row.Figure(h, found)
			})
		)
}
