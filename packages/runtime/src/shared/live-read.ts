import {Duration, Effect, Stream} from 'effect'

// Queue invalidations, not reads: retain the latest during a read and its cooldown, a second unless a slower read asks for longer.
export function liveRead<A, E, R>(read: Effect.Effect<A, E, R>, cooldown: Duration.Input = Duration.seconds(1)) {
	return <E2, R2>(invalidations: Stream.Stream<unknown, E2, R2>) =>
		invalidations.pipe(
			Stream.buffer({capacity: 1, strategy: 'sliding'}),
			Stream.flatMap(() => Stream.concat(Stream.fromEffect(read), Stream.fromEffectDrain(Effect.sleep(cooldown))))
		)
}
