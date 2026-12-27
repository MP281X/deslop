// What everybody hears of a fight: my own as loud as it is, that of others by how far away they are.
import {Array, Function, Match, MutableHashMap, Number, Option, pipe} from 'effect'

import type {Fighter} from './fencer.ts'
import {openStudio, speak} from './voices.ts'
import type {Say, Studio, VoiceName} from './voices.ts'

import type {FoeView, Happening, Sign} from '#rules/body.ts'
import type {Vec3} from '#rules/math.ts'
import type {Footfall} from '#rules/pose.ts'

const PLAIN: Say = {arrives: 0, isHeavy: false, weight: 0}
// Metres at which a sound is half as loud, and where it is gone.
const HEARD = {half: 5, none: 32}
// Two feet are never heard sooner after one another, nor when they hardly move.
const STEPS = {apart: 0.108, pace: 0.8}

export class Sound {
	private ears: Vec3 = [0, 0, 0]
	// When each knight's foot was last heard.
	private readonly feet = MutableHashMap.empty<number, number>()
	private bound = false
	private sign = Option.none<Sign>()
	at = 0
	studio = Option.none<Studio & {readonly context: AudioContext | OfflineAudioContext}>()

	// Builds everything before a thumb can land; the first touch then only wakes it. Call it at both.
	unlock() {
		this.studio = Option.orElse(this.studio, openStudio)
		for (const studio of Option.toArray(this.studio)) {
			if (studio.context.state === 'suspended') {
				// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Before the first touch a browser may refuse; the next one asks again.
				studio.context.resume().catch(Function.constUndefined)
			}
		}
	}

	private say(name: VoiceName, share: number, say: Say = PLAIN) {
		if (share <= 0) return
		// Nothing is saved up for the first touch.
		for (const studio of Option.toArray(
			Option.filter(this.studio, one => one.context.state === 'running' || one.context instanceof OfflineAudioContext)
		)) {
			const gain = studio.context.createGain()
			gain.gain.value = share
			gain.connect(studio.out)
			speak(
				{...studio, out: gain},
				name,
				(studio.context instanceof OfflineAudioContext ? this.at : studio.context.currentTime) + 0.001,
				say
			)
		}
	}

	// How much is left of a sound from there.
	private shareAt(at: Vec3) {
		const far = Math.hypot(at[0] - this.ears[0], at[1] - this.ears[1], at[2] - this.ears[2])
		return far < HEARD.none ? 1 / (1 + far / HEARD.half) : 0
	}

	tell(happening: Happening, options: {readonly isMine: boolean}) {
		const share = options.isMine ? 1 : this.shareAt(happening.at)
		Match.value(happening).pipe(
			Match.tag('Blocked', () => {
				this.say('blocked', share)
			}),
			Match.tag('Died', () => {
				this.say('died', share)
			}),
			Match.tag(
				'Dodged',
				Function.constant({
					// Only seen; it is heard once it was clean.
				})
			),
			Match.tag('Evaded', () => {
				this.say('dodged', share)
			}),
			Match.tag('Felled', () => {
				this.say('killed', share)
			}),
			Match.tag('Hurt', () => {
				this.say('hurt', share)
			}),
			Match.tag('Landed', one => {
				const weight = one.isHeavy ? 'heavy' : 'landed'
				this.say(one.damage >= 150 ? 'snap' : weight, one.damage >= 150 ? 1 : share)
			}),
			Match.tag('Missed', () => {
				this.say('missed', share)
			}),
			Match.tag('Parried', () => {
				this.say('parried', share)
			}),
			Match.tag('Swung', one => {
				this.say('swing', share, {arrives: one.arrives, isHeavy: one.isHeavy, weight: 0})
			}),
			Match.exhaustive
		)
	}

	// Feet and warnings, after every step. `mine` is the id of my own knight.
	step(knights: readonly Fighter[], mine: number, foe: FoeView) {
		this.listen(foe)
		const me = Array.findFirst(knights, knight => knight.id === mine)
		for (const knight of Option.toArray(me)) this.ears = [knight.body.x, knight.body.y, knight.body.z]
		this.steps(knights, mine)
		const isFighting = Option.exists(me, knight => knight.body.isFighting)
		for (const sign of Option.toArray(foe.sign)) {
			if (!Option.contains(this.sign, sign)) this.say(sign, isFighting ? 1 : this.shareAt(foe.at))
		}
		this.sign = foe.sign
	}
	private listen(foe: FoeView) {
		const binds = foe.kind === 'reaper' && foe.action === 'strike' && foe.stop > 0.15
		if (binds && !this.bound) this.say('strain', 0.87)
		this.bound = binds
	}
	private steps(knights: readonly Fighter[], mine: number) {
		for (const knight of knights) {
			for (const footfall of knight.footfalls) {
				this.tread(footfall, knight, knight.id === mine ? 1 : this.shareAt(footfall.at))
			}
		}
	}

	private tread(footfall: Footfall, knight: Fighter, share: number) {
		if (footfall.kind !== 'step' && footfall.kind !== 'land') return
		const last = pipe(this.feet, MutableHashMap.get(knight.id), Option.getOrElse(Function.constant(-1)))
		const isTooSoon = knight.body.pace < STEPS.pace || knight.body.clock - last < STEPS.apart
		if (footfall.kind === 'step' && isTooSoon) return
		MutableHashMap.set(this.feet, knight.id, knight.body.clock)
		const weight = footfall.kind === 'land' ? 1.25 * footfall.power : Number.min(1, knight.body.pace * 0.175)
		this.say('foot', share, {...PLAIN, weight})
	}
}
