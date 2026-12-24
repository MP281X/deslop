import {APP_NAMES} from '@deslop/components/apps'
import {mountWall} from '@deslop/runtime/web/wall'

// The machine and the helpers stand beside the apps.
mountWall({app: 'deploy', name: 'Deploy', ranges: true, tiles: APP_NAMES.length + 2})
