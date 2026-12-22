import {ActivityRpcs} from '#activity/contract.ts'
import {TelemetryRpcs} from '#telemetry/contract.ts'

export const RpcContracts = TelemetryRpcs.merge(ActivityRpcs)
