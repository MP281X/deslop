// Runtime Web Audio player for the frozen fight sound engine (lab/sound/kept/2/sound.js).
import {Array, Function, Match, MutableHashMap, Number, Option, Predicate, Schema, String, pipe} from 'effect'

import {SR, SoundKind, VARIATIONS, renderSound} from './synth.ts'

import {clamp, nextDice} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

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
	readonly full?: boolean | undefined
	readonly m?: string | undefined
	readonly material?: SoundMaterial | undefined
	readonly n: string
	readonly p?: number | undefined
	readonly pan?: number | undefined
	readonly surface?: SoundSurface | undefined
	readonly target?: string | undefined
	readonly thing?: string | undefined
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

export class FightSound {
	private activeCharge: Option.Option<ActiveVoice> = Option.none()
	private readonly activeSwings: [Option.Option<ActiveVoice>, Option.Option<ActiveVoice>] = [
		Option.none(),
		Option.none()
	]
	private readonly buffers = MutableHashMap.empty<SoundKind, readonly Option.Option<AudioBuffer>[]>()
	private comp: Option.Option<DynamicsCompressorNode> = Option.none()
	private ctx: Option.Option<AudioContext> = Option.none()
	private dice = 0x51_6a_11_01
	private inkFilter: Option.Option<BiquadFilterNode> = Option.none()
	private inkOpen = false
	private inkUntil = 0
	private lastBeingHitAt = -1
	private readonly lastVar = MutableHashMap.empty<SoundKind, number>()
	private readonly listener = {ex: 0, ey: 1.5, ez: 0, ready: false, rx: 1, ry: 0, rz: 0}
	private started = false
	private warmCursor = 0
	private warmDone = false
	private readonly warmQueue: readonly SoundKind[]

	constructor() {
		const rest = Array.filter(SoundKind.literals, key => !Array.contains(PRIORITY, key))
		this.warmQueue = [...PRIORITY, ...rest]
	}

	private ensureRunning() {
		return Option.exists(this.ctx, audio => {
			if (audio.state === 'suspended' || audio.state === 'interrupted') {
				// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Web Audio API Promise.catch ignores autoplay rejection.
				audio.resume().catch(Function.constUndefined)
			}
			return audio.state === 'running'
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
		// oxlint-disable-next-line eslint/no-bitwise -- Unsigned modulo for non-repeating sound variation.
		const draw = (this.dice >>> 0) % Number.decrement(VARIATIONS)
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
		if (this.warmDone || Option.isNone(this.ctx)) return
		const kind = this.warmQueue[this.warmCursor]
		if (Predicate.isUndefined(kind)) {
			this.warmDone = true
			return
		}
		this.warmCursor = Number.increment(this.warmCursor)
		for (const variant of Array.makeBy(VARIATIONS, Function.identity)) {
			this.getBuffer(kind, variant)
		}
		if (this.warmCursor < this.warmQueue.length) {
			requestAnimationFrame(() => {
				this.warmStep()
			})
		} else {
			this.warmDone = true
		}
	}

	start() {
		if (Option.isNone(this.ctx)) {
			// Keep the user's background music playing on iOS Safari 17+.
			try {
				if (Predicate.isNotUndefined(navigator.audioSession)) navigator.audioSession.type = 'ambient'
			} catch {
				// Ignore browsers without AudioSession.
			}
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
			master.gain.value = 0.92

			filter.connect(compressor)
			compressor.connect(master)
			master.connect(audio.destination)

			this.ctx = Option.some(audio)
			this.inkFilter = Option.some(filter)
			this.comp = Option.some(compressor)

			audio.addEventListener('statechange', () => {
				if (audio.state === 'suspended' && document.visibilityState === 'visible') {
					// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Web Audio API Promise.catch ignores autoplay rejection.
					audio.resume().catch(Function.constUndefined)
				}
			})
			requestAnimationFrame(() => {
				this.warmStep()
			})
		}
		this.ensureRunning()
		this.started = true
		return true
	}

	resume() {
		this.ensureRunning()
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

	event(ev: SoundEventOptions) {
		if (String.isEmpty(ev.n) || !this.started) return Option.none<ActiveVoice>()
		return Option.flatMap(this.ctx, audio => {
			if (audio.state !== 'running') return Option.none<ActiveVoice>()
			const who: SwingSlot = ev.who === 1 ? 1 : 0
			const other: SwingSlot = who === 1 ? 0 : 1
			const p = ev.p ?? 1
			const m = ev.m ?? ''
			const mapped = SIMPLE_EVENT_SOUNDS[ev.n]
			if (Predicate.isNotUndefined(mapped)) return this.play(mapped, {at: ev.at, p, pan: ev.pan})

			return Match.value(ev.n).pipe(
				Match.when('cut', () => {
					this.stopCharge()
					const heavy = p > 1.35 || Option.isSome(String.match(m, HEAVY_RE))
					this.duckSwing(who)
					const voice = this.play(heavy ? 'swing_heavy' : 'swing_light', {at: ev.at, p, pan: ev.pan})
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
					const clothKind: SoundKind = heavy ? 'land_cloth_heavy' : 'land_cloth'
					const clothForce = heavy ? 1.08 : p
					return this.play(full ? 'land_cloth_full' : clothKind, {at: ev.at, p: full ? 1.15 : clothForce, pan: ev.pan})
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

	frame(listener: ListenerPoseOptions = {}) {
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
		if (this.inkOpen) {
			Option.map(this.ctx, audio => {
				if (audio.currentTime >= this.inkUntil) this.closeInkWorld()
			})
		}
	}

	suspend() {
		Option.map(this.ctx, audio => {
			if (audio.state === 'running') {
				// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Web Audio API Promise.catch ignores suspend rejection.
				audio.suspend().catch(Function.constUndefined)
			}
		})
	}
}
