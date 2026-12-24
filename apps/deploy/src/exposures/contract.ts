import {Schema} from 'effect'

import {Model} from 'effect/schema'

import {ExposureName} from '#inventory/contract.ts'

// The name an app is published under, and the port it listens on.
export class ExposeInput extends Schema.Class<ExposeInput, {readonly brand: unique symbol}>('deploy/ExposeInput')({
	name: ExposureName.check(Schema.isNonEmpty(), Schema.isMaxLength(260)),
	port: Schema.Int.check(Schema.isBetween({maximum: 65_535, minimum: 1024}))
}) {}

// A public hostname Deploy owns in front of a local port.
export class Exposure extends Model.Class<Exposure>('Exposure')({
	hostname: Schema.String.check(
		Schema.isMaxLength(253),
		Schema.isPattern(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u)
	),
	name: ExposeInput.fields.name,
	port: ExposeInput.fields.port
}) {
	static readonly table = 'exposures'
}
