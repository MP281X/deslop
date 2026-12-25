import {Number} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'
import {TileId} from '@deslop/components/wall'
import {registerWall} from '@deslop/runtime/iphone/wall'

// The machine and each app.
registerWall({
	app: 'deploy',
	name: 'Deploy',
	small: {holder: TileId.make('helpers'), likely: 18},
	tiles: Number.increment(APP_NAMES.length)
})
