import {RpcMember} from '@deslop/runtime/shared/auth'

import {InventoryRpcs} from '#inventory/contract.ts'
import {MetricsRpcs} from '#metrics/contract.ts'

export const RpcContracts = MetricsRpcs.merge(InventoryRpcs).middleware(RpcMember)
