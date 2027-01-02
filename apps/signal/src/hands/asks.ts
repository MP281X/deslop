// What he asks of the next steps, one a step. It runs without a page.
import {Array, Function, HashMap, Option, pipe} from 'effect'

import {Press} from './presses.ts'
import type {Change} from './presses.ts'
import type {Touch} from './touch.ts'

import {Word} from '#rules/wire.ts'
import type {ActorInput} from '#rules/wire.ts'

// What a button says when it goes down, when it is let go and when something else takes it.
const HOLDS = HashMap.fromIterable<number, Readonly<Record<Change['hold'], number>>>([
	[Press.Load, {pressed: Word.Charge, released: Word.Heavy, taken: Word.Drop}],
	[Press.Jump, {pressed: Word.Jump, released: Word.Let, taken: Word.Let}],
	[Press.Parry, {pressed: Word.Guard, released: Word.Let, taken: Word.Let}]
])
// The finger a button or a key is.
const STILL = 100

// Dodge headings are fixed at recognition.
type Asked = {readonly held: number; readonly way: number; readonly who: number; readonly word: number}

const NOTHING: Asked = {held: 0, way: 0, who: -1, word: Word.None}

export class Asks {
	private asked: readonly Asked[] = []
	private readonly touch: Touch

	constructor(touch: Touch) {
		this.touch = touch
	}

	say(word: number, options: {readonly held?: number; readonly way?: number; readonly who?: number} = {}) {
		this.asked = Array.append(this.asked, {held: 0, way: 0, who: -1, ...options, word})
	}

	// Whether that is all the button does.
	press(change: Change) {
		if (change.press === Press.Cut) {
			const point = {at: change.at, id: STILL, x: 0, y: 0}
			if (change.hold === 'pressed') this.touch.down({...point, still: true})
			else this.touch.up(point, change.hold)
			return true
		}
		const says = HashMap.get(HOLDS, change.press)
		Option.map(says, words => {
			this.say(words[change.hold])
		})
		return Option.isSome(says)
	}

	// A menu or the map leaves only the ends of what he holds, those the thumbs have just said too. A loaded blow let go
	// there is called off.
	leave() {
		for (const said of this.touch.glass.hear()) this.say(said.word)
		this.asked = pipe(
			this.asked,
			Array.map(one => (one.word === Word.Heavy ? {...one, word: Word.Drop} : one)),
			Array.filter(one => one.word === Word.Let || one.word === Word.Drop || one.word === Word.Loose),
			Array.dedupeWith((one, other) => one.word === other.word)
		)
	}

	get idle() {
		return Array.isReadonlyArrayEmpty(this.asked)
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
