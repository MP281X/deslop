import {Option} from 'effect'

import type {ExpoUi} from './expo-ui.ts'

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
export function LogoTile<M>(ui: ExpoUi, options: LogoOptions) {
	const backed = options.pale === true && options.scheme === 'light'
	const tile = ui
		.Stack<M>()
		.prop('modifiers', [
			{$type: 'frame', height: SIZE, width: SIZE},
			{
				$type: 'background',
				cornerRadius: 7,
				shape: 'roundedRectangle',
				style: {color: backed ? BACKED : TILES[options.scheme], type: 'color'}
			}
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
						{$type: 'aspectRatio', contentMode: 'fit'},
						{$type: 'frame', height: 17, width: 17}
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
					{$type: 'frame', height: 14, width: 14},
					{
						$type: 'background',
						cornerRadius: 4,
						shape: 'roundedRectangle',
						style: {color: palettes[options.scheme].surface, type: 'color'}
					},
					{$type: 'offset', x: 3, y: 3}
				])
				.children(ui.Image<M>().prop('color', options.tint).prop('size', 9).prop('systemName', options.badge))
		)
}
