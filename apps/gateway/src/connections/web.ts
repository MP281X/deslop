import {Array, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {ServerRow} from './screen.ts'

import {FLAG_STATES} from '#figure/web.ts'

// A server's logo: our own app's icon, the service's own, or a link where it has none.
export function serverMark(h: WebHost, server: ServerRow) {
	return LogoTile(h, {...Option.getOrUndefined(server.mark), symbol: 'link'})
}

// A server's state in a word and its colour: Connected in green, else what its flag says, with the whole reason.
export function serverState(server: ServerRow) {
	return Option.match(server.flag, {
		onNone: () => ({label: 'Connected', problem: Option.none<string>(), state: 'healthy' as const}),
		onSome: flag => ({label: flag.label, problem: server.problem, state: FLAG_STATES[flag.tone]})
	})
}

// A server's page under its chart: each tool it lists, by the name its discovery gave.
export function serverDetail(h: WebHost, names: readonly string[]) {
	return [
		Array.isReadonlyArrayNonEmpty(names) &&
			section(
				h,
				'tools',
				'Tools',
				Array.map(names, name =>
					Row.Root(h, {code: true, key: `tool:${name}`}).children(Row.Content(h).children(Row.Title(h, {text: name})))
				),
				{count: names.length}
			)
	]
}
