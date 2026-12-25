// Snow in the morning.
import {rolling} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {VariantId} from '#room/contract.ts'

export const snow: Land = {
	...rolling(1.1, 1.15),
	id: VariantId.make('snow'),
	name: 'Snow',
	paint: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the ground is a painting, no colour of the interface
		'#214578 #3669a1 #6ba1cf #abd4eb #def0f7 #fafaf2 #f59e6b #fccc9e #804c42 #f2a361 #4c3d4c #296170 #6b5c6b #b8dbe6'
	),
	sky: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the sky is a painting, no colour of the interface
		'#084a7a #0d6699 #248cba #80ccde #f7f0d6 #fffaeb #fcdecc #c7d1eb #80a8d1 #477aad #80adcc #5c8ab2 #b2d6e6 #b8e0f2'
	)
}
