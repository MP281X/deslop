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
	// Who listened on the port when it was published; Deploy withdraws the site from a new owner of the port and publishes it again when this owner listens again.
	owner: Schema.String,
	port: ExposeInput.fields.port,
	// What should be true on the machine: `removing` is saved before any external change and never published again.
	state: Schema.Literals(['active', 'removing'])
}) {
	static readonly table = 'exposures'
}
