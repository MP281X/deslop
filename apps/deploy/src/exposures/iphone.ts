import {Array, Option} from 'effect'

import {list, row, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'

import type {DeployScreen} from '#app'

// The Exposures page, as the web lists it: every HTTPS address under the service it reaches, who reaches it, or why the machine does not serve it in its state's ink. A tap opens the service. An empty page is the workspace's.
export function exposuresList(screen: DeployScreen, theme: Theme) {
	return list<never>(system, {
		key: 'exposures',
		rows: section<never>(
			system,
			'https',
			'HTTPS',
			Array.map(screen.exposures, site =>
				row<never>(system, theme, {
					id: site.id,
					mark: LogoTile<never>(system, {...site.mark, scheme: theme.scheme, symbol: 'globe'}),
					name: site.host,
					// Several addresses can reach one service: each row keeps its own place and selects the service.
					selects: site.opens,
					subtitle: Option.getOrUndefined(site.line),
					subtitleColor: site.state.state === 'healthy' ? undefined : iphonePalettes[theme.scheme][site.state.state],
					value: site.state.text
				})
			),
			{count: screen.exposures.length}
		),
		selection: {id: screen.selection.id, select: screen.chosen}
	})
}
