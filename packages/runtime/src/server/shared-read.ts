import {Effect, Exit, Function, Schedule, Stream} from 'effect'

// One read for everyone who watches it, for as long as someone does; who comes later starts from its latest answer. A read that fails ends for all of them and begins again a second later: a watcher asleep on its connection keeps the read open, and would leave whoever comes next with the answer from before the failure.
export function sharedRead<A, E, R>(read: Stream.Stream<A, E, R>) {
	return read.pipe(
		Stream.map(Exit.succeed),
		// A crash too, which would hold it as a failure does.
		Stream.catchCause(cause => Stream.succeed(Exit.failCause(cause))),
		Stream.repeat(Schedule.spaced('1 second')),
		// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- This is sharedRead.
		Stream.share({capacity: 1, replay: 1, strategy: 'sliding'}),
		Effect.map(Stream.mapEffect(Function.identity))
	)
}
