import {DateTime, Effect, Option, Stream} from 'effect'
import type {Record} from 'effect'

import {AsyncResult, Atom, AtomRegistry} from 'effect/reactivity'

import type {CommitPlace} from '@deslop/components/web/portfolio'
import {keepValueThroughOutages, reconnectOnDrop} from '@deslop/runtime/client/live-stream'

import type {CommitApp} from './contract.ts'
import {commitTrails} from './shared.ts'

import {RpcClient} from '#presence/screen.ts'

export const COMMITS_TITLE = 'Recent commits'

// Where each app's trail stands beside the reading column.
export const COMMIT_PLACES = {
	Deploy: {cells: 5, from: 0, side: 'start', top: 0.61},
	OPM: {cells: 3, from: 1, side: 'end', top: 0.665},
	Scope: {cells: 4, from: 0, side: 'end', top: 0.11},
	Stash: {cells: 6, from: 0, side: 'end', top: 0.375},
	Trips: {cells: 3, from: 0, side: 'start', top: 0.16}
} as const satisfies Record.ReadonlyRecord<CommitApp, CommitPlace>

const commitsAtom = Atom.keepAlive(
	RpcClient.runtime.atom(get =>
		Stream.unwrap(
			Effect.map(RpcClient, call =>
				keepValueThroughOutages(
					get,
					Stream.suspend(() => call('commits.watch', undefined)),
					reconnectOnDrop
				)
			)
		)
	)
)

// The trails to draw, none until the server has read GitHub; their ages stay true while the page stays open.
export const commitTrailChanges = Stream.unwrap(
	Effect.map(AtomRegistry.AtomRegistry, registry =>
		AtomRegistry.toStream(registry, commitsAtom).pipe(
			// A dropped connection keeps the commits it last read.
			Stream.map(read => Option.getOrElse(AsyncResult.value(read), () => [])),
			Stream.zipLatestWith(
				Stream.mapEffect(Stream.tick('1 minute'), () => DateTime.now),
				commitTrails
			),
			Stream.changes
		)
	)
)
