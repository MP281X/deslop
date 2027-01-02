// What a button, a key, the mouse and a controller ask for, and how each press ends.
import {Schema} from 'effect'
import type {Option} from 'effect'

export const Press = {Cut: 0, Dodge: 1, Hook: 2, Jump: 4, Load: 5, Lock: 6, Parry: 3, Run: 7, Walk: 8} as const

// Taken: something else took the finger or the button, nobody let go. What it began is called off.
export const Ending = Schema.Literals(['released', 'taken'])
export const Hold = Schema.Union([Ending, Schema.Literal('pressed')])
export type Change = {
	readonly at: number
	// Radians right of up in which the thumb flicked as it left.
	readonly flick: Option.Option<number>
	readonly hold: typeof Hold.Type
	readonly press: number
}
