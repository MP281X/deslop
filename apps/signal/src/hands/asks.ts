// What he asks of the next steps, one a step. It runs without a page.
import {Array, Function, HashMap, Option, Result, pipe} from 'effect'

import type {Touch} from './touch.ts'

import {Word} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'

export const Press = {Cut: 0, Dodge: 1, Hook: 2, Jump: 4, Load: 5, Lock: 6, Parry: 3, Run: 7} as const
// What a button says when it goes down and when it is let go.
const HOLDS = HashMap.fromIterable<number, {readonly down: number; readonly up: number}>([
	[Press.Load, {down: Word.Charge, up: Word.Heavy}],
	[Press.Jump, {down: Word.Jump, up: Word.Let}],
	[Press.Parry, {down: Word.Guard, up: Word.Let}]
])
const MOUSE = [
	{mask: 1, press: Press.Cut},
	{mask: 2, press: Press.Parry},
	{mask: 4, press: Press.Lock}
] as const
// The finger a button or a key is.
const STILL = 100

// Dodge headings are fixed at recognition.
type Asked = {readonly held: number; readonly way: number; readonly who: number; readonly word: number}

const NOTHING: Asked = {held: 0, way: 0, who: -1, word: Word.None}

// What changed between two sets of mouse buttons. Lost: the system took the mouse, nobody let go.
export function clicks(was: number, now: number, options: {readonly lost: boolean}) {
	return Array.filterMap(MOUSE, one => {
		const down = Math.floor(now / one.mask) % 2 === 1
		return down === (Math.floor(was / one.mask) % 2 === 1)
			? Result.failVoid
			: Result.succeed({down, lost: options.lost && !down, press: one.press})
	})
}

export class Asks {
	private asked: readonly Asked[] = []
	private readonly touch: Touch

	constructor(touch: Touch) {
		this.touch = touch
	}

	say(word: number, options: {readonly held?: number; readonly way?: number; readonly who?: number} = {}) {
		this.asked = Array.append(this.asked, {held: 0, way: 0, who: -1, ...options, word})
	}

	// Whether that is all the button does. Lost: something else took it, so what it began is called off, not let go.
	press(press: number, how: {readonly at: number; readonly down: boolean; readonly lost: boolean}) {
		if (press === Press.Cut) {
			const point = {at: how.at, id: STILL, x: 0, y: 0}
			if (how.down) this.touch.down({...point, still: true})
			else this.touch.up(point, {lost: how.lost})
			return true
		}
		const holds = HashMap.get(HOLDS, press)
		Option.map(holds, words => {
			if (how.down) this.say(words.down)
			else this.say(how.lost && words.up === Word.Heavy ? Word.Drop : words.up)
		})
		return Option.isSome(holds)
	}

	// A menu or the map leaves only the ends of what he holds, those the thumbs have just said too. A loaded blow let go
	// there is called off.
	leave() {
		for (const said of this.touch.glass.hear()) this.say(said.word)
		this.asked = pipe(
			this.asked,
			Array.map(one => (one.word === Word.Heavy ? {...one, word: Word.Drop} : one)),
			Array.filter(one => one.word === Word.Let || one.word === Word.Drop)
		)
	}

	next(input: ActorInput) {
		const out = input
		const next = Option.getOrElse(Array.head(this.asked), Function.constant(NOTHING))
		this.asked = Array.drop(this.asked, 1)
		out.word = next.word
		out.held = next.held
		out.way = next.way
		out.who = next.who
	}
}
