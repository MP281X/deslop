import {Array} from 'effect'

import type {WebHost} from '@deslop/components/web/page'

import type {Festival} from './shared.ts'

export function directions(h: WebHost, festival: Festival) {
	return h.nav
		.attr('aria-label', 'Informazioni sulla festa')
		.children(Array.map(festival.links, link => h.a.key(link.url).attr('href', link.url).children(link.label)))
}
