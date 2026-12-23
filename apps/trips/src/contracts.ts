import {ActivitiesRpcs} from '#activities/contract.ts'
import {FlightsRpcs} from '#flights/contract.ts'

export const RpcContracts = FlightsRpcs.merge(ActivitiesRpcs)
