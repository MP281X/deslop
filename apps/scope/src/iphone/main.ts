import {APP_NAMES} from '@deslop/components/apps'
import {registerWall} from '@deslop/runtime/iphone/wall'

registerWall({app: 'scope', name: 'Scope', tiles: APP_NAMES.length})
