// What burns in the foundry by itself. It costs nothing after it is lit.
import {Array, Schema} from 'effect'

import type {Cards} from './cards.ts'
import file from './flues.json' with {type: 'json'}
import {play} from './recipes.ts'

import {forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const ANVIL = [-3.63, 0.919, -7.77] as const
// Where the hanging ladle pours.
const LADLE = [-1.1705, -0.158, -30.2196] as const
const HEARTHS = [
	{at: [-6.43, 1.52, -8.45], count: 12, size: 1.12},
	{at: [-8.11, 1.07, -21.75], count: 7, size: 1.17}
] as const
// The smith's stroke, in seconds, and when in it the hammer comes down.
const HAMMER = {down: 1.057, every: 1.37}
// The mouth of every chimney that smokes, and its size.
// oxlint-disable-next-line effecttsgo/schema-sync -- This file is part of the code, not something that arrives.
const FLUES = Schema.decodeUnknownSync(
	Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite]))
)(file)

export class Fires {
	private beat = -1
	private readonly cards: Cards

	constructor(cards: Cards, wind: Vec3) {
		this.cards = cards
		for (const hearth of HEARTHS) this.glow(hearth.at, hearth.size, hearth.count)
		this.pour()
		for (const flue of FLUES) this.smoke([flue[0], flue[1], flue[2]], flue[3], wind)
	}

	private glow(at: Vec3, size: number, count: number) {
		this.cards.look(at)
		forRange(0, count, i => {
			const isSpark = i % 4 === 0
			const angle = this.cards.random() * 6.28
			const far = size * Math.sqrt(this.cards.random())
			const life = 2.2 + 1.6 * this.cards.random()
			const phase = this.cards.random()
			const from = [at[0] + Math.cos(angle) * far, at[1], at[2] + Math.sin(angle) * far] as const
			const ember = this.cards.card(
				'back',
				isSpark ? 'spark' : 'ember',
				isSpark ? 'fly' : 'face',
				from,
				isSpark ? 0.09 : 0.05,
				'fire'
			)
			this.cards.keep({
				...ember,
				cools: 1.1,
				life,
				near: 0,
				rate: 9,
				traits: ['loop', 'tumble'],
				velocity: [0.3, 0.8, 0],
				wait: -phase * life - life,
				wind: 0.8
			})
		})
	}

	private pour() {
		const size = 0.82
		this.cards.look(LADLE)
		forRange(0, 2, i => {
			const at = [LADLE[0] + (i - 0.5) * 0.3 * size, LADLE[1], LADLE[2]] as const
			this.cards.keep({
				...this.cards.card('back', 'molten', 'stand', at, 0.55 * size, 'molten'),
				life: 0.66,
				near: 0,
				rate: 10.5,
				traits: ['loop'],
				wait: -(i / 2) * 0.66 - 0.66
			})
		})
		forRange(0, 5, i => {
			const isDrop = i % 2 === 1
			const at = [LADLE[0], LADLE[1] + 0.1, LADLE[2]] as const
			const drop = this.cards.card(
				'back',
				isDrop ? 'drop' : 'spark',
				'fly',
				at,
				(isDrop ? 0.07 : 0.12) * size,
				'molten'
			)
			const x = (this.cards.random() - 0.5) * 2.6 * size
			const z = (this.cards.random() - 0.5) * 2.6 * size
			this.cards.keep({
				...drop,
				cools: 1.6,
				fall: 9,
				life: 0.95,
				near: 0,
				rate: 10,
				traits: ['loop', 'lens', 'tumble'],
				velocity: [x, 3.2, z],
				wait: -(i / 5) * 0.95 - 0.95
			})
		})
	}

	private smoke(at: Vec3, size: number, wind: Vec3) {
		this.cards.look(at)
		const plume = this.cards.card('back', 'forge', 'stand', at, 0.8 * size, 'smoke')
		this.cards.keep({
			...plume,
			along: [wind[0], 0, wind[2]],
			life: 1e6,
			near: 0,
			rate: 7,
			traits: ['roll', 'still'],
			wait: -8 * this.cards.random()
		})
	}

	// Sparks fly with every stroke of the smith, while somebody is near enough to see them. `clock` is the crowd's.
	step(clock: number, bodies: readonly {readonly z: number}[]) {
		const beat = Math.floor((clock - HAMMER.down) / HAMMER.every + 0.64)
		if (this.beat === beat) return
		this.beat = beat
		if (Array.some(bodies, body => Math.abs(body.z - ANVIL[2]) < 16)) {
			play(this.cards, 'hammer', {at: ANVIL, power: 0.78, way: [0.91, 0.094, 0.36]})
		}
	}
}
