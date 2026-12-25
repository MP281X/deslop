import {APP_NAMES} from '@deslop/components/apps'
import {mountWall} from '@deslop/runtime/web/wall'

// Scope does not trace itself.
mountWall({app: 'scope', name: 'Scope', squares: APP_NAMES, telemetry: false, tiles: APP_NAMES.length})
