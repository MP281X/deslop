import {runApp} from '@deslop/runtime/server/cli'

import icon from './web/icon.svg'

import {paintings} from '#festival/handlers.ts'

runApp({icon, routes: paintings, store: false})
