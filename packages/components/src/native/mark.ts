import {Schema} from 'effect'

import type {SFSymbol} from '#src/shared/model.ts'

// A logo stands whole on its tile, a picture or a person's is cropped to fill theirs, and words are two short lines, such as a day over its month.
export type ItemMarkKind = typeof ItemMarkKind.Type
export const ItemMarkKind = Schema.Literals(['logo', 'person', 'picture', 'symbol', 'words'])

// What stands for an item wherever the iPhone lists it: beside its row's words, in a tile or as a stop of the sidebar. The row or the stop names it for VoiceOver.
export type ItemMarkOptions = {
	readonly kind: ItemMarkKind
	// The second of the words.
	readonly line?: string | undefined
	// A white logo, which needs a dark tile in light mode.
	readonly pale?: boolean | undefined
	// Where a logo or a picture is: a file on the device, an address or inline data.
	readonly source?: string | undefined
	// The symbol itself, or the one that stands in while there is no picture.
	readonly symbol?: SFSymbol | undefined
	// The first of the words, or a person's initials until their picture is there.
	readonly text?: string | undefined
	// A symbol's own ink, such as `#30d158`; the row's by default.
	readonly tint?: string | undefined
	// The app’s own name for a picture: without a `source` the list asks for it through `wants` once it rests on screen, and one that fails is told by it.
	readonly wants?: string | undefined
}
