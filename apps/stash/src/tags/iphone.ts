import type {Option} from 'effect'

import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import {iphonePalettes} from '@deslop/components/tokens'
import type {Scheme} from '@deslop/components/tokens'

import {tagMarkOf} from './screen.ts'

import type {TagName} from '#notes/contract.ts'

// A tag's mark, drawn as the system draws a symbol in a tile, in its topic's tone.
export function tagMark(scheme: Scheme, tag: TagName, stored: Option.Option<string>) {
	const mark = tagMarkOf(tag, stored)
	return LogoTile<never>(system, {scheme, symbol: mark.symbol, tint: iphonePalettes[scheme][mark.tone]})
}
