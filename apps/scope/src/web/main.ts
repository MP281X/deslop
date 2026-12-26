import {APPS_BY_USE} from '@deslop/components/wall'
import {mountWall} from '@deslop/runtime/web/wall'

// Scope does not trace itself.
mountWall({app: 'scope', name: 'Scope', telemetry: false, tiles: APPS_BY_USE})
