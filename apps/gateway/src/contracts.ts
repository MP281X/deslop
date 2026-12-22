import {AiMeteringRpcs} from '#ai-metering/contract.ts'
import {AiProxyRpcs} from '#ai-proxy/contract.ts'
import {SessionsRpcs} from '#sessions/contract.ts'

export const RpcContracts = AiProxyRpcs.merge(AiMeteringRpcs, SessionsRpcs)
