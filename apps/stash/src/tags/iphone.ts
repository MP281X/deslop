import {Option, Schema, pipe} from 'effect'

import type {SFSymbol} from '@deslop/components/model'
import {system} from '@deslop/components/native/swift-ui'
import {LogoTile} from '@deslop/components/native/tile'
import type {Scheme} from '@deslop/components/tokens'

import {TagSymbol, tagSymbolOf} from '#notes/contract.ts'
import type {TagName} from '#notes/contract.ts'

// The symbol a tag's row wears: the one the organizer stored when it is one the app draws, else the stable mark for its name.
export function tagSymbol(tag: TagName, stored: Option.Option<string>): SFSymbol {
	return pipe(
		stored,
		Option.filter(found => Schema.is(TagSymbol)(found)),
		Option.getOrElse(() => tagSymbolOf(tag))
	) satisfies SFSymbol
}

// A tag's mark, drawn as the system draws a symbol in a tile.
export function tagMark(scheme: Scheme, symbol: SFSymbol, tint: string) {
	return LogoTile<never>(system, {scheme, symbol, tint})
}
