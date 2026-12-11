// Keep the baseline while the candidate is built. Only completed gestures belong in ms.
const label = Schema.String.check(Schema.isPattern(/\S/))
const batch = Schema.Struct({
	build: label,
	journey: label,
	fixture: label,
	device: label,
	pose: Schema.Literals(['folded', 'open', 'unfold', 'fold']),
	cache: Schema.Literals(['cold', 'warm']),
	ms: Schema.NonEmptyArray(Schema.Finite.check(Schema.isGreaterThan(0))),
	interrupted: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
})

function stats(sample) {
	const times = sample.ms.toSorted((a, b) => a - b)
	const n = times.length
	return {
		build: sample.build,
		completed: n,
		interrupted: sample.interrupted,
		medianMs: (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2,
		p95Ms: n < 20 ? null : times[Math.ceil(n * 0.95) - 1]
	}
}

T3.workflow(
	'duo-compare',
	{version: 1, payload: batch},
	Effect.fn(function* (before) {
		yield* T3.title(`${before.journey} · ${before.pose} · ${before.cache}`)
		const candidate = yield* T3.wait('candidate', {returns: batch, timeout: '7 days'})
		if (Option.isNone(candidate)) return yield* T3.stop('Missing candidate')
		const after = candidate.value
		for (const key of ['journey', 'fixture', 'device', 'pose', 'cache']) {
			if (before[key] !== after[key]) return yield* T3.stop(`Different ${key}`)
		}
		if (before.build === after.build) return yield* T3.stop('Same build')
		return {before: stats(before), after: stats(after)}
	})
)
