import {runApp} from '@deslop/runtime/server/cli'

import icon from './icon.svg'

// Traces would keep each visitor's address and browser in Scope.
runApp({icon, store: false, telemetry: false})
