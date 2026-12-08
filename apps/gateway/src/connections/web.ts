import {Array, Option} from 'effect'

import type {Html} from 'effect/ui/html'

import {row, section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {ServerRow} from './screen.ts'

// A server's logo, or a link symbol for one nobody has a logo for.
export function serverTile(h: Html.H<never>, server: ServerRow) {
	return LogoTile(h, {...Option.getOrUndefined(server.mark), symbol: 'link', tint: 'currentColor'})
}

// A server's page under its chart: each tool it lists, by the name its discovery gave.
export function serverDetail(h: Html.H<never>, names: readonly string[]) {
	return [
		Array.isReadonlyArrayNonEmpty(names) &&
			section(
				h,
				'tools',
				'Tools',
				Array.map(names, name => row(h, {id: `tool:${name}`, mono: true, name}))
			)
	]
}
