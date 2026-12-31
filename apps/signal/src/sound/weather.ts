// The same wind and rain as the lobby. The two sides of each loop
// run at slightly different speeds.
import {Option} from 'effect'

import type {Bank} from './bank.ts'
import {Loops} from './lifecycle.ts'
import type {Out} from './lifecycle.ts'

import {smooth} from '#rules/math.ts'
import {WIND, gustAt} from '#rules/weather.ts'

const LOOPS = ['leaf', 'stone', 'cloth'] as const
const SIDES = [
	{from: 0, name: 'left', pan: -0.75, rate: 0.965},
	{from: 0.43, name: 'right', pan: 0.75, rate: 1.03}
] as const
const EASES = {fades: 0.17, swells: 0.09}

export class Weather {
	private readonly bank: Bank
	private last = -Infinity
	private readonly loops: Loops<string>
	private readonly out: Out

	constructor(out: Out, bank: Bank) {
		this.out = out
		this.bank = bank
		this.loops = new Loops(out, 0.004)
		for (const kind of LOOPS) bank.get(kind)
	}

	step(t: number, rain: number, wind: number) {
		const now: number = this.out.audio.currentTime
		if (now - this.last < 0.05) return
		this.last = now
		const wet = smooth(rain, 0.02, 0.9)
		const puff = gustAt(t)
		const across = WIND.x * this.out.ear.rx + WIND.z * this.out.ear.rz
		for (const side of SIDES) {
			const level = {
				cloth: wet * 0.32 * (side.pan < 0 ? 1 : 0.8),
				leaf: wind * 0.3 * puff * (0.6 + 0.4 * rain) * (side.pan * across < 0 ? 1 : 0.7),
				stone: wet * (0.78 + 0.4 * puff) * 0.3
			}
			for (const kind of LOOPS) {
				const loop = `${kind} ${side.name}`
				this.loops.hold(loop, {gain: level[kind], pan: side.pan}, EASES, () =>
					this.loops.begin(
						loop,
						() => this.bank.get(kind),
						sample => ({from: sample.duration * side.from, loop: true, pan: Option.some(side.pan), rate: side.rate})
					)
				)
			}
		}
	}
}
