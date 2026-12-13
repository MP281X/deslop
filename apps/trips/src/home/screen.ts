import type {SFSymbol} from '@deslop/components/model'

import type {Mode} from '#flights/contract.ts'

export const MODE_SYMBOLS = {bus: 'bus', flight: 'airplane', train: 'train.side.front.car'} satisfies Record<
	Mode,
	SFSymbol
>
