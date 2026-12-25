import {Number} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'
import {registerWall} from '@deslop/runtime/iphone/wall'

registerWall({app: 'deploy', name: 'Deploy', tiles: Number.increment(APP_NAMES.length)})
