import {Array, Context, Effect, Equal, Layer, Option, Schema, Stream, String, SubscriptionRef} from 'effect'

import {HttpClientRequest} from 'effect/http'

import {everySoOften} from '@deslop/runtime/server/rounds'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'

import {Commit, CommitApp} from './contract.ts'

// GitHub's answer for one path, cut to the date the page needs.
export type History = typeof History.Type
export const History = Schema.Array(
	Schema.Struct({commit: Schema.Struct({committer: Schema.Struct({date: Schema.DateTimeUtcFromString})})})
)

// An app's newest commit, or `kept` while GitHub cannot be read or has no history for it.
const newest = Effect.fnUntraced(function* (app: CommitApp, kept: readonly Commit[]) {
	return yield* fetchDecoded(
		HttpClientRequest.get('https://api.github.com/repos/MP281X/deslop/commits', {
			headers: {accept: 'application/vnd.github+json', 'user-agent': '@deslop/portfolio'},
			urlParams: {path: `apps/${String.toLowerCase(app)}`, per_page: 1}
		}),
		okJson(History),
		'10 seconds'
	).pipe(
		Effect.map(history =>
			Option.map(Array.head(history), entry => Commit.make({app, at: entry.commit.committer.date}))
		),
		Effect.catch(error => Effect.as(Effect.logWarning('GitHub commits unavailable', error), Option.none())),
		Effect.map(Option.orElse(() => Array.findFirst(kept, commit => commit.app === app)))
	)
})

// The newest commit of each app, read from GitHub without an account and off every visitor's path: a page gets the last good read at once, and none before the first.
export class Commits extends Context.Service<Commits, {readonly latest: Stream.Stream<readonly Commit[]>}>()(
	'@deslop/portfolio/commits/server/Commits'
) {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const latest = yield* SubscriptionRef.make<readonly Commit[]>([])
			// Twenty reads an hour stay well inside the sixty GitHub allows an address without an account.
			yield* everySoOften(
				'Commits.refresh',
				{every: '15 minutes', failed: 'The newest commits could not be read'},
				Effect.gen(function* () {
					const kept = yield* SubscriptionRef.get(latest)
					const read = Array.getSomes(
						yield* Effect.forEach(CommitApp.literals, app => newest(app, kept), {
							concurrency: CommitApp.literals.length
						})
					)
					yield* SubscriptionRef.set(latest, read)
					return !Equal.equals(kept, read)
				})
			)
			return Commits.of({latest: Stream.filter(SubscriptionRef.changes(latest), Array.isReadonlyArrayNonEmpty)})
		})
	)
}
