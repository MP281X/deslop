import {Option} from 'effect'

import type {Html} from 'effect/ui/html'

import {row, section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'
import {countFormat} from '@deslop/runtime/shared/format'

import type {ServerRow} from './screen.ts'

// A server's logo, or a link symbol for one nobody has a logo for.
export function serverTile(h: Html.H<never>, server: ServerRow) {
	return LogoTile(h, {...Option.getOrUndefined(server.mark), symbol: 'link', tint: 'currentColor'})
}

// A server's page under its chart: how many tools it offers.
export function serverDetail(h: Html.H<never>, tools: number) {
	return [section(h, 'tools', '', row(h, {id: 'tools', name: 'Tools', value: countFormat.format(tools)}))]
}
