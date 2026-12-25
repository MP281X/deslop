// Black sand at sunset: long, low hills.
import {rolling} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {VariantId} from '#room/contract.ts'

export const canyon: Land = {
	...rolling(1.2, 0.85),
	id: VariantId.make('canyon'),
	name: 'Canyon',
	paint: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the ground is a painting, no colour of the interface
		'#1c1f3d #2b3057 #404773 #5c668f #858ca3 #d6ccc2 #f25924 #ff9e38 #99291f #ff8f33 #291f2e #c74c33 #473847 #f2853d'
	),
	sky: colours(
		'#572b70 #994075 #db636b #fa9c70 #ffd694 #ffedbd #ffbd85 #eb807a #9e5780 #663d75 #80476b #5c335c #b86670 #f2ad8f'
	)
}
