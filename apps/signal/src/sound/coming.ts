// What a body does that goes on sounding: a blow on its way, and paper that tears and burns. It moves with the body and
// stays loud from afar. Stopped, it is silent.
import {Array, Function, HashSet, MutableHashMap, Option, Predicate} from 'effect'

import type {Bank} from './bank.ts'
import {coming} from './ear.ts'
import {Voice} from './lifecycle.ts'
import type {Out} from './lifecycle.ts'
import type {Voice as BodyVoice, Rips, SayOptions} from './voices.ts'

import {ROSTER} from '#figure/roster.ts'
import type {Standing} from '#hands/subject.ts'
import type {Act} from '#rules/act.ts'
import type {Fighter} from '#rules/fighter.ts'
import {clamp, larger, smaller} from '#rules/math.ts'

// Seconds between two looks at where somebody is.
const BEAT = 0.033

type Heard = {readonly at: Standing['at']; readonly say: SayOptions}

class Blow {
	at: number
	readonly move: string
	over = false
	readonly till: number
	readonly voice: Voice

	constructor(one: Standing, out: Out, sample: AudioBuffer, lead: {readonly most: number; readonly warns: boolean}) {
		const act: Act = one.body.act
		const touch = lead.warns ? act.contact : act.def.touch
		const left = touch > 0 ? (touch - act.t) / larger(0.1, act.rate) : lead.most
		const long = larger(0.25, smaller(lead.most, left))
		const place = coming(out.ear, one.at)
		this.at = out.audio.currentTime
		this.move = act.name
		const delay = lead.warns ? larger(0, left - long) : 0
		this.till = this.at + delay + long + 0.1
		this.voice = new Voice(
			out,
			[sample],
			{delay, gain: place.gain, pan: Option.some(place.pan), rate: clamp(sample.duration / long, 0.7, 1.4)},
			() => {
				this.over = true
			}
		)
	}

	follow(at: Standing['at'], out: Out, now: number) {
		if (now - this.at < BEAT) return
		this.at = now
		const place = coming(out.ear, at)
		this.voice.turn(place.pan, now, 0.03, 0.01)
		this.voice.loud(place.gain, now, 0.03, 0.01)
	}
}

// The paper gives way as fast as the tear grows, and the fire is as loud as it is wide.
class Tear {
	private at: number
	private readonly fire: Voice
	private open = false
	private readonly paper: Voice
	private rip = 0

	constructor(paper: AudioBuffer, fire: AudioBuffer, out: Out) {
		const silent = {gain: 0, loop: true, pan: Option.some(0), rate: 1}
		this.at = out.audio.currentTime
		this.paper = new Voice(out, [paper], silent, Function.constVoid)
		this.fire = new Voice(out, [fire], silent, Function.constVoid)
	}

	// Whether the last fibre has just gone.
	follow(one: Standing, out: Out, now: number) {
		const rip: number = one.body.tear.rip
		const since = now - this.at
		if (since >= BEAT) {
			const place = coming(out.ear, one.at)
			this.paper.loud(clamp((rip - this.rip) / since / 1.8) * 0.85 * place.gain, now, 0.02, 0.004)
			this.fire.loud(rip * rip * 0.6 * place.gain, now, 0.03, 0.004)
			for (const voice of [this.paper, this.fire]) voice.turn(place.pan, now, 0.04, 0.01)
			this.rip = rip
			this.at = now
		}
		const opened = rip > 0.97 && !this.open
		this.open = rip >= 0.5 && (this.open || opened)
		return opened
	}

	stop(now: number) {
		for (const voice of [this.paper, this.fire]) voice.hush(now, 0.03, 0.3)
	}
}

// One body: what it was doing in the last picture, and whether its fall has been heard.
class Sounding {
	private after = 0
	private before = ''
	private blow = Option.none<Blow>()
	private out = true
	private tear = Option.none<Tear>()

	quiet(now: number, keeps: (blow: Blow) => boolean = Function.constFalse) {
		this.blow = Option.filter(this.blow, blow => {
			if (blow.over) return false
			if (keeps(blow)) return true
			blow.voice.hush(now, 0.014, 0.08)
			return false
		})
	}

	// Whether the last fibre of its paper has just gone.
	rips(one: Standing, how: Rips, out: Out, bank: Bank) {
		const now: number = out.audio.currentTime
		if (one.body.tear.rip < 0.02) {
			this.mends(now)
			return false
		}
		if (Option.isNone(this.tear) && out.tracker.room(2)) {
			this.tear = Option.zipWith(bank.next(how.paper), bank.next(how.fire), (paper, fire) => new Tear(paper, fire, out))
		}
		return Option.exists(this.tear, tear => tear.follow(one, out, now))
	}

	mends(now: number) {
		Option.map(this.tear, tear => {
			tear.stop(now)
		})
		this.tear = Option.none()
	}

	acts(one: Standing, voice: BodyVoice, out: Out, bank: Bank) {
		const act: Act = one.body.act
		const now: number = out.audio.currentTime
		const lead = Option.fromUndefinedOr(act.on ? voice.leads[act.name] : undefined)
		this.quiet(now, blow => blow.move === act.name && now <= blow.till)
		if (act.t < 0.3 && (act.name !== this.before || act.t < this.after - 0.3)) {
			Option.map(lead, item => {
				const sample = Option.getOrUndefined(bank.next(item.kind))
				if (Predicate.isUndefined(sample) || !out.tracker.room(1, {contact: voice.warns})) return
				// The same blow begun anew.
				this.quiet(now)
				this.blow = Option.some(new Blow(one, out, sample, {most: item.most, warns: voice.warns}))
			})
		}
		Option.map(this.blow, blow => {
			blow.follow(one.at, out, now)
		})
		this.before = act.name
		this.after = act.t
		const met = one.body.dead && !this.out && Option.exists(lead, item => act.t >= item.most)
		this.out = one.body.dead && (this.out || met)
		return met
	}
}

export class Bodies {
	private readonly all = MutableHashMap.empty<Fighter, Sounding>()

	// Once a picture. Gives what is heard at once: a sheet that has just torn open, a light that met the ground.
	follow(standing: readonly Standing[], out: Out, bank: Bank) {
		const foes = Array.filter(standing, one => one.body.kind.foe)
		const now: number = out.audio.currentTime
		const here = HashSet.fromIterable(Array.map(foes, one => one.body))
		MutableHashMap.forEach(this.all, (sounding, body) => {
			if (HashSet.has(here, body)) return
			sounding.quiet(now)
			sounding.mends(now)
			MutableHashMap.remove(this.all, body)
		})
		const opened = Array.flatMap(foes, one =>
			Option.match(ROSTER[one.body.kind.name].voice.rips, {
				onNone: () => Array.empty<Heard>(),
				onSome: how => (this.of(one.body).rips(one, how, out, bank) ? [{at: one.at, say: {kind: how.opens}}] : [])
			})
		)
		const met = Array.flatMap(foes, one => {
			const voice: BodyVoice = ROSTER[one.body.kind.name].voice
			if (!this.of(one.body).acts(one, voice, out, bank)) return Array.empty<Heard>()
			return Array.map(Option.toArray(voice.out), kind => ({at: one.at, say: {kind, over: true, power: 1.1}}))
		})
		return [...opened, ...met]
	}

	private of(body: Fighter) {
		const known = Option.getOrUndefined(MutableHashMap.get(this.all, body))
		if (Predicate.isNotUndefined(known)) return known
		const sounding = new Sounding()
		MutableHashMap.set(this.all, body, sounding)
		return sounding
	}
}
