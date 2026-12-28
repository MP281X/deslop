import {Number} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'
import {registerWall} from '@deslop/runtime/iphone/wall'

// The machine and each app.
registerWall({
	app: 'deploy',
	name: 'Deploy',
	small: {kinds: ['helper'], likely: 18},
	tiles: Number.increment(APP_NAMES.length)
})
