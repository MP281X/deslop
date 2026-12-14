import {Option, Predicate} from 'effect'

import {Modifier} from './modifiers.ts'
import type {SwiftUI} from './swift-ui.ts'

import type {SFSymbol} from '#src/shared/model.ts'
import type {Scheme} from '#src/shared/tokens.ts'
import {IPHONE_MARK, iphonePalettes} from '#src/shared/tokens.ts'

export type LogoOptions = {
	// A small secondary SF Symbol placed at the bottom-trailing corner, such as a device icon beside a browser mark.
	readonly badge?: SFSymbol
	// A letter in place of a logo, such as T for a product with no mark of its own.
	readonly letter?: string
	// A mark that needs a dark tile in light mode, such as a white logo.
	readonly pale?: boolean
	readonly scheme: Scheme
	// The official logo or app icon, as a data URL.
	readonly source?: string
	// An SF Symbol, when there is no logo.
	readonly symbol?: SFSymbol
	readonly tint: string
}

// The row already names the logo, so VoiceOver skips it. Expo UI does not pass a container's hidden state to the symbol or letter inside it, so each part says so itself. A separate device badge stays readable.
const HIDDEN = Modifier.cases.accessibilityHidden.make({hidden: true})

// A logo on the neutral 28 pt tile every row shares, as Settings leads its rows, or an SF Symbol in its colour. The row's separator starts at its text, after the tile.
export function LogoTile<M>(ui: SwiftUI, options: LogoOptions) {
	const backed = options.pale === true && options.scheme === 'light'
	const tile = ui
		.Stack<M>()
		.prop('modifiers', [
			HIDDEN,
			Modifier.cases.frame.make({height: Option.some(IPHONE_MARK.size), width: Option.some(IPHONE_MARK.size)}),
			Modifier.cases.background.make({
				cornerRadius: Option.some(IPHONE_MARK.radius),
				shape: Option.some('roundedRectangle'),
				style: backed ? iphonePalettes.dark.group : iphonePalettes[options.scheme].tile
			})
		])
		.children(
			Option.match(Option.fromUndefinedOr(options.source), {
				onNone: () =>
					Predicate.isNotUndefined(options.letter)
						? ui
								.Text<M>()
								.prop('text', options.letter)
								.prop('modifiers', [
									Modifier.cases.font.make({size: Option.some(IPHONE_MARK.letter), weight: Option.some('semibold')}),
									Modifier.cases.foregroundStyle.make({style: options.tint}),
									HIDDEN
								])
						: ui
								.Image<M>()
								.prop('systemName', options.symbol ?? 'questionmark')
								// A fixed point size: the mark keeps its 28 pt tile at every text size, as Settings does.
								.prop('modifiers', [
									Modifier.cases.font.make({size: Option.some(IPHONE_MARK.symbol)}),
									Modifier.cases.foregroundStyle.make({style: options.tint}),
									HIDDEN
								]),
				onSome: source =>
					ui.sourceImage<M>(source, [
						Modifier.cases.frame.make({height: Option.some(16), width: Option.some(16)}),
						HIDDEN
					])
			})
		)
	if (Predicate.isUndefined(options.badge)) return tile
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
						style: iphonePalettes[options.scheme].group
					}),
					Modifier.cases.offset.make({x: 3, y: 3})
				])
				.children(
					ui
						.Image<M>()
						.prop('systemName', options.badge)
						.prop('modifiers', [
							Modifier.cases.font.make({size: Option.some(9)}),
							Modifier.cases.foregroundStyle.make({style: options.tint})
						])
				)
		)
}
