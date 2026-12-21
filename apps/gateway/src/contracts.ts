import {DirectoryRpcs} from '@deslop/runtime/shared/identity'

import {AiMeteringRpcs} from '#ai-metering/contract.ts'
import {AiProxyRpcs} from '#ai-proxy/contract.ts'
import {DirectorySessions} from '#sessions/contract.ts'
import {DeviceRpcs} from '#tailnet/contract.ts'

export const RpcContracts = AiProxyRpcs.merge(AiMeteringRpcs, DirectoryRpcs, DeviceRpcs, DirectorySessions)
