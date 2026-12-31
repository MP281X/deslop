// The one way to start a worker and the one way for a worker to serve. Whoever started one always hears that it failed:
// it did not load, it crashed, a job of it failed, or a message could not be read.
import {Cause, Effect, Layer, MutableRef, Predicate, Stream, pipe} from 'effect'

// What a worker is sent and what it answers, named once beside its job.
export type Work<Message, Answer> = {readonly answer: Answer; readonly message: Message}

export type Hired<W extends Work<unknown, unknown>> = {
	readonly send: (message: W['message'], transfer: Transferable[]) => void
	readonly terminate: () => void
}

// A worker that failed is over: it is heard of once, and no answer of it comes any more.
export function hire<W extends Work<unknown, unknown>>(
	worker: Worker,
	hears: {readonly answers: (answer: W['answer']) => void; readonly fails: (reason: string) => void}
): Hired<W> {
	const over = MutableRef.make(false)
	function terminate() {
		over.current = true
		worker.terminate()
	}
	function fails(reason: string) {
		if (over.current) return
		terminate()
		hears.fails(reason)
	}
	worker.addEventListener('message', (event: MessageEvent<W['answer']>) => {
		if (!over.current) hears.answers(event.data)
	})
	// A worker that did not load says no more than that.
	worker.addEventListener('error', event => {
		fails(Predicate.isString(event.message) ? event.message : 'Not loaded')
	})
	worker.addEventListener('messageerror', () => {
		fails('Unreadable answer')
	})
	return {
		send(message, transfer) {
			worker.postMessage(message, {transfer})
		},
		terminate
	}
}

// Does one job after the other, inside the worker. One that fails is an error of the worker itself.
export function serve<W extends Work<unknown, unknown>>(
	job: (
		message: W['message'],
		answer: (answer: W['answer'], transfer: Transferable[]) => void
	) => Effect.Effect<unknown, {readonly message: string}>
) {
	self.addEventListener('messageerror', () => {
		reportError('Unreadable job')
	})
	pipe(
		Stream.fromEventListener<MessageEvent<W['message']>>(self, 'message'),
		Stream.runForEach(event =>
			job(event.data, (answer, transfer) => {
				postMessage(answer, {transfer})
			})
		),
		Effect.tapCause(cause => Effect.sync(() => reportError(Cause.squash(cause)))),
		Layer.effectDiscard,
		Layer.launch,
		Effect.runFork
	)
}
