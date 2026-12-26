import {Schema} from 'effect'

import {APPS_BY_USE} from '@deslop/components/wall'

export type AppChoice = typeof AppChoice.Type
export const AppChoice = Schema.Literals(APPS_BY_USE)
