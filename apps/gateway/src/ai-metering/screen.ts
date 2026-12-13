import {AsyncResult} from 'effect/reactivity'

import {TimeFrame} from '@deslop/runtime/shared/time'

import {GatewayReadFailure} from '#reads'

import {AiUsageWindow} from './contract.ts'

export type AiUsageRead = typeof AiUsageRead.Type
export const AiUsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: AiUsageWindow})

export const aiMeteringFields = {aiUsage: AiUsageRead}
export const aiMeteringMessages = {AiUsage: {period: TimeFrame, result: AiUsageRead}}
