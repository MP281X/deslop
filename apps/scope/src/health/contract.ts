import {Schema} from 'effect'

import {APP_NAMES} from '@deslop/components/apps'

export type AppChoice = typeof AppChoice.Type
export const AppChoice = Schema.Literals(APP_NAMES)
