import {Array} from 'effect'

import {linkRow, section} from '@deslop/components/native/pane'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'

import type {Festival} from './shared.ts'

export function links(festival: Festival, theme: Theme) {
	return section<string>(
		system,
		'links',
		'Informazioni',
		Array.map(festival.links, link =>
			linkRow<string>(system, theme, {id: link.url, name: link.label, opens: 'outside'}, el =>
				el.on('buttonPress', link.url)
			)
		)
	)
}
