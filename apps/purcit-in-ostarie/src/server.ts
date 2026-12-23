import {runApp} from '@deslop/runtime/server/cli'

import icon from './icon.svg'

runApp({icon, store: false, strangers: true})
