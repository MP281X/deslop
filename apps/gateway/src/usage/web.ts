import {Array, Option, pipe} from 'effect'

import {Empty} from '@deslop/components/web/feedback'
import type {WebHost} from '@deslop/components/web/page'
import {Cell, Table, TableGroup, TableRow} from '@deslop/components/web/table'
import type {ColumnOptions} from '@deslop/components/web/table'

import {USAGE_WORDS} from './screen.ts'
import type {UsageLine} from './screen.ts'

import type {ListedScreen} from '#identity/screen.ts'

const COLUMNS = {
	name: {label: 'Name', width: 'minmax(0, 1fr)'},
	spend: {end: true, label: 'Spend', width: 'max-content'},
	tokens: {end: true, label: 'Tokens', optional: true, width: 'max-content'}
} satisfies Record<string, ColumnOptions>

function line(h: WebHost, kind: string, found: UsageLine) {
	return TableRow(h, {key: `${kind}:${found.id}`}).children(
		Cell(h, COLUMNS.name, {name: true}).children(found.name),
		Cell(h, COLUMNS.spend).children(found.spend),
		Cell(h, COLUMNS.tokens).children(found.tokens)
	)
}

function group(h: WebHost, key: string, title: string, lines: readonly UsageLine[]) {
	return TableGroup(h, {count: lines.length, key, rows: Array.map(lines, found => line(h, key, found)), title})
}

// The window's spend and tokens: every call's, then each app's and each model's, `~` marking an uncertain figure.
export function usageTable(h: WebHost, screen: ListedScreen) {
	return pipe(
		screen.usage,
		Option.filter(usage => !usage.empty),
		Option.match({
			onNone: () => Empty(h, {symbol: 'sparkles', title: USAGE_WORDS.empty}),
			onSome: usage =>
				Table(h, {
					columns: [COLUMNS.name, COLUMNS.spend, COLUMNS.tokens],
					groups: [
						group(h, 'apps', USAGE_WORDS.apps, usage.apps),
						group(h, 'models', USAGE_WORDS.models, usage.models)
					],
					key: 'usage',
					label: USAGE_WORDS.total,
					rows: line(h, 'total', usage.total)
				})
		})
	)
}
