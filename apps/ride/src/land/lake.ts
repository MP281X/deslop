// A green shore under a golden sky: short, steep hills.
import {rolling} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {VariantId} from '#room/contract.ts'

export const lake: Land = {
	...rolling(0.92, 1.3),
	id: VariantId.make('lake'),
	name: 'Lake',
	paint: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the ground is a painting, no colour of the interface
		'#053645 #084f59 #0d7373 #269e85 #73c987 #c9e88f #d6306b #f76b80 #7a1a52 #f26680 #57334c #0d6b66 #805266 #de5c7a'
	),
	sky: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the sky is a painting, no colour of the interface
		'#3d80a3 #6ba1ab #adc4a3 #edde99 #ffedbd #fff7d6 #ffd699 #f0ad8f #bd8a94 #807594 #709e8a #4c807a #9ebd8f #eddb9e'
	)
}
