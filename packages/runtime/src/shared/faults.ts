import {Schema} from 'effect'

import {DateTimeUtcFromFiniteMillis} from '#shared/time.ts'

export const DEPLOY_FAULTS_PATH = '/api/faults'
export const DEPLOY_LOCAL_PORT = 5102

// Which app or proxy Deploy is actively alerting on, and since when.
export class ActiveFault extends Schema.Class<ActiveFault, {readonly brand: unique symbol}>('runtime/ActiveFault')({
	app: Schema.NonEmptyString,
	since: DateTimeUtcFromFiniteMillis
}) {}

// Active faults Deploy is alerting on now, read by Scope so the same outage never raises two alerts.
export class ActiveFaults extends Schema.Class<ActiveFaults, {readonly brand: unique symbol}>('runtime/ActiveFaults')({
	apps: Schema.Array(ActiveFault),
	disk: Schema.Boolean
}) {}
