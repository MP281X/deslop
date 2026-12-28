import {
	Array,
	Effect,
	Function,
	Match,
	MutableHashMap,
	Number,
	Option,
	Predicate,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {Comings} from './coming.ts'
import {Flights} from './flight.ts'
import {SoundKind, VARIATIONS, renderSound} from './synth.ts'
import {SR} from './tone.ts'
import {VOICES} from './voices.ts'
import {Weather} from './weather.ts'

// Runtime Web Audio player for the frozen fight sound engine (lab/sound/kept/4/sound.js).
import type {Standing} from '#hands/subject.ts'
import {hand} from '#menu/settings.ts'
import type {KindName} from '#rules/body.ts'
import type {WireEvent} from '#rules/frame.ts'
import {clamp, nextDice} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// A running clock that has not moved for this long will not move again.
const STANDS_MS = 500
// Longer than a first press lasts, as only its lift may start sound.
const WAITS_MS = 700
const REMAKE_MS = 5000
const HEAVY_RE = /heavy|slam|fallcut/u
const IRON_RE = /iron|metal|rail|lamp|gate|bike|post|tongs|steel/iu
const WOOD_RE = /crate|bench|tree|trunk|branch|wood|board|counter|stall/iu
const PRIORITY: readonly SoundKind[] = [
	'land_cloth',
	'block',
	'parry',
	'miss',
	'being_hit',
	'swing_light',
	'swing_heavy',
	'red_warn',
	'dash',
	'step_stone'
]
const SIMPLE_EVENT_SOUNDS: Readonly<Record<string, SoundKind>> = {
	broken: 'broken',
	dashend: 'dashend',
	jump: 'jump',
	land: 'land',
	red: 'red_warn',
	scrape: 'scrape',
	stagger: 'broken',
	white: 'white_warn'
}

export type SoundMaterial = typeof SoundMaterial.Type
export const SoundMaterial = Schema.Literals(['cloth', 'iron', 'stone'])

export type SoundSurface = typeof SoundSurface.Type
export const SoundSurface = Schema.Literals(['grass', 'leaves', 'sand', 'stone', 'water', 'wood'])

type SwingSlot = typeof SwingSlot.Type
const SwingSlot = Schema.Literals([0, 1])

export type ActiveVoice = {
	readonly gain: GainNode
	readonly kind: SoundKind
	readonly src: AudioBufferSourceNode
	readonly t: number
	readonly v: number
}

export type SoundEventOptions = {
	readonly at?: Vec3 | undefined
	// It meets the half of him that is only drawn.
	readonly drawn?: boolean | undefined
	readonly full?: boolean | undefined
	readonly m?: string | undefined
	readonly material?: SoundMaterial | undefined
	readonly n: string
	// Whom a blow meets, and whose sound it is.
	readonly on?: typeof KindName.Type | undefined
	readonly other?: boolean | undefined
	readonly p?: number | undefined
	readonly pan?: number | undefined
	readonly surface?: SoundSurface | undefined
	readonly target?: string | undefined
	readonly thing?: string | undefined
	readonly voice?: SoundKind | undefined
	readonly who?: number | undefined
}

export type ListenerPoseOptions = {
	readonly at?: Vec3 | undefined
	readonly eye?: Vec3 | undefined
	readonly x?: number | undefined
	readonly y?: number | undefined
	readonly yaw?: number | undefined
	readonly z?: number | undefined
}

type PlayOptions = {
	readonly at?: Vec3 | undefined
	readonly bypassInk?: boolean | undefined
	readonly gainMul?: number | undefined
	readonly loop?: boolean | undefined
	readonly p?: number | undefined
	readonly pan?: number | undefined
	readonly rateMul?: number | undefined
}

class AudioRequestError extends Schema.TaggedError<AudioRequestError, {readonly brand: unique symbol}>()(
	'AudioRequestError',
	{cause: Schema.Unknown}
) {}

function setAudioSession(type: string) {
	if (Predicate.isNotUndefined(navigator.audioSession)) navigator.audioSession.type = type
}

export class FightSound {
	private askedAt: Option.Option<number> = Option.none()
	private clock = -1
	private isStanding = false
	private movedAt = 0
	private remadeAt = -REMAKE_MS
	private activeCharge: Option.Option<ActiveVoice> = Option.none()
	private readonly activeSwings: [Option.Option<ActiveVoice>, Option.Option<ActiveVoice>] = [
		Option.none(),
		Option.none()
	]
	private readonly buffers = MutableHashMap.empty<SoundKind, readonly Option.Option<AudioBuffer>[]>()
	private master = Option.none<GainNode>()
	private volume = hand.sound
	private comp: Option.Option<DynamicsCompressorNode> = Option.none()
	private ctx: Option.Option<AudioContext> = Option.none()
	private readonly comings = new Comings()
	private readonly flights = new Flights()
	private dice = 0x51_6a_11_01
	private inkFilter: Option.Option<BiquadFilterNode> = Option.none()
	private inkOpen = false
	private inkUntil = 0
	private lastBeingHitAt = -1
	private readonly lastVar = MutableHashMap.empty<SoundKind, number>()
	private readonly listener = {ex: 0, ey: 1.5, ez: 0, ready: false, rx: 1, ry: 0, rz: 0}
	private readonly run: (effect: Effect.Effect<void>) => void
	private started = false
	private weather: Option.Option<Weather> = Option.none()
	private warmCursor = 0

	private readonly warmQueue: readonly SoundKind[]

	constructor(run: (effect: Effect.Effect<void>) => void) {
		this.run = run
		const rest = Array.filter(SoundKind.literals, key => !Array.contains(PRIORITY, key))
		this.warmQueue = [...PRIORITY, ...rest]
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

	private ensureRunning() {
		Option.map(this.ctx, audio => {
			if (audio.state === 'running' || audio.state === 'closed') return
			if (Option.isNone(this.askedAt)) this.askedAt = Option.some(performance.now())
			this.settle(() => audio.resume())
		})
	}

	// After a call an iPhone can return a context whose clock stands while it says it runs, or one that never resumes.
	private watchClock() {
		Option.map(this.ctx, audio => {
			const now = performance.now()
			if (audio.state === 'running') this.askedAt = Option.none()
			if (audio.state !== 'running' || audio.currentTime !== this.clock) {
				this.clock = audio.currentTime
				this.movedAt = now
			}
			this.isStanding = now - this.movedAt > STANDS_MS
		})
	}

	private isStuck(now: number) {
		return this.isStanding || Option.exists(this.askedAt, askedAt => now - askedAt > WAITS_MS)
	}

	private drop() {
		Option.map(this.ctx, audio => {
			this.comings.clear()
			this.flights.clear()
			this.weather = Option.none()
			this.ctx = Option.none()
			this.inkFilter = Option.none()
			this.comp = Option.none()
			this.activeCharge = Option.none()
			this.activeSwings[0] = Option.none()
			this.activeSwings[1] = Option.none()
			this.askedAt = Option.none()
			this.isStanding = false
			this.inkOpen = false
			this.lastBeingHitAt = -1
			this.settle(() => audio.close())
		})
	}

	private getBuffer(kind: SoundKind, variant: number) {
		return Option.flatMap(this.ctx, audio => {
			const existing = pipe(
				this.buffers,
				MutableHashMap.get(kind),
				Option.getOrElse(() => Array.makeBy(VARIATIONS, () => Option.none<AudioBuffer>()))
			)
			const cached = existing[variant]
			if (Predicate.isNotUndefined(cached) && Option.isSome(cached)) return cached
			const pcm = renderSound(kind, variant)
			const buffer = audio.createBuffer(1, pcm.length, SR)
			buffer.copyToChannel(pcm, 0)
			MutableHashMap.set(
				this.buffers,
				kind,
				Array.map(existing, (entry, index) => (index === variant ? Option.some(buffer) : entry))
			)
			return Option.some(buffer)
		})
	}

	private pickVariant(kind: SoundKind) {
		const prev = pipe(this.lastVar, MutableHashMap.get(kind), Option.getOrElse(Function.constant(-1)))
		this.dice = nextDice(this.dice)
		const draw = Math.abs(this.dice) % Number.decrement(VARIATIONS)
		const next = draw >= prev ? Number.increment(draw) : draw
		MutableHashMap.set(this.lastVar, kind, next)
		return next
	}

	private spatial(at: Option.Option<Vec3>) {
		if (!this.listener.ready) return {gain: 1, pan: 0}
		return Option.match(at, {
			onNone: () => ({gain: 1, pan: 0}),
			onSome: point => {
				const dx = point[0] - this.listener.ex
				const dy = point[1] - this.listener.ey
				const dz = point[2] - this.listener.ez
				const d = Math.hypot(dx, dy, dz)
				if (d < 1e-3) return {gain: 1, pan: 0}
				const side = dx * this.listener.rx + dy * this.listener.ry + dz * this.listener.rz
				return {
					gain: clamp(1 / (1 + Number.max(0, d - 2.4) * 0.13), 0.22, 1),
					pan: clamp(side / Number.max(1.8, d * 0.72), -0.85, 0.85)
				}
			}
		})
	}

	private warmStep() {
		const end = performance.now() + 4
		while (this.warmCursor < this.warmQueue.length * VARIATIONS && performance.now() < end) {
			const kind = this.warmQueue[Math.floor(this.warmCursor / VARIATIONS)]
			if (Predicate.isNotUndefined(kind)) this.getBuffer(kind, this.warmCursor % VARIATIONS)
			this.warmCursor = Number.increment(this.warmCursor)
		}
		return this.warmCursor >= this.warmQueue.length * VARIATIONS
	}
	private warm(audio: AudioContext) {
		const step = Effect.sync(() => this.warmStep())
		return Effect.gen({self: this}, function* () {
			yield* Effect.sleep('16 millis')
			while (Option.contains(this.ctx, audio) && !(yield* step)) yield* Effect.sleep('4 millis')
		})
	}
	start() {
		const now = performance.now()
		if (Option.isSome(this.ctx) && this.isStuck(now) && now - this.remadeAt > REMAKE_MS) {
			this.remadeAt = now
			this.drop()
		}
		if (Option.isNone(this.ctx)) {
			// Heard in silent mode, and stops the user's music.
			setAudioSession('playback')
			this.movedAt = now
			this.clock = -1
			if (typeof AudioContext === 'undefined') return false
			const audio = new AudioContext({latencyHint: 'interactive'})
			const filter = audio.createBiquadFilter()
			filter.type = 'lowpass'
			filter.frequency.value = 20_000
			filter.Q.value = 1

			const compressor = audio.createDynamicsCompressor()
			compressor.threshold.value = -6
			compressor.knee.value = 6
			compressor.ratio.value = 6
			compressor.attack.value = 0.002
			compressor.release.value = 0.08

			const master = audio.createGain()
			this.master = Option.some(master)
			this.volume = hand.sound
			master.gain.value = 0.92 * this.volume ** 2

			filter.connect(compressor)
			compressor.connect(master)
			master.connect(audio.destination)

			this.ctx = Option.some(audio)
			this.inkFilter = Option.some(filter)
			this.comp = Option.some(compressor)

			audio.addEventListener('statechange', () => {
				if (!Option.contains(this.ctx, audio)) return
				if (audio.state === 'suspended' && document.visibilityState === 'visible') this.settle(() => audio.resume())
			})
			this.weather = Option.some(new Weather(audio, filter, this.run))
			this.run(this.warm(audio))
		}
		this.ensureRunning()
		this.started = true
		return true
	}

	private play(kind: SoundKind, options: PlayOptions = {}) {
		return Option.flatMap(this.ctx, audio => {
			if (audio.state !== 'running') return Option.none<ActiveVoice>()
			return Option.flatMap<AudioNode, ActiveVoice>(options.bypassInk === true ? this.comp : this.inkFilter, dest => {
				const variant = this.pickVariant(kind)
				return Option.map(this.getBuffer(kind, variant), buffer => {
					const src = audio.createBufferSource()
					src.buffer = buffer
					src.loop = options.loop ?? false

					const force = clamp(options.p ?? 1, 0.3, 3)
					const rate = clamp((1.06 - 0.095 * force) * (options.rateMul ?? 1), 0.72, 1.22)
					src.playbackRate.setValueAtTime(rate, audio.currentTime)

					const sp = this.spatial(Option.fromUndefinedOr(options.at))
					const gain = audio.createGain()
					const amp = clamp((0.56 + 0.44 * force) * sp.gain * (options.gainMul ?? 1), 0.08, 1.45)
					gain.gain.setValueAtTime(amp, audio.currentTime)

					const finalPan = Predicate.isNotUndefined(options.pan) ? clamp(options.pan, -1, 1) : sp.pan
					if (Math.abs(finalPan) > 0.01) {
						const panner = audio.createStereoPanner()
						panner.pan.setValueAtTime(finalPan, audio.currentTime)
						src.connect(gain)
						gain.connect(panner)
						panner.connect(dest)
					} else {
						src.connect(gain)
						gain.connect(dest)
					}

					src.start(audio.currentTime)
					return {gain, kind, src, t: audio.currentTime, v: variant} satisfies ActiveVoice
				})
			})
		})
	}

	private fadeVoice(voice: ActiveVoice, fadeSec: number, stopSec: number) {
		Option.map(this.ctx, audio => {
			try {
				voice.gain.gain.cancelScheduledValues(audio.currentTime)
				voice.gain.gain.setValueAtTime(voice.gain.gain.value, audio.currentTime)
				voice.gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + fadeSec)
				voice.src.stop(audio.currentTime + stopSec)
			} catch {
				// Voice already stopped.
			}
		})
	}

	private duckSwing(who: number) {
		const slot: SwingSlot = who === 1 ? 1 : 0
		Option.map(this.activeSwings[slot], voice => {
			this.fadeVoice(voice, 0.035, 0.04)
			this.activeSwings[slot] = Option.none()
		})
	}

	private stopCharge() {
		Option.map(this.activeCharge, voice => {
			this.fadeVoice(voice, 0.045, 0.05)
			this.activeCharge = Option.none()
		})
	}

	private openInkWorld() {
		Option.map(this.ctx, audio => {
			Option.map(this.inkFilter, filter => {
				this.inkOpen = true
				this.inkUntil = audio.currentTime + 1.25
				filter.frequency.cancelScheduledValues(audio.currentTime)
				filter.frequency.setValueAtTime(filter.frequency.value, audio.currentTime)
				filter.frequency.exponentialRampToValueAtTime(520, audio.currentTime + 0.09)
				filter.Q.setValueAtTime(1.25, audio.currentTime)
				this.play('ink_enter', {bypassInk: true, gainMul: 0.78, p: 1})
			})
		})
	}

	private closeInkWorld() {
		if (!this.inkOpen) return
		Option.map(this.ctx, audio => {
			Option.map(this.inkFilter, filter => {
				this.inkOpen = false
				filter.frequency.cancelScheduledValues(audio.currentTime)
				filter.frequency.setValueAtTime(Number.max(200, filter.frequency.value), audio.currentTime)
				filter.frequency.exponentialRampToValueAtTime(20_000, audio.currentTime + 0.17)
				filter.Q.setValueAtTime(1, audio.currentTime)
				this.play('ink_exit', {bypassInk: true, gainMul: 0.65, p: 1})
			})
		})
	}

	flight(event: WireEvent, seconds: number) {
		Option.zipWith(this.ctx, this.comp, (audio, to) => {
			if (audio.state === 'running') {
				this.flights.hear(event, seconds, this.listener, audio, to, () =>
					this.getBuffer('wave_run', this.pickVariant('wave_run'))
				)
			}
		})
	}
	// The blows that are on their way, and the light that goes out as its cage meets the ground.
	watch(standing: readonly Standing[]) {
		Option.zipWith(this.ctx, this.comp, (audio, to) => {
			if (audio.state !== 'running') return
			const fallen = this.comings.follow(standing, {audio, ear: this.listener, to}, kind =>
				this.getBuffer(kind, this.pickVariant(kind))
			)
			for (const one of fallen) {
				Option.map(VOICES[one.body.kind.name].out, kind =>
					this.play(kind, {at: [one.at.x, one.at.y, one.at.z], bypassInk: true, p: 1.1})
				)
			}
		})
	}

	// What a body says in its own way.
	private says(
		ev: SoundEventOptions,
		kind: SoundKind,
		who: SwingSlot,
		how: {readonly p: number; readonly rateMul: number}
	) {
		const calls = ev.n === 'white' || ev.n === 'red'
		const p = ev.n === 'step' ? clamp(how.p, 0.45, 1.35) : how.p
		if (ev.n === 'cut') this.duckSwing(who)
		const voice = this.play(kind, {at: ev.at, bypassInk: calls, p, pan: ev.pan, rateMul: how.rateMul})
		if (ev.n === 'cut') this.activeSwings[who] = voice
		return voice
	}

	event(ev: SoundEventOptions) {
		if (String.isEmpty(ev.n) || !this.started) return Option.none<ActiveVoice>()
		return Option.flatMap(this.ctx, audio => {
			if (audio.state !== 'running') return Option.none<ActiveVoice>()
			const who: SwingSlot = ev.who === 1 ? 1 : 0
			const other: SwingSlot = who === 1 ? 0 : 1
			const p = ev.p ?? 1
			const m = ev.m ?? ''
			const rateMul = ev.other === true ? 0.8 : 1
			if (ev.n === 'wavehit') return this.play('wave_hit', {at: ev.at, p: 0.6 + p})
			if (ev.n === 'wavebreak') return this.play('wave_break', {at: ev.at, p: 1})
			if (ev.n === 'beckon') return this.play('land_iron', {at: ev.at, gainMul: 0.6, p: 0.8})
			if (Predicate.isNotUndefined(ev.voice)) return this.says(ev, ev.voice, who, {p, rateMul})
			const mapped = SIMPLE_EVENT_SOUNDS[ev.n]
			if (Predicate.isNotUndefined(mapped)) return this.play(mapped, {at: ev.at, p, pan: ev.pan, rateMul})

			return Match.value(ev.n).pipe(
				Match.when('cut', () => {
					this.stopCharge()
					const heavy = p > 1.35 || Option.isSome(String.match(m, HEAVY_RE))
					this.duckSwing(who)
					const voice = this.play(heavy ? 'swing_heavy' : 'swing_light', {at: ev.at, p, pan: ev.pan, rateMul})
					this.activeSwings[who] = voice
					return voice
				}),
				Match.when('cutend', () => {
					this.activeSwings[who] = Option.none()
					return Option.none<ActiveVoice>()
				}),
				Match.when('miss', () => {
					this.stopCharge()
					return this.play('miss', {at: ev.at, p, pan: ev.pan})
				}),
				Match.when('charge', () => {
					this.stopCharge()
					const voice = this.play('charge', {at: ev.at, gainMul: 0.9, p: 1, pan: ev.pan})
					this.activeCharge = voice
					return voice
				}),
				Match.when('chargeend', () => {
					this.stopCharge()
					return Option.none<ActiveVoice>()
				}),
				Match.when('heavy', () => {
					this.stopCharge()
					return this.play('swing_heavy', {at: ev.at, p: Number.max(1.5, p), pan: ev.pan})
				}),
				Match.when('hit', () => {
					this.duckSwing(who)
					if (who === 1 || ev.target === 'hero') {
						this.lastBeingHitAt = audio.currentTime
						return this.play('being_hit', {at: ev.at, p, pan: ev.pan})
					}
					const mat = ev.material ?? 'cloth'
					if (mat === 'stone') return this.play('land_stone', {at: ev.at, p, pan: ev.pan})
					if (mat === 'iron') return this.play('land_iron', {at: ev.at, p, pan: ev.pan})
					const full = ev.full === true || p >= 2.5
					const heavy = !full && (p >= 1.5 || Option.isSome(String.match(m, HEAVY_RE)))
					const meets = VOICES[ev.on ?? 'first']
					const land = pipe(
						meets.drawn,
						Option.filter(() => ev.drawn === true),
						Option.match({onNone: () => meets.land, onSome: Struct.get('land')})
					)
					const kind = heavy ? land.heavy : land.light
					const clothForce = heavy ? 1.08 : p
					return this.play(full ? land.full : kind, {at: ev.at, p: full ? 1.15 : clothForce, pan: ev.pan})
				}),
				Match.when('hurt', () => {
					if (who === 0 && audio.currentTime - this.lastBeingHitAt > 0.06) {
						this.lastBeingHitAt = audio.currentTime
						return this.play('being_hit', {at: ev.at, p, pan: ev.pan})
					}
					return Option.none<ActiveVoice>()
				}),
				Match.when('block', () => {
					this.duckSwing(other)
					return this.play('block', {at: ev.at, p, pan: ev.pan})
				}),
				Match.when('parry', () => {
					this.duckSwing(other)
					this.stopCharge()
					return this.play('parry', {at: ev.at, bypassInk: true, p: Number.max(1, p), pan: ev.pan})
				}),
				Match.when('die', () => {
					this.stopCharge()
					return this.play('die', {at: ev.at, p: Number.max(1.1, p), pan: ev.pan})
				}),
				Match.when('down', () => this.play('land', {at: ev.at, p: Number.max(1.3, p), pan: ev.pan, rateMul: 0.86})),
				Match.when('dash', () => {
					this.stopCharge()
					return this.play('dash', {at: ev.at, p, pan: ev.pan})
				}),
				Match.when('fallcut', () =>
					this.play('swing_heavy', {at: ev.at, p: Number.max(1.4, p), pan: ev.pan, rateMul: 1.08})
				),
				Match.when('slam', () => this.play('slam', {at: ev.at, p: Number.max(1.3, p), pan: ev.pan})),
				Match.when('wall', () => {
					this.duckSwing(who)
					if (m === 'body') return this.play('land', {at: ev.at, p: p * 0.7, pan: ev.pan, rateMul: 0.9})
					const thing = ev.thing ?? ''
					const woodOrStone: SoundKind = Option.isSome(String.match(thing, WOOD_RE)) ? 'step_wood' : 'land_stone'
					const kind: SoundKind = Option.isSome(String.match(thing, IRON_RE)) ? 'land_iron' : woodOrStone
					return this.play(kind, {at: ev.at, gainMul: kind === 'step_wood' ? 1.35 : 0.92, p, pan: ev.pan})
				}),
				Match.when('step', () => {
					const candidate = `step_${ev.surface ?? 'stone'}`
					const kind: SoundKind = Schema.is(SoundKind)(candidate) ? candidate : 'step_stone'
					return this.play(kind, {at: ev.at, p: clamp(p, 0.45, 1.35), pan: ev.pan})
				}),
				Match.when('crit', () => {
					this.openInkWorld()
					return Option.none<ActiveVoice>()
				}),
				Match.when('critend', () => {
					this.closeInkWorld()
					return Option.none<ActiveVoice>()
				}),
				Match.orElse(name =>
					Schema.is(SoundKind)(name) ? this.play(name, {at: ev.at, p, pan: ev.pan}) : Option.none<ActiveVoice>()
				)
			)
		})
	}

	frame(listener: ListenerPoseOptions, t: number, hero: Vec3) {
		if (this.volume !== hand.sound) {
			this.volume = hand.sound
			Option.map(this.master, master => {
				master.gain.setTargetAtTime(0.92 * this.volume ** 2, master.context.currentTime, 0.02)
			})
		}
		this.watchClock()
		if (Predicate.isNotUndefined(listener.eye) && Predicate.isNotUndefined(listener.at)) {
			this.listener.ex = listener.eye[0]
			this.listener.ey = listener.eye[1]
			this.listener.ez = listener.eye[2]
			const fx = listener.at[0] - listener.eye[0]
			const fz = listener.at[2] - listener.eye[2]
			const rawLen = Math.hypot(fx, fz)
			const len = rawLen > 0 ? rawLen : 1
			this.listener.rx = -fz / len
			this.listener.ry = 0
			this.listener.rz = fx / len
			this.listener.ready = true
		} else if (Predicate.isNotUndefined(listener.x) && Predicate.isNotUndefined(listener.z)) {
			this.listener.ex = listener.x
			this.listener.ey = listener.y ?? 1.5
			this.listener.ez = listener.z
			const yaw = listener.yaw ?? 0
			this.listener.rx = -Math.cos(yaw)
			this.listener.ry = 0
			this.listener.rz = Math.sin(yaw)
			this.listener.ready = true
		}
		Option.map(this.weather, weather => weather.step(t, hero, this.listener))
		Option.map(this.ctx, audio => this.flights.follow(this.listener, audio.currentTime))
		if (this.inkOpen) {
			Option.map(this.ctx, audio => {
				if (audio.currentTime >= this.inkUntil) this.closeInkWorld()
			})
		}
	}

	// WebKit lets go of the phone's sound only once the type is 'auto' again and then no context is left.
	leave() {
		setAudioSession('auto')
		this.drop()
	}
}
