import {RpcMember} from '@deslop/runtime/shared/auth'

import {ItemsRpcs} from '#items/contract.ts'

export const RpcContracts = ItemsRpcs.middleware(RpcMember)
