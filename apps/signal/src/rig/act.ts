// What a fighter of the rules is doing, as a move for his body.
import {Function, Match, Number, Option, Schema, pipe} from 'effect'

import {STANDING} from './moves.ts'
import type {Act, ActName} from './moves.ts'

import {hyp2} from '#rules/math.ts'
import type {Fighter} from '#rules/sim.ts'

const LASTS = {hurt: 0.34, parry: 0.24, pull: 0.45, throw: 0.4} as const
const CUTS = {
	air: 'air1',
	air2: 'air2',
	air3: 'air1',
	dull: 'dull',
	l1: 'l1',
	l2: 'l2',
	l3: 'l3',
	plunge: 'plunge',
	rise: 'heave'
} as const

const MomentName = Schema.Literals(['hurt', 'parry', 'pull', 'throw'])

// Something that came over him for a moment: a parry, a throw, a blow and from which side.
export type Moment = {readonly from: number; readonly name: typeof MomentName.Type; readonly t: number}

// Seconds since things happened that the rules do not count.
export type Since = {readonly hard: number; readonly hop: number; readonly land: number; readonly wall: number}

function as(name: ActName, t: number, how: Partial<Act> = {}) {
	return {...STANDING, name, t, ...how} satisfies Act
}

function flying(p: Fighter, since: Since) {
	if (since.wall < 0.3) return as('kick', since.wall)
	if (p.mv.trick === 'dive') return as('dive', p.air)
	if (since.hop < 0.45) return as('bounce', since.hop, {end: 0.45})
	if (p.air < 0.5 && (p.mv.trick === 'jump3' || p.mv.trick === 'high' || p.mv.trick === 'back')) {
		return as('flip', p.air)
	}
	return as('air', p.air, {speed: hyp2(p.vx, p.vz), up: p.vy})
}

// What his legs and the air make of him, when nothing else does.
function moving(p: Fighter, since: Since) {
	if (!p.ground) return flying(p, since)
	if (p.mv.slick > 0) return as('slide', p.t)
	const speed = hyp2(p.vx, p.vz)
	if (since.land < 0.3 && speed < 3) return as('land', since.land, {hard: since.hard})
	return speed > 0.5 ? as('run', p.t, {speed: Number.max(0.8, speed)}) : as('idle', p.t)
}

export function actOf(p: Fighter, since: Since, moment: Option.Option<Moment>) {
	const state = Match.value(p.s).pipe(
		Match.whenOr('brace', 'down', 'hurt', name => Option.some(as(name, p.t))),
		Match.when('cash', () => Option.some(as('l3', 0.13 + p.t))),
		Match.when('clang', () => Option.some(as('dull', 0.1 + p.t))),
		Match.when('dodge', () => Option.some(p.air0 ? as('flip', 0.08 + p.t) : as('dodge', p.t))),
		Match.when('move', () =>
			Option.some(
				as(CUTS[Option.getOrElse(p.k, Function.constant('l1' as const))], p.t, {
					end: Option.match(p.m, {onNone: Function.constant(0), onSome: m => (m.end > 2 ? 0 : m.end)})
				})
			)
		),
		Match.when('rise', () => Option.some(as('rise', p.t))),
		Match.when('free', () => Option.none()),
		Match.exhaustive
	)
	return pipe(
		state,
		Option.filter(() => p.s !== 'hurt'),
		Option.orElse(() =>
			pipe(
				moment,
				Option.filter(one => one.t < LASTS[one.name]),
				Option.map(one => as(one.name, one.t, {end: LASTS[one.name], from: one.from}))
			)
		),
		Option.orElse(() => state),
		Option.getOrElse(() => moving(p, since))
	)
}
