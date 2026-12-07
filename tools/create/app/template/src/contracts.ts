import {RpcAdmin, RpcMember} from '@deslop/runtime/shared/auth'

import {ItemsRpcs} from '#items/contract.ts'

// Admin-only until the app decides who else may call it.
export const RpcContracts = ItemsRpcs.middleware(RpcAdmin).middleware(RpcMember)
