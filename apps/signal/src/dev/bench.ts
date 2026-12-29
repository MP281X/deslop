// The benchmark of Dev mode: it plays itself through every place of the map with everybody and everything there, the
// same steps each time, and tells what the pictures took in each place.
import {Array, Number, Option, Predicate, Schema} from 'effect'

import type {Doing} from './mates.ts'
import {PLACES} from './places.ts'

import type {ChipBatch} from '#render/chip-clock.ts'
import {forRange, f64, larger, mostOf} from '#rules/math.ts'
import {HZ} from '#rules/wire.ts'

// Steps in each place.
const STAY = 6 * HZ

export const GpuSource = Schema.Literals(['chip', 'none', 'wall'])

export type PassBreakdown = {
	readonly main: number
	readonly post: number
	readonly probes: number
	readonly reflection: number
	readonly shadow: number
}

export type SoundSummary = {
	readonly nodes: number
	readonly peakNodes: number
	readonly peakVoices: number
	readonly voices: number
}

export type PictureCost = {
	// Wall-time GPU completion fallback in ms (< 0 when unavailable).
	readonly graphics: number
	readonly sound: {readonly nodes: number; readonly voices: number}
	readonly work: number
}

export type Result = {
	// Pictures a second that the screen can show.
	readonly goal: number
	readonly gpuSource: typeof GpuSource.Type
	// Milliseconds of the graphics chip for the middle picture (hardware timestamps when available, else -1).
	readonly graphics: number
	readonly metres: number
	// Milliseconds from one picture to the next.
	readonly middle: number
	readonly name: string
	readonly passes: PassBreakdown
	readonly pictures: number
	readonly sound: SoundSummary
	// Milliseconds of the processor for the middle picture.
	readonly work: number
	readonly worst: number
}

type Row = {
	readonly chips: number[]
	readonly gaps: number[]
	readonly graphics: number[]
	readonly main: number[]
	readonly post: number[]
	readonly probes: number[]
	readonly reflection: number[]
	readonly shadow: number[]
	readonly soundNodes: number[]
	readonly soundVoices: number[]
	readonly works: number[]
}

export type Stage = {
	readonly doing: Exclude<typeof Doing.Type, 'walk'>
	readonly ink: boolean
	readonly metres: number
	readonly night: number
	readonly rain: number
}
export type Course = {
	readonly ends: (results: readonly Result[]) => void
	// Four of them, however many have fallen.
	readonly refill: () => void
	readonly stage: (stage: Stage) => void
}

// The value below which this share of them lies.
function shareOf(values: readonly number[], share: number) {
	if (Array.isReadonlyArrayEmpty(values)) return -1
	return Number.round(Array.sort(values, Number.Order)[Math.floor(values.length * share)] ?? 0, 1)
}

function gpuResultOf(row: Row) {
	if (Array.isReadonlyArrayNonEmpty(row.chips)) {
		return {gpuSource: 'chip' as const, graphics: shareOf(row.chips, 0.5)}
	}
	if (Array.isReadonlyArrayNonEmpty(row.graphics)) {
		return {gpuSource: 'wall' as const, graphics: shareOf(row.graphics, 0.5)}
	}
	return {gpuSource: 'none' as const, graphics: -1}
}

function soundSummaryOf(row: Row) {
	if (Array.isReadonlyArrayEmpty(row.soundNodes)) {
		return {nodes: 0, peakNodes: 0, peakVoices: 0, voices: 0} satisfies SoundSummary
	}
	return {
		nodes: Number.round(shareOf(row.soundNodes, 0.5), 0),
		peakNodes: Number.round(mostOf(row.soundNodes), 0),
		peakVoices: Number.round(mostOf(row.soundVoices), 0),
		voices: Number.round(shareOf(row.soundVoices, 0.5), 0)
	} satisfies SoundSummary
}

export class Bench {
	private readonly course: Course
	private readonly rows: readonly Row[] = Array.makeBy(PLACES.length, () => ({
		chips: [],
		gaps: [],
		graphics: [],
		main: [],
		post: [],
		probes: [],
		reflection: [],
		shadow: [],
		soundNodes: [],
		soundVoices: [],
		works: []
	}))
	private last = Option.none<number>()
	private steps = 0

	constructor(course: Course) {
		this.course = course
	}

	private get nth() {
		return Math.floor(this.steps / STAY)
	}

	// From 0 to 1.
	get share() {
		return this.steps / (STAY * PLACES.length)
	}

	// Off the road, to and fro: the same view each time, whoever holds the phone.
	get sway() {
		return Math.sin((this.steps / HZ) * 0.9) * 0.7
	}

	// Before each step of the world.
	step() {
		const place = PLACES[this.nth]
		if (Predicate.isUndefined(place)) {
			this.finish()
			return
		}
		if (this.steps % STAY === 0) {
			this.course.stage({
				doing: this.nth % 3 === 2 ? 'hook' : 'fight',
				// Now and then, so that dry, wet and ink each meet day and night.
				ink: this.nth % 4 === 3,
				metres: place.metres,
				night: this.nth / Number.decrement(PLACES.length),
				rain: (this.nth % 3) / 2
			})
		}
		if (this.steps % (HZ / 2) === 0) this.course.refill()
		this.steps += 1
	}

	// Each decoded hardware timestamp batch: records true per-frame GPU durations and pass splits.
	chip(batch: ChipBatch) {
		const row = this.rows[this.nth]
		if (Predicate.isUndefined(row) || this.steps % STAY < 2 * HZ) return
		forRange(0, batch.count, i => {
			const begin = f64(batch.frame, i * 2)
			const end = f64(batch.frame, Number.increment(i * 2))
			if (begin <= 0 || end <= begin) return
			row.chips[row.chips.length] = larger(0, end - begin)
			row.shadow[row.shadow.length] = f64(batch.passes.shadow, i)
			row.probes[row.probes.length] = f64(batch.passes.probes, i)
			row.reflection[row.reflection.length] = f64(batch.passes.reflection, i)
			row.main[row.main.length] = f64(batch.passes.main, i)
			row.post[row.post.length] = f64(batch.passes.post, i)
		})
	}

	// Each picture that was really drawn, once it is done.
	picture(at: number, cost: PictureCost) {
		const row = this.rows[this.nth]
		// Not until the land has come in and everybody stands.
		if (Predicate.isUndefined(row) || this.steps % STAY < 2 * HZ) {
			this.last = Option.none()
			return
		}
		Option.map(this.last, last => {
			row.gaps[row.gaps.length] = at - last
			if (cost.graphics >= 0) row.graphics[row.graphics.length] = cost.graphics
			row.soundNodes[row.soundNodes.length] = cost.sound.nodes
			row.soundVoices[row.soundVoices.length] = cost.sound.voices
			row.works[row.works.length] = cost.work
		})
		this.last = Option.some(at)
	}

	private finish() {
		const all: Row = {
			chips: Array.flatMap(this.rows, row => row.chips),
			gaps: Array.flatMap(this.rows, row => row.gaps),
			graphics: Array.flatMap(this.rows, row => row.graphics),
			main: Array.flatMap(this.rows, row => row.main),
			post: Array.flatMap(this.rows, row => row.post),
			probes: Array.flatMap(this.rows, row => row.probes),
			reflection: Array.flatMap(this.rows, row => row.reflection),
			shadow: Array.flatMap(this.rows, row => row.shadow),
			soundNodes: Array.flatMap(this.rows, row => row.soundNodes),
			soundVoices: Array.flatMap(this.rows, row => row.soundVoices),
			works: Array.flatMap(this.rows, row => row.works)
		}
		// Its quickest pictures tell what the screen can do.
		const fast = shareOf(all.gaps, 0.1)
		const goal = fast > 0 && fast < 11 ? 120 : 60
		this.course.ends(
			Array.map([...Array.zip(PLACES, this.rows), [{metres: 0, name: 'ALL'}, all] as const], one => {
				const row = one[1]
				return {
					goal,
					...gpuResultOf(row),
					metres: one[0].metres,
					middle: Number.max(0, shareOf(row.gaps, 0.5)),
					name: one[0].name,
					passes: {
						main: shareOf(row.main, 0.5),
						post: shareOf(row.post, 0.5),
						probes: shareOf(row.probes, 0.5),
						reflection: shareOf(row.reflection, 0.5),
						shadow: shareOf(row.shadow, 0.5)
					},
					pictures: row.gaps.length,
					sound: soundSummaryOf(row),
					work: Number.max(0, shareOf(row.works, 0.5)),
					worst: Number.max(0, shareOf(row.gaps, 0.99))
				} satisfies Result
			})
		)
	}
}
