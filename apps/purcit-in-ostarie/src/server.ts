import {runApp} from '@deslop/runtime/server/cli'

import icon from './icon.svg'

runApp({access: 'guest', icon, store: false})
