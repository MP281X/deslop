import {Array, Option, Struct} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {list, row, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

// Every HTTPS address under the service it reaches. A row selects its service as the overview's rows do, so folded the service's page pushes over the list and open it shows beside it; two addresses of one service select it together.
export function exposuresList(screen: DeployScreen, theme: Theme, layout: ColumnLayout) {
	return list<never>(system, {
		key: 'exposures',
		rows: [
			section<never>(
				system,
				'https',
				'HTTPS',
				Array.isReadonlyArrayEmpty(screen.exposures)
					? row<never>(system, theme, {id: 'empty', name: 'No exposures'})
					: Array.map(screen.exposures, site =>
							row<never>(system, theme, {
								id: site.id,
								mark: LogoTile<never>(system, {
									...site.mark,
									scheme: theme.scheme,
									state: site.state.state,
									symbol: 'globe'
								}),
								name: site.host,
								subtitle: Option.getOrUndefined(site.line),
								subtitleColor:
									site.state.state === 'healthy' ? undefined : iphonePalettes[theme.scheme][site.state.state],
								value: site.state.text,
								wrap: true
							}).prop('modifiers', [
								Modifier.cases.rowAnchor.make({key: site.id}),
								Modifier.cases.tag.make({tag: site.opens}),
								Modifier.cases.contentShape.make({shape: 'rectangle'})
							])
						)
			)
		],
		selection: {
			id: shownItem<string>({
				beside: layout.beside,
				chosen: screen.selection.id,
				opensOn: Option.map(Array.head(screen.exposures), Struct.get('opens'))
			}),
			select: screen.chosen
		}
	})
}
