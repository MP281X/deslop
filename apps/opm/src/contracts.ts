import {RpcMember} from '@deslop/runtime/shared/auth'

import {ChaptersRpcs} from '#chapters/contract.ts'

export const RpcContracts = ChaptersRpcs.middleware(RpcMember)
