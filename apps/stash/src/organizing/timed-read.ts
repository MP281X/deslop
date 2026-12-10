import {Function, Metric, Option} from 'effect'
import type {Effect} from 'effect'

import {DURATION_BOUNDARIES, timed} from '@deslop/runtime/shared/metrics'

import {sourceOf} from '#notes/shared.ts'

// How long a source read took, by the source kind.
const readDuration = Metric.histogram('stash.read.duration', {
	boundaries: DURATION_BOUNDARIES,
	description: 'Source read duration in milliseconds by source'
})

// Times a source read under the kind its link names.
export function timedRead<A, E, R>(link: string, effect: Effect.Effect<A, E, R>) {
	const source = Option.getOrElse(
		Option.liftThrowable((value: string) => sourceOf(value))(link),
		Function.constant('Website')
	)
	return timed(readDuration, {source}, effect)
}
