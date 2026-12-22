import {Array, Option} from 'effect'

import {noneOf} from '@deslop/components/format'
import {sectionOf} from '@deslop/components/sections'
import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Chip, Mark} from '@deslop/components/web/status'
import {Cell, Meta, Table, TableRow, Text} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import type {readPage} from '#workspace/screen.ts'
import {SECTIONS} from '#workspace/screen.ts'

const COLUMNS = {
	host: {label: 'Address', width: 'minmax(0, 1fr)'},
	state: {label: 'State', width: 'max-content'}
} satisfies Record<string, ColumnOptions>

// The Exposures page: every HTTPS address, who reaches it and its state, or why the machine does not serve it. A row opens its service beside the list.
export function exposuresList(h: WebHost, screen: Pick<ReturnType<typeof readPage>, 'exposures'>) {
	if (Array.isReadonlyArrayEmpty(screen.exposures)) {
		return Empty(h, {symbol: sectionOf(SECTIONS, 'exposures').symbol, title: noneOf('exposures')})
	}
	return Table(h, {
		columns: [COLUMNS.host, COLUMNS.state],
		headless: true,
		key: 'exposures',
		label: sectionOf(SECTIONS, 'exposures').label,
		rows: Array.map(screen.exposures, site => {
			const name = Text(h, {text: site.host})
			return TableRow(h, {key: site.id}).children(
				Cell(h, COLUMNS.host, {name: true}).children(
					Mark(h, {...site.mark, symbol: 'globe'}),
					name,
					Option.getOrUndefined(Option.map(site.line, line => Meta(h, line)))
				),
				Cell(h, COLUMNS.state).children(
					Chip(h, {label: site.state.text, tone: site.state.state === 'healthy' ? undefined : site.state.state})
				)
			)
		})
	})
}
