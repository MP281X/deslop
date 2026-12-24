import {WallRpcs} from '@deslop/runtime/shared/wall'

import {ActivityRpcs} from '#telemetry/contract.ts'

export const RpcContracts = WallRpcs.merge(ActivityRpcs)
