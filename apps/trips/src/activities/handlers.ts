import {Effect} from 'effect'

import {ActivitiesRpcs} from './contract.ts'
import {Activities} from './server.ts'

export const activitiesHandlers = ActivitiesRpcs.toLayerHandler(
	'activities.running',
	Effect.map(Activities, activities => activities.running)
)
