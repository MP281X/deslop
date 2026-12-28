import {Array, Cause, Effect, Exit, Layer, Logger, Option, Predicate, Schema} from 'effect'

import {answered, layerSpans} from '#shared/spans.ts'

// What a span of a person's copy may say: how the app worked, never on what. A key not named here, such as a host, a ride or a chapter, is left out.
const SAID =
	/^(?:db|effect|error|http|mcp\.method|rpc)\.|^gen_ai\.(?:operation|provider|request|tool|usage)\.|^server\.(?:round|rpc)$|^(?:bytes|changed|command|command\.arguments|command\.exit|count|kept|kind|outcome|provider|status|table|tool)$/u

// A failure by its kind alone, as its words may name what somebody saved, travels on or reads.
class UnsaidError extends Schema.TaggedError<UnsaidError, {readonly brand: unique symbol}>()('UnsaidError', {
	message: Schema.String
}) {}

// oxlint-disable-next-line @deslop/lint/no-unknown-parameter -- every span and log line of an app fails with its own union, defects included; only the tag is read.
function kindOf(error: unknown) {
	return Predicate.hasProperty(error, '_tag') && Predicate.isString(error._tag) ? error._tag : 'Defect'
}

function unsaid<E>(reason: Cause.Reason<E>) {
	if (Cause.isInterruptReason(reason)) return reason
	const error: unknown = Cause.isFailReason(reason) ? reason.error : reason.defect
	const said = UnsaidError.make({message: kindOf(error)})
	return Cause.makeFailReason(Predicate.isObject(error) ? answered(said, Option.some(error)) : said)
}

// What Scope and this machine's log hear of a person's copy of an app: that something ran, how long and how it ended, and the app's own words, but nothing that is the person's. The admin's own copy says all, as only the admin reads it.
export const layerDiscreet = Layer.merge(
	layerSpans(make => options => {
		const span = make(options)
		const record = span.attribute.bind(span)
		span.attribute = (key, value) => {
			if (SAID.test(key)) record(key, value)
		}
		const end = span.end.bind(span)
		span.end = (endTime, exit) =>
			end(
				endTime,
				Exit.isSuccess(exit) ? exit : Exit.failCause(Cause.fromReasons(Array.map(exit.cause.reasons, unsaid)))
			)
		return span
	}),
	Layer.unwrap(
		Effect.map(Logger.CurrentLoggers, loggers =>
			Logger.layer(
				Array.map(Array.fromIterable(loggers), logger =>
					Logger.make(options => {
						const [first, ...rest] = Array.ensure(options.message)
						const words = Predicate.isString(first) ? first : kindOf(first)
						logger.log({...options, cause: Cause.empty, message: [words, ...Array.map(rest, kindOf)]})
					})
				)
			)
		)
	)
)
