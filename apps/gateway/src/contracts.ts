import {Forwarded} from '@deslop/runtime/shared/auth'
import {DirectoryRpcs} from '@deslop/runtime/shared/identity'

import {AiMeteringRpcs} from '#ai-metering/contract.ts'
import {AiProxyRpcs} from '#ai-proxy/contract.ts'

export const RpcContracts = AiProxyRpcs.merge(AiMeteringRpcs, DirectoryRpcs.annotateRpcs(Forwarded, true))
