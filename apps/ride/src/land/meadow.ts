// Green hills under a summer sky.
import {rolling} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {VariantId} from '#room/contract.ts'

export const meadow: Land = {
	...rolling(1, 1),
	id: VariantId.make('meadow'),
	name: 'Meadow',
	paint: colours(
		'#1a4f36 #246234 #367a30 #5e9e2e #9ec433 #d6d445 #f59933 #fcc24c #b85721 #ffb847 #804730 #5c9c33 #a1664a #73b038'
	),
	sky: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the sky is a painting, no colour of the interface
		'#2b57bd #4073d9 #578ff0 #8fbffa #fcdebd #fff2d6 #ffcfad #ccb8de #9494cf #6973b5 #5c949e #477d80 #73a8a8 #99bff2'
	)
}
