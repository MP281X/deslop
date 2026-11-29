import {FlightsRpcs} from '#flights/contract.ts'
import {PushRpcs} from '#push/contract.ts'

export const RpcContracts = FlightsRpcs.merge(PushRpcs)
