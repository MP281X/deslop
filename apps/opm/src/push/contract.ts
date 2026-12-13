import {Schema} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {ApnsToken, Device} from '@deslop/runtime/shared/apns'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'
import {LocalCause} from '@deslop/runtime/shared/cause'

import {ChapterIdentity} from '#chapters/contract.ts'

// The release app on the iPhone, the release app on the Simulator, and the development variant on the Simulator: the Simulator adds `.dev`, which the APNs sender reads as Apple's sandbox.
export type ChapterBundle = typeof ChapterBundle.Type
export const ChapterBundle = Schema.Literals([bundleIds('opm').release, bundleIds('opm').dev, bundleIds('opm').devDev])

export class PushError extends Schema.TaggedError<PushError, {readonly brand: unique symbol}>()('PushError', {
	cause: LocalCause,
	message: Schema.String
}) {}

export const PushRpcs = RpcGroup.make(
	Rpc.make('push.register', {
		error: PushError,
		payload: Device.insert.mapFields(fields => ({...fields, bundle: ChapterBundle, kind: Schema.Literal('alert')}))
	})
)

// A device a chapter is announced to, taken from the registered devices in the transaction that saves the chapter; done once Apple's answer is final.
export class ChapterDelivery extends Model.Class<ChapterDelivery>('Delivery')({
	...ChapterIdentity.fields,
	done: Schema.BooleanFromBit,
	token: Model.Sensitive(Schema.RedactedFromValue(ApnsToken))
}) {
	static readonly table = 'deliveries'
}
