// What there is to see and hear of a deed, on every machine that learns of it.
import {Match, Option, Tuple} from 'effect'

import {Happening} from './body.ts'
import {Deed, wayTo} from './foe.ts'
import type {Foe} from './foe.ts'
import {lerp} from './math.ts'
import type {Outcome} from './timeline.ts'

export function happeningOf(deed: Deed, foe: Foe, outcome: Option.Option<Outcome>, floor: number) {
	const way = wayTo(deed, foe)
	const from = {by: deed.by, dx: way.x, dz: way.z}
	const to = {by: deed.by, dx: -way.x, dz: -way.z}
	// So much of the way to the enemy, so high.
	function at(share: number, height: number) {
		return Tuple.make(lerp(deed.x, foe.x, share), floor + height, lerp(deed.z, foe.z, share))
	}
	return Deed.match(deed, {
		Answered: answered =>
			Match.value(answered.how).pipe(
				Match.when('release', () => Happening.cases.Evaded.make({...from, at: at(0, 0)})),
				Match.whenOr('parry', 'catch', 'pin', () => Happening.cases.Parried.make({...from, at: at(0.48, 1.38)})),
				Match.when('dodge', () => Happening.cases.Evaded.make({...from, at: at(0, 0)})),
				Match.when('fall', () => Happening.cases.Died.make({...to, at: at(0.36, 1.05)})),
				Match.when('hurt', () => Happening.cases.Hurt.make({...to, at: at(0.36, 1.05), isCrushed: false})),
				Match.when('crush', () => Happening.cases.Hurt.make({...to, at: at(0.36, 1.05), isCrushed: true})),
				Match.exhaustive,
				Option.some
			),
		Cut: cut =>
			Option.flatMap(outcome, one =>
				Match.value(one.result).pipe(
					Match.when('blocked', () => Option.some(Happening.cases.Blocked.make({...from, at: at(0.55, 1.15)}))),
					Match.when('felled', () =>
						Option.some(Happening.cases.Felled.make({...from, at: at(0.62, 1.12), isHeavy: cut.isHeavy}))
					),
					Match.when('landed', () =>
						Option.some(
							Happening.cases.Landed.make({...from, at: at(0.62, 1.12), damage: one.damage, isHeavy: cut.isHeavy})
						)
					),
					Match.when('missed', () => Option.none()),
					Match.exhaustive
				)
			),
		Painted: () => Option.none()
	})
}
