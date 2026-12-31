// What a play costs its phone, told to Scope while it lasts: how it opened, then every ten seconds the middle and the
// worst pictures, their CPU steps, per-pass GPU durations, substep/replay counts, memory, thermal drift and stall causes.
import {Array, Effect, Exit, Number, Option, Record, Schema, String, pipe} from 'effect'
import type {Cause} from 'effect'

import {ChipLoad, Yardstick} from './load.ts'
import type {Handed} from './load.ts'
import {Phases, timed} from './phases.ts'
import {Spans} from './spans.ts'
import type {Attributes} from './spans.ts'
import {Picture, stepAttributes} from './steps.ts'
import {LATE, TOLD, Window, passAttributes} from './window.ts'
import type {Deed} from './window.ts'

import type {Result} from '#dev/bench.ts'
import type {ChipBatch} from '#render/chip-clock.ts'
import {larger} from '#rules/math.ts'
import {onLeave, watched, whileUnseen} from '#stretch/signs.ts'

// Faults told per page: one that comes back with every picture says nothing new.
const FAULTS = 5
// An opening still under way after so many seconds of being looked at is told too: one that never ends would otherwise say nothing until the page is left.
const WAITED = 15

const Stage = Schema.Literals(['opening', 'over', 'play'])

// Reads what the play looks like, for a window that ends or for a word in between. One that ends takes its counts with it.
export type Reads = (window: {readonly ends: boolean}) => Attributes

export class Watch {
	private readonly spans: Spans
	private readonly phases = new Phases()
	private readonly load = new ChipLoad()
	private readonly yardstick = new Yardstick()
	private readonly window = new Window(this.load, this.yardstick)
	private readonly picture = new Picture()
	// Under way until the play begins; an opening that failed or was left has been told and may still end well.
	private stage: {readonly at: number; readonly name: typeof Stage.Type} = {at: 0, name: 'opening'}
	private scene: Reads = Record.empty
	private counted: Reads = Record.empty
	private pictured: () => Attributes = Record.empty
	// What the play waits for before its next picture, and since when.
	private wait = {at: 0, reason: 'none'}
	private outage = Option.none<{readonly at: number; readonly reason: string; readonly retries: number}>()
	private lobbyRetries = 0
	private faults = 0
	// Rare work beside the pictures, which a slow one may have waited for.
	private events: readonly {readonly at: number; readonly name: string}[] = []
	// The first touch no picture answers yet.
	private finger = 0

	private constructor(spans: Spans) {
		this.spans = spans
	}

	static readonly make = Effect.gen(function* () {
		const watch = new Watch(yield* Spans.make)
		const signal = yield* Effect.abortSignal
		for (const name of ['pointerdown', 'pointermove', 'keydown']) {
			addEventListener(
				name,
				event => {
					if (watch.finger === 0) watch.finger = event.timeStamp
					watch.window.touches(performance.now() - event.timeStamp)
				},
				{capture: true, passive: true, signal}
			)
		}
		yield* onLeave(() => {
			watch.leaves()
		})
		// A covered page is still open, but the time until its next picture is nobody's wait.
		yield* whileUnseen(() => {
			watch.rests()
		})
		yield* watched.pipe(
			Effect.repeat({times: WAITED}),
			Effect.andThen(
				Effect.sync(() => {
					if (watch.stage.name === 'opening') watch.tellOpening('waiting', Exit.void)
				})
			),
			Effect.forkScoped
		)
		return watch
	})

	private get isPlaying() {
		return this.stage.name === 'play'
	}

	get shown() {
		return this.load.shown
	}

	get graphics() {
		return this.load.graphics
	}

	get chipCost() {
		return this.load.chipCost
	}

	get yardstickDrift() {
		return this.yardstick.drift
	}

	get full() {
		return this.load.full
	}

	// The steps of the picture being made, so far.
	get drawing() {
		return stepAttributes(this.picture.steps)
	}

	opens(name: string) {
		if (!this.isPlaying) this.phases.opens(name)
	}

	builds() {
		if (!this.isPlaying) this.phases.builds()
	}

	unpacked(id: string, ms: number) {
		this.happened(`${id} unpacked`)
		timed(`unpack.${id}`, larger(0, performance.now() - ms))
	}

	// What the play waits for from now on, until another reason or 'none'. The opening sums its waits up; later each is a
	// span of its own.
	gate(reason: string) {
		if (reason === this.wait.reason) return
		this.endWait()
		if (reason !== 'none') this.counts('gate.waits')
		this.wait = {at: performance.now(), reason}
	}

	private endWait() {
		if (this.wait.reason === 'none') return
		if (this.isPlaying) this.tellWait('Play.wait', {target: this.wait.reason}, this.wait.at)
		else this.phases.waited(this.wait.reason, performance.now() - this.wait.at)
	}

	// A wait that kept a picture back. A line that comes and goes tells only the first few of a window.
	private tellWait(name: string, attributes: Attributes, from: number) {
		const ms = performance.now() - from
		if (ms < 2 * LATE || this.window.totals.waitsTold >= TOLD) return
		this.window.totals.waitsTold += 1
		this.spans.tell(name, {attributes: {...attributes, play: this.spans.play}, from, ms})
	}

	// Once more of what a player did or the line went through, never who or where.
	counts(name: Deed, times = 1) {
		this.window.deeds[name] += times
	}

	// A shader group was built, `ms` after it was begun.
	compiled(group: string, count: number, start: number, ms: number) {
		if (this.isPlaying) {
			this.spans.tell('Play.compile', {attributes: {count, play: this.spans.play, target: group}, from: start, ms})
			this.happened(`compiled ${group}`)
		} else {
			this.phases.compiled({at: start, count, group, ms: Number.round(ms, 2)})
		}
	}

	// The line to the lobby is gone and tried anew. However long that takes, it is one wait.
	lobbyRetry(reason: string) {
		this.lobbyRetries += 1
		const outage = Option.getOrElse(this.outage, () => ({at: performance.now(), reason, retries: 0}))
		this.outage = Option.some({...outage, retries: Number.increment(outage.retries)})
		this.happened(`lobby retry: ${reason}`)
		if (!this.isPlaying) this.gate(`lobby:${reason}`)
	}

	// The lobby has a seat for him again, with the fight he had kept or a new one.
	seated(seat: {readonly kept: boolean}) {
		Option.map(this.outage, outage => {
			this.outage = Option.none()
			if (!this.isPlaying) return
			this.counts('reconnects')
			this.tellWait(
				'Play.reconnect',
				{count: outage.retries, kept: seat.kept, reason: outage.reason, target: 'lobby'},
				outage.at
			)
		})
	}

	watches(told: {readonly counted: Reads; readonly pictured: () => Attributes; readonly scene: Reads}) {
		this.counted = told.counted
		this.pictured = told.pictured
		this.scene = told.scene
	}

	plays() {
		this.gate('none')
		if (this.isPlaying) return
		this.tellOpening('ready', Exit.void)
		this.stage = {at: performance.now(), name: 'play'}
		this.pauses()
		this.window.clear()
	}

	fails(cause: Cause.Cause<unknown>) {
		if (this.isPlaying) this.fault(cause)
		else this.ends('failed', Exit.failCause(cause))
	}

	// The opening ended without a play.
	private ends(outcome: string, exit: Exit.Exit<void, unknown>) {
		if (this.stage.name === 'over') return
		this.stage = {at: performance.now(), name: 'over'}
		this.tellOpening(outcome, exit)
	}

	fault(cause: Cause.Cause<unknown>) {
		this.faults += 1
		if (this.faults > FAULTS) return
		this.spans.tell('Play.fault', {
			attributes: {
				...this.scene({ends: false}),
				during: this.during(performance.now() - 1000),
				play: this.spans.play,
				'wait.reason': this.wait.reason
			},
			exit: Exit.failCause(cause),
			from: performance.now(),
			ms: 0
		})
	}

	happened(name: string) {
		this.events = pipe(
			this.events,
			Array.filter(event => event.name !== name),
			Array.append({at: performance.now(), name}),
			Array.takeRight(24)
		)
	}

	private during(from: number) {
		return pipe(
			this.events,
			Array.filter(event => event.at >= from),
			Array.map(event => event.name),
			Array.join(', ')
		)
	}

	// Work between two pictures: the server's word taken in.
	receives(ms: number) {
		this.window.totals.received += ms
	}

	substeps(counts: {readonly cloth: number; readonly replays: number; readonly sim: number}) {
		if (this.isPlaying) this.window.steps(counts)
	}

	begin(now: number) {
		this.load.begin()
		this.picture.begin(now)
	}

	mark(step: number) {
		this.picture.mark(step)
	}

	spent(step: number, ms: number) {
		this.picture.spent(step, ms)
	}

	// The refresh is over, with a picture made or none.
	end() {
		if (!this.isPlaying) return
		const isOver = this.window.ends(this.picture)
		this.picture.end()
		this.yardstick.step(this.picture.begun)
		if (isOver) this.close()
	}

	// The graphics chip has this picture's work from now on.
	hands() {
		const handed = this.load.hands(this.finger)
		this.finger = 0
		this.picture.drawn = true
		this.window.totals.crowded = larger(this.window.totals.crowded, this.load.waiting)
		return handed
	}

	// The graphics chip is done with it.
	finishes(picture: Handed) {
		const waiting = this.load.waiting
		if (!this.load.ends(picture) || !this.isPlaying) return
		this.load.weigh()
		this.window.finishes(picture)
		if (!this.window.isSlow) return
		const from = this.load.finished - this.load.gap
		this.window.keeps({
			at: from,
			during: this.during(from),
			gap: this.load.gap,
			graphics: this.load.cost,
			pictured: this.pictured(),
			steps: Float64Array.from(this.picture.last),
			waiting
		})
	}

	chip(batch: ChipBatch) {
		const cost = this.window.chip(batch)
		if (cost >= 0) this.load.chipCost = cost
	}

	// No picture is due until the next one is made, and those still under way count no more.
	pauses() {
		this.finger = 0
		this.load.forget()
		this.window.pauses()
	}

	// What the benchmark of Dev mode found, place by place.
	measured(results: readonly Result[]) {
		const scene = {...this.scene({ends: false}), mode: 'benchmark', play: this.spans.play}
		for (const one of results) {
			const place = String.toLowerCase(one.name)
			const attributes = {
				...scene,
				...one.figures,
				...passAttributes(one.passes),
				'gpu.overBudget120': one.gpuOver,
				'gpu.source': one.gpuSource,
				'picture.middle': one.middle,
				'picture.missed120': one.missed120,
				'picture.overBudget120': one.overBudget120,
				'picture.slowest': one.slowest,
				'picture.worst1': one.worst,
				pictures: one.pictures,
				place,
				rate: one.rate,
				'screen.rate': one.goal,
				'sound.nodes': one.sound.nodes,
				'sound.peakNodes': one.sound.peakNodes,
				'sound.peakVoices': one.sound.peakVoices,
				'sound.voices': one.sound.voices,
				'work.graphics': one.graphics,
				'work.middle': one.work,
				'yardstick.drift': this.yardstick.drift
			}
			this.spans.say(
				this.spans.tell('Play.benchmark', {attributes, from: performance.now(), ms: one.middle}),
				`Benchmark ${this.spans.play}: ${place}, ${one.rate} pictures a second`
			)
		}
	}

	private leaves() {
		if (this.isPlaying) this.rests()
		else this.ends('left', Exit.void)
	}

	// Nobody looks: what was seen is told, and the pause belongs to no window.
	private rests() {
		if (!this.isPlaying) return
		this.close()
		this.pauses()
	}

	private close() {
		if (!this.window.isEmpty) {
			this.window.tell(this.spans, this.stage.at, {
				...this.scene({ends: true}),
				...this.counted({ends: true}),
				'lobby.retries': this.lobbyRetries
			})
		}
		this.window.clear()
	}

	private tellOpening(outcome: string, exit: Exit.Exit<void, unknown>) {
		// A wait still going on counts as far as it got.
		this.endWait()
		this.wait = {...this.wait, at: performance.now()}
		// What the opening asked for is told here, and not once more by the first window.
		const window = {ends: outcome === 'ready'}
		this.phases.tell(this.spans, outcome, exit, {
			...this.scene(window),
			...this.counted(window),
			during: this.during(0),
			'gate.retries': this.window.deeds['gate.retries'],
			'gate.waits': this.window.deeds['gate.waits'],
			'lobby.retries': this.lobbyRetries,
			'wait.reason': this.wait.reason
		})
	}
}
