import {Array, Number, Option, String, pipe} from 'effect'

// A Swift label drawn as its symbol alone, and the symbol a control names.
const SWIFT_SYMBOL_ONLY = /\.labelStyle\(\.iconOnly\)/u
const SWIFT_SYMBOL = /systemImage:\s*"(?<symbol>[^"]+)"/u

// The standard system controls whose symbol alone says what they do, as iOS draws them: Close, Back, a disclosure's chevrons, Share and the keyboard's Dismiss. Every other action shows its word beside its symbol.
export const SYSTEM_CONTROL_SYMBOLS = [
	'chevron.backward',
	'chevron.down',
	'chevron.up',
	'keyboard.chevron.compact.down',
	'square.and.arrow.up',
	'xmark'
]

export const SYMBOL_ONLY_MESSAGE = `Show the action's word beside its symbol: only a standard system control whose symbol is unambiguous (${Array.join(SYSTEM_CONTROL_SYMBOLS, ', ')}) draws its symbol alone.`

// A Swift source's lines that draw an action's symbol alone, as findings: `.labelStyle(.iconOnly)` on a control whose `systemImage`, within the few lines before it, is not a standard system control's.
export function swiftSymbolOnly(file: string, lines: readonly string[]): readonly string[] {
	return Array.flatMap(lines, (line, index) =>
		Option.isNone(String.match(line, SWIFT_SYMBOL_ONLY)) ||
		Option.exists(
			pipe(
				lines,
				Array.take(Number.increment(index)),
				Array.takeRight(5),
				Array.reverse,
				Array.flatMap(before =>
					pipe(
						String.match(before, SWIFT_SYMBOL),
						Option.flatMap(found => Option.fromUndefinedOr(found.groups?.['symbol'])),
						Option.toArray
					)
				),
				Array.head
			),
			symbol => Array.contains(SYSTEM_CONTROL_SYMBOLS, symbol)
		)
			? []
			: [`${file}:${Number.increment(index)}: ${SYMBOL_ONLY_MESSAGE}`]
	)
}
