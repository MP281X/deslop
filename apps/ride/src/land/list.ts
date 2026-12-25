import {Array} from 'effect'

import {canyon} from './canyon.ts'
import {dunes} from './dunes.ts'
import {gorge} from './gorge.ts'
import type {Start, Trail} from './ground.ts'
import {hills} from './hills.ts'
import {lake} from './lake.ts'
import type {Land} from './land.ts'
import {meadow} from './meadow.ts'
import {Road} from './road.ts'
import {snow} from './snow.ts'
import {wood} from './wood.ts'

import {VariantId} from '#room/contract.ts'

// In the order one meets them first.
export const LANDS: Array.NonEmptyReadonlyArray<Land> = [meadow, lake, dunes, wood, snow, canyon, gorge]

// One at a time, the first is today's: every land in turn, then each on its own.
export const LAND: readonly [Trail, ...Trail[]] = [
	{begin: start => new Road(LANDS, start), id: VariantId.make('turns'), name: 'All in turn'},
	...Array.map(LANDS, land => ({begin: (start: Start) => new Road([land], start), id: land.id, name: land.name})),
	hills
]
