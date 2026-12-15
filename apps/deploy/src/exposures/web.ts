import {Array, Option} from 'effect'

import {colors} from '@deslop/components/tokens'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {list, section} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'

import type {DeployScreen} from '#app'

import {opening} from '#machine/web.ts'

// The Exposures page: every HTTPS address under the service it reaches, who reaches it, or why the machine does not serve it in its colour. A row opens its service beside the list.
export function exposuresList(h: WebHost, screen: DeployScreen) {
	return list(h, {
		key: 'exposures',
		rows: [
			Array.isReadonlyArrayNonEmpty(screen.exposures)
				? section(
						h,
						'https',
						'HTTPS',
						Array.map(screen.exposures, site => {
							const open = opening(screen, site.opens)
							return Row.Root(h, {key: site.id}).children(
								Row.Content(h, {current: open.active, target: open.link}).children(
									LogoTile(h, {...site.mark, symbol: 'globe'}),
									Row.Labels(h).children(
										Row.Title(h, {text: site.host}),
										Option.getOrUndefined(
											Option.map(site.line, line =>
												Row.Line(h, {wrap: true})
													.style(site.state.state === 'healthy' ? {} : {color: colors[site.state.state]})
													.children(line)
											)
										)
									),
									Row.Value(h, {text: site.state.text})
								)
							)
						}),
						{count: screen.exposures.length}
					)
				: Row.Root(h, {key: 'empty'}).children(Row.Content(h).children(Row.Title(h, {text: 'No exposures'})))
		]
	})
}
