// What is heard, from the first touch on. One browser context at a time; everything that sounds belongs to it.
import {Array, Effect, MutableHashMap, Number, Option, Predicate, Record, Result, Schema, pipe} from 'effect'

import {Bank} from './bank.ts'
import {Bodies} from './coming.ts'
import {placed} from './ear.ts'
import type {Ear} from './ear.ts'
import {Landscape} from './landscape.ts'
import {EMPTY_SOUND_STATS, Voice, VoiceTracker, rampExpParam, slewParam} from './lifecycle.ts'
import type {Out} from './lifecycle.ts'
import {Score} from './score.ts'
import {FIGHT_SOUNDS} from './synth.ts'
import {SAYS} from './voices.ts'
import type {Cue, SayOptions} from './voices.ts'
import {Weather} from './weather.ts'

import type {Standing} from '#hands/subject.ts'
import {hand} from '#menu/settings.ts'
import type {EventName} from '#rules/events.ts'
import {clamp, larger} from '#rules/math.ts'
import type {Spot} from '#rules/math.ts'

// A running clock that has not moved for this long will not move again.
const STANDS_MS = 500
// Longer than a first press lasts, as only its lift may start sound.
const WAITS_MS = 700
const REMAKE_MS = 5000
// Cap one-shot sound voices created in a single picture so a dense clash never stalls WebKit audio graph creation.
const MAX_VOICES_PER_FRAME = 6
// These begin a swing, these end one's own, and these that of whoever they happen to.
const WINDS: readonly EventName[] = ['charge', 'cut', 'heavy']
const ENDS: readonly EventName[] = ['die', 'parry']
const STOPS: readonly EventName[] = ['wall', 'hit', 'block', 'parry', 'dash', 'charge', 'cut', 'heavy']
// Made first, so that a warning is never missing.
const FIRST = [
	'land_cloth',
	'block',
	'parry',
	'being_hit',
	'swing_light',
	'swing_heavy',
	'red_warn',
	'dash',
	'step_stone'
] as const
// Hertz above which the sound world is cut off, and how sharply: outside the ink world and in it.
const CLEAR = {hz: 20_000, q: 1, seconds: 0.17}
const INKED = {hz: 520, q: 1.25, seconds: 0.09}

export type HeardOptions = {
	readonly at?: Spot
	readonly n: Cue
	readonly power?: number
	readonly say?: Option.Option<SayOptions>
	readonly source?: number
	readonly target?: number
}

class AudioRequestError extends Schema.TaggedError<AudioRequestError, {readonly brand: unique symbol}>()(
	'AudioRequestError',
	{cause: Schema.Unknown}
) {}

function setAudioSession(type: string) {
	if (Predicate.isNotUndefined(navigator.audioSession)) navigator.audioSession.type = type
}

function loudness() {
	return 0.92 * hand.sound ** 2
}

// All that hangs on one context, and goes with it.
class Mix {
	readonly audio: AudioContext
	readonly tracker = new VoiceTracker(5)
	private readonly bank: Bank
	private readonly bodies = new Bodies()
	private readonly filter: BiquadFilterNode
	private inkUntil = Option.none<number>()
	private readonly landscape: Landscape
	private readonly master: GainNode
	// Past the ink world's filter, and through it.
	private readonly over: Out
	private readonly under: Out
	private started = 0
	// A charge and the swing that follows it belong to one fighter, not to the whole side.
	private readonly swings = MutableHashMap.empty<number, Voice>()
	private volume = loudness()
	private readonly weather: Weather

	constructor(audio: AudioContext, ear: Ear, bank: Bank, score: Score) {
		this.audio = audio
		this.bank = bank
		this.filter = audio.createBiquadFilter()
		this.filter.type = 'lowpass'
		this.filter.frequency.value = CLEAR.hz
		this.filter.Q.value = CLEAR.q
		const compressor = audio.createDynamicsCompressor()
		compressor.threshold.value = -6
		compressor.knee.value = 6
		compressor.ratio.value = 6
		compressor.attack.value = 0.002
		compressor.release.value = 0.08
		// Bound even the first transient before the compressor attack catches up.
		const ceiling = audio.createWaveShaper()
		ceiling.curve = Float32Array.from(Array.makeBy(2049, i => Math.tanh(Number.decrement(i / 1024) * 3)))
		const pad = audio.createGain()
		pad.gain.value = 1 / 3
		this.master = audio.createGain()
		this.master.gain.value = this.volume
		this.filter.connect(compressor)
		compressor.connect(pad)
		pad.connect(ceiling)
		ceiling.connect(this.master)
		this.master.connect(audio.destination)
		this.over = {audio, ear, to: compressor, tracker: this.tracker}
		this.under = {...this.over, to: this.filter}
		this.landscape = new Landscape(this.over, bank, score)
		this.weather = new Weather(this.under, bank)
	}

	get runs() {
		return this.audio.state === 'running'
	}

	play(say: SayOptions, at: Option.Option<Spot>) {
		const impact = say.impact === true
		if (!this.runs || !this.tracker.room(impact ? 2 : 1, {contact: impact})) return Option.none<Voice>()
		if (this.started >= MAX_VOICES_PER_FRAME && !impact) return Option.none<Voice>()
		const out = say.over === true ? this.over : this.under
		return Option.map(this.bank.next(say.kind), sample => {
			this.started += 1
			const force = clamp(say.power ?? 1, 0.3, 3)
			const place = Option.match(at, {onNone: () => ({gain: 1, pan: 0}), onSome: point => placed(out.ear, point)})
			// What the place answers.
			const answer = this.landscape.stone ? 'masonry' : 'openAir'
			const room = impact ? this.bank.get(answer) : Option.none()
			const voice = new Voice(
				out,
				[sample, ...Option.toArray(room)],
				{
					gain: clamp((0.56 + 0.44 * force) * place.gain * (say.gain ?? 1), 0.08, 1.45),
					pan: Option.liftPredicate(place.pan, pan => Math.abs(pan) > 0.01),
					rate: clamp((1.06 - 0.095 * force) * (say.rate ?? 1), 0.72, 1.22)
				},
				() => {
					MutableHashMap.forEach(this.swings, (swing, slot) => {
						if (swing === voice) MutableHashMap.remove(this.swings, slot)
					})
				}
			)
			// Keep the initial metal ring, not its long sustain over the next answer.
			if (say.kind === 'parry') voice.gain.gain.setTargetAtTime(0, this.audio.currentTime + 0.085, 0.036)
			return voice
		})
	}

	private duck(slot: number) {
		pipe(
			this.swings,
			MutableHashMap.get(slot),
			Option.map(voice => {
				const now: number = this.audio.currentTime
				MutableHashMap.remove(this.swings, slot)
				rampExpParam(voice.gain.gain, 0.001, now, now + 0.035)
				voice.source.stop(now + 0.04)
			})
		)
	}

	private ink(world: typeof CLEAR, say: SayOptions) {
		const now: number = this.audio.currentTime
		rampExpParam(this.filter.frequency, world.hz, now, now + world.seconds)
		this.filter.Q.value = world.q
		this.play({...say, over: true}, Option.none())
	}
	private closeInk() {
		if (Option.isNone(this.inkUntil)) return
		this.inkUntil = Option.none()
		this.ink(CLEAR, {gain: 0.65, kind: 'ink_exit'})
	}

	event(heard: HeardOptions) {
		if (!this.runs) return
		const n: Cue = heard.n
		const source = heard.source ?? -1
		if (Array.contains(STOPS, n)) this.duck(source)
		if (Array.contains(ENDS, n)) this.duck(heard.target ?? -1)
		if (n === 'critend') this.closeInk()
		if (n === 'crit') {
			this.inkUntil = Option.some(this.audio.currentTime + 1.25)
			this.ink(INKED, {gain: 0.78, kind: 'ink_enter'})
		}
		const voice = Option.flatMap(heard.say ?? Option.fromUndefinedOr(SAYS[n]), say =>
			this.play({power: larger(say.least ?? 0, heard.power ?? 1), ...say}, Option.fromUndefinedOr(heard.at))
		)
		if (Array.contains(WINDS, n)) Option.map(voice, swing => MutableHashMap.set(this.swings, source, swing))
	}

	// The blows that are on their way, the land, and the light that goes out as its cage meets the ground.
	watch(standing: readonly Standing[]) {
		if (!this.runs) return
		this.landscape.step(standing)
		for (const one of this.bodies.follow(standing, this.over, this.bank)) this.play(one.say, Option.some(one.at))
	}

	frame(t: number, rain: number, wind: number) {
		const now: number = this.audio.currentTime
		this.started = 0
		if (this.volume !== loudness()) {
			this.volume = loudness()
			slewParam(this.master.gain, this.volume, now, 0.02)
		}
		if (this.runs) this.weather.step(t, rain, wind)
		if (Option.exists(this.inkUntil, until => now >= until)) this.closeInk()
	}
}

export class FightSound {
	private askedAt: Option.Option<number> = Option.none()
	// He has touched something once: from then on it sounds without another touch, where the browser lets it.
	private isAllowed = false
	private readonly bank = new Bank()
	private clock = -1
	private failedAt = -REMAKE_MS
	private readonly ear: Ear = {ex: 0, ey: 1.5, ez: 0, rx: 1, rz: 0}
	private isStanding = false
	private mix = Option.none<Mix>()
	private movedAt = 0
	private remadeAt = -REMAKE_MS
	private readonly run: (effect: Effect.Effect<void>) => void
	private readonly score = new Score()

	constructor(run: (effect: Effect.Effect<void>) => void) {
		this.run = run
	}

	// The request itself has to start inside the touch. Autoplay rules and a closed context refuse it; the next touch asks again.
	private settle(ask: () => ReturnType<AudioContext['resume']>) {
		const asked = ask()
		this.run(
			Effect.ignore(Effect.tryPromise({catch: cause => AudioRequestError.make({cause}), try: () => asked}), {
				log: 'Debug',
				message: 'The browser refused an audio request'
			})
		)
	}

	// After a call an iPhone can return a context whose clock stands while it says it runs, or one that never resumes.
	private watchClock(audio: AudioContext) {
		const now = performance.now()
		if (audio.state === 'running') this.askedAt = Option.none()
		if (audio.state !== 'running' || audio.currentTime !== this.clock) {
			this.clock = audio.currentTime
			this.movedAt = now
		}
		this.isStanding = now - this.movedAt > STANDS_MS
	}

	private isStuck(now: number) {
		return this.isStanding || Option.exists(this.askedAt, askedAt => now - askedAt > WAITS_MS)
	}

	private make(now: number) {
		// Heard in silent mode, and stops the user's music.
		setAudioSession('playback')
		this.movedAt = now
		this.clock = -1
		const audio = new AudioContext({latencyHint: 'interactive'})
		audio.addEventListener('statechange', () => {
			if (
				Option.exists(this.mix, mix => mix.audio === audio) &&
				audio.state === 'suspended' &&
				document.visibilityState === 'visible'
			) {
				this.settle(() => audio.resume())
			}
		})
		this.mix = Option.some(new Mix(audio, this.ear, this.bank, this.score))
		// The first of each kind, so that none is missing when it is first needed. The rest is made as it is asked for.
		for (const kind of [...FIRST, ...Record.keys(FIGHT_SOUNDS)]) this.bank.get(kind)
	}

	start() {
		const now = performance.now()
		this.isAllowed = true
		if (Option.isSome(this.mix) && this.isStuck(now) && now - this.remadeAt > REMAKE_MS) {
			this.remadeAt = now
			this.drop()
		}
		if (Option.isNone(this.mix)) {
			const made = Result.try(() => {
				this.make(now)
			})
			if (Result.isFailure(made)) {
				this.failedAt = now
				this.run(Effect.logWarning('The browser gave no sound', made.failure))
			}
		}
		Option.map(this.mix, mix => {
			const audio: AudioContext = mix.audio
			if (audio.state === 'running' || audio.state === 'closed') return
			this.askedAt = Option.orElse(this.askedAt, () => Option.some(now))
			this.settle(() => audio.resume())
		})
	}

	event(heard: HeardOptions) {
		Option.map(this.mix, mix => {
			mix.event(heard)
		})
	}

	watch(standing: readonly Standing[]) {
		Option.map(this.mix, mix => {
			mix.watch(standing)
		})
	}

	frame(at: Spot & {readonly yaw: number}, t: number, rain: number, wind: number) {
		this.ear.ex = at.x
		this.ear.ey = at.y
		this.ear.ez = at.z
		this.ear.rx = -Math.cos(at.yaw)
		this.ear.rz = Math.sin(at.yaw)
		// Back at a page that let go of its sound.
		if (this.isAllowed && Option.isNone(this.mix) && performance.now() - this.failedAt > REMAKE_MS) this.start()
		Option.map(this.mix, mix => {
			this.watchClock(mix.audio)
			mix.frame(t, rain, wind)
		})
	}

	stats(window: {readonly ends: boolean}) {
		return Option.match(this.mix, {onNone: () => EMPTY_SOUND_STATS, onSome: mix => mix.tracker.snapshot(window)})
	}

	private drop() {
		Option.map(this.mix, mix => {
			mix.tracker.releaseAll()
			this.mix = Option.none()
			this.askedAt = Option.none()
			this.isStanding = false
			this.settle(() => mix.audio.close())
		})
	}

	// WebKit lets go of the phone's sound only once the type is 'auto' again and then no context is left.
	leave() {
		setAudioSession('auto')
		this.drop()
	}
	close() {
		this.leave()
		this.bank.close()
	}
}
