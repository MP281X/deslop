import {Option} from 'effect'

import {Modifier} from './modifiers.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {SFSymbol} from '#src/shared/model.ts'
import type {Scheme} from '#src/shared/styles.ts'
import {palettes} from '#src/shared/styles.ts'

const SIZE = 30
const TILES = {dark: '#2c2c2e', light: '#e5e5ea'} as const satisfies Record<Scheme, string>
const BACKED = '#1c1c1e'

export type LogoOptions = {
	// A small secondary SF Symbol placed at the bottom-trailing corner, such as a device icon beside a browser mark.
	readonly badge?: SFSymbol
	// A mark that needs a dark tile in light mode, such as a white logo.
	readonly pale?: boolean
	readonly scheme: Scheme
	// The official logo or app icon, as a data URL.
	readonly source?: string
	// An SF Symbol, when there is no logo.
	readonly symbol?: SFSymbol
	readonly tint: string
}

// A logo on the neutral tile every row shares, or an SF Symbol in its colour.
export function LogoTile<M>(ui: SwiftUI, options: LogoOptions) {
	const backed = options.pale === true && options.scheme === 'light'
	const tile = ui
		.Stack<M>()
		.prop('modifiers', [
			// The row already names the logo. Keep a separate device badge readable.
			Modifier.cases.accessibilityHidden.make({hidden: true}),
			Modifier.cases.frame.make({height: Option.some(SIZE), width: Option.some(SIZE)}),
			Modifier.cases.background.make({
				cornerRadius: Option.some(7),
				shape: Option.some('roundedRectangle'),
				style: backed ? BACKED : TILES[options.scheme]
			})
		])
		.children(
			Option.match(Option.fromUndefinedOr(options.source), {
				onNone: () =>
					ui
						.Image<M>()
						.prop('color', options.tint)
						.prop('size', 14)
						.prop('systemName', options.symbol ?? 'questionmark'),
				onSome: source =>
					ui.sourceImage<M>(source, [
						Modifier.cases.aspectRatio.make({contentMode: 'fit'}),
						Modifier.cases.frame.make({height: Option.some(17), width: Option.some(17)})
					])
			})
		)
	if (options.badge === undefined) return tile
	return ui
		.Overlay<M>()
		.prop('alignment', 'bottomTrailing')
		.children(
			tile,
			ui
				.Stack<M>()
				.prop('modifiers', [
					Modifier.cases.frame.make({height: Option.some(14), width: Option.some(14)}),
					Modifier.cases.background.make({
						cornerRadius: Option.some(4),
						shape: Option.some('roundedRectangle'),
						style: palettes[options.scheme].surface
					}),
					Modifier.cases.offset.make({x: 3, y: 3})
				])
				.children(ui.Image<M>().prop('color', options.tint).prop('size', 9).prop('systemName', options.badge))
		)
}
