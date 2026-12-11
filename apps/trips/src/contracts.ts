import {ActivitiesRpcs} from '#activities/contract.ts'
import {FlightsRpcs} from '#flights/contract.ts'
import {PushRpcs} from '#push/contract.ts'

export const RpcContracts = FlightsRpcs.merge(PushRpcs, ActivitiesRpcs)
