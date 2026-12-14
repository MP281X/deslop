import {AsyncResult} from 'effect/reactivity'

import {GatewayReadFailure} from '#reads'

import {AiUsageWindow} from './contract.ts'

export type AiUsageRead = typeof AiUsageRead.Type
export const AiUsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: AiUsageWindow})
