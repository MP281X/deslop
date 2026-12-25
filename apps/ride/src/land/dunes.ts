// Golden ground in autumn: long, high hills.
import {rolling} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {VariantId} from '#room/contract.ts'

export const dunes: Land = {
	...rolling(1.28, 1.35),
	id: VariantId.make('dunes'),
	name: 'Dunes',
	paint: colours(
		'#5c2121 #80331f #ad521c #db8021 #f2b033 #fcd96b #c72629 #e6522e #801a24 #eb5c33 #543338 #d13d24 #734747 #ed8024'
	),
	sky: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the sky is a painting, no colour of the interface
		'#0d5c80 #1a7899 #3d9cb0 #8fcfcc #fce8b8 #fff5d6 #ffd9a3 #e0b8ad #8c94ad #527394 #9e6b6b #804c57 #c28f75 #add6d6'
	)
}
