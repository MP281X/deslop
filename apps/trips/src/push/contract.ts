import {Schema} from 'effect'

import {bundleIds} from '@deslop/runtime/shared/bundle-id'
import {LocalCause} from '@deslop/runtime/shared/cause'

export class PushError extends Schema.TaggedError<PushError, {readonly brand: unique symbol}>()('PushError', {
	cause: LocalCause,
	message: Schema.String
}) {}

export type PushBundle = typeof PushBundle.Type
// The release app, on Apple's production push service, and the Simulator build, on its sandbox; the server pushes to no other app.
export const PushBundle = Schema.Literals([bundleIds('trips').release, bundleIds('trips').dev])

export type AlertCategory = typeof AlertCategory.Type
export const AlertCategory = Schema.Literals(['cancelled', 'diverted', 'boarding', 'gate', 'delay', 'connection'])
