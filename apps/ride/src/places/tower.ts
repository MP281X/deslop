// The Doorman's tower: a high court of concrete slabs that crack, tilt into ramps and sink under heavy blows.
import {Array, Option} from 'effect'

import {DEEP} from './place.ts'
import type {MapCell, PlaceSpec, SitePiece} from './place.ts'

const RAILS_EAST: readonly (readonly [number, number])[] = [
	[-15, -10],
	[-6, -0.5],
	[3, 8.5]
]

const RAILS_SOUTH: readonly (readonly [number, number])[] = [
	[-15, -9],
	[-6, 0.5],
	[4, 13]
]

const MAP: readonly (readonly MapCell[])[] = [
	[5, 2.6, 2.6, 2.6, 2.6, 2.6],
	[2.6, 'n', 0, 0, 'n', 0],
	[2.6, 0, 0, 0, 0, 0],
	['n', 0, 0, 0, 0, 0],
	[0, 0, 0, 0, 'w', DEEP],
	[0, 0, 0, 0, DEEP, DEEP]
]

function piece(
	id: string,
	min: readonly [number, number, number],
	max: readonly [number, number, number],
	use: SitePiece['use']
) {
	return {
		d: (max[2] - min[2]) / 2,
		h: (max[1] - min[1]) / 2,
		how: Option.none(),
		id,
		use,
		w: (max[0] - min[0]) / 2,
		x: (min[0] + max[0]) / 2,
		y: (min[1] + max[1]) / 2,
		z: (min[2] + max[2]) / 2
	} satisfies SitePiece
}

export const TOWER: PlaceSpec = {
	homes: [
		[0, 7],
		[-3, 8.5],
		[3, 8.5],
		[-5.5, 7],
		[5.5, 7],
		[-1.5, 10.5],
		[1.5, 10.5],
		[0, 12.5]
	],
	id: 'tower',
	items: [
		['spear', 5, 2],
		['shield', -5, 3],
		['hook', 7.5, -11.5],
		['blade', 10, 11]
	],
	map: MAP,
	name: 'Tower',
	site: [
		piece('w3', [-16.35, -8, 7.85], [-16.05, 25, 8.15], 'wall'),
		piece('w1', [-16.35, -8, -3.15], [-16.05, 22, -2.85], 'wall'),
		piece('p4', [15.3, -6, -15.6], [15.7, 11.6, -15.2], 'wall'),
		piece('p1', [15.3, -6, 15.2], [15.7, 6.5, 15.6], 'wall'),
		...Array.map(RAILS_EAST, (span, i) =>
			piece(`r${i}`, [15.3, -1, span[0]], [15.9, 0.42 + (i % 2) * 0.2, span[1]], 'rail')
		),
		...Array.map(RAILS_SOUTH, (span, i) =>
			piece(`s${i}`, [span[0], -1, 15.3], [span[1], 0.4 + (i % 2) * 0.25, 15.9], 'rail')
		)
	],
	stubs: [
		[-7.5, 7.5],
		[2.5, 12.5],
		[12.5, -2.5],
		[-2.5, -12.5]
	]
}
