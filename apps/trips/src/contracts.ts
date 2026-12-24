import {ActivitiesRpcs} from '#activities/contract.ts'
import {RidesRpcs} from '#rides/contract.ts'

export const RpcContracts = RidesRpcs.merge(ActivitiesRpcs)
