import {Array, Option} from 'effect'

import type {State} from '@deslop/components/tokens'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {ServerRow} from './screen.ts'

// A server's logo: our own app's icon, the service's own, or a link where it has none, with the dot of a state it is in.
export function serverMark(h: WebHost, server: ServerRow, options: {readonly state?: State} = {}) {
	return LogoTile(h, {...Option.getOrUndefined(server.mark), ...options, symbol: 'link'})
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
					Row.Root(h, {code: true, key: `tool:${name}`}).children(
						Row.Content(h).children(LogoTile(h, {symbol: 'terminal'}), Row.Title(h, {text: name}))
					)
				),
				{count: names.length}
			)
	]
}
