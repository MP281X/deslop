import {Predicate} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {Mark} from '@deslop/components/web/status'

import {sourceMark} from './shared.ts'

// An app's logo, or a terminal glyph where it has none.
export function appMark(h: WebHost, app: string) {
	const source = sourceMark(app)
	return Mark(h, {pixel: true, symbol: 'terminal', ...(Predicate.isUndefined(source) ? {} : {source})})
}
