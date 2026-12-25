// A moor in bloom: small, quick hills.
import {rolling} from './land.ts'
import type {Land} from './land.ts'

import {colours} from '#rig/colours.ts'
import {VariantId} from '#room/contract.ts'

export const gorge: Land = {
	...rolling(0.82, 0.72),
	id: VariantId.make('gorge'),
	name: 'Gorge',
	paint: colours(
		'#2b2154 #422b6b #6b3d8a #9e59a6 #d48abd #f5c7d1 #edad29 #fcd957 #9e661f #fcd152 #473352 #336b6b #664c6b #528c75'
	),
	sky: colours(
		// oxlint-disable-next-line @deslop/lint/no-blue -- the sky is a painting, no colour of the interface
		'#1f3d99 #3357bd #5c7ae0 #a8adf5 #ffdbd1 #fff5e6 #ffd1c7 #dbadd6 #9e85c7 #6b61a8 #8075b2 #665c99 #998fc7 #c2c2f5'
	)
}
