import {Array, DateTime, Deferred, Duration, Effect, HashSet, Option, Ref, Stream, String, pipe} from 'effect'

import {ChildProcess} from 'effect/process'
import type {ChildProcessSpawner} from 'effect/process'

import {APP_NAMES} from '@deslop/components/apps'

import {listenedTo} from './changes.ts'
import {APP_LIFECYCLE_MESSAGES} from './contract.ts'
import type {AppLifecycleEvent, AppStarts} from './contract.ts'
import {keepRecent, runsByApp, startsWithin} from './parse.ts'
import {lifecycleOf} from './runs.ts'
import {commandRunner} from './sources.ts'

import {DeployError} from '#machine/contract.ts'

const MAX_LINES = 6000

// What this account's systemd wrote down.
const MANAGER = ['--quiet', '--no-pager', '--user', '--output=json', '_SYSTEMD_USER_UNIT=init.scope']
const FIELDS = '--output-fields=MESSAGE_ID,USER_INVOCATION_ID,USER_UNIT,UNIT_RESULT,EXIT_STATUS,MEMORY_PEAK'

const UNITS = Array.map(APP_NAMES, app => `deslop-${app}.service`)
const OURS = HashSet.fromIterable(UNITS)
const APP_UNITS = Array.map(UNITS, unit => `USER_UNIT=${unit}`)

// A journal that says nothing for so long may have stopped telling, so it is read again.
const SILENCE = Duration.minutes(10)
const silent = DeployError.make({message: 'The journal has been silent'})

type Held = {
	readonly entries: readonly AppLifecycleEvent[]
	// What the entries say, worked out once for as long as none is added.
	readonly runs: Option.Option<AppStarts>
}

function lastWeek(now: DateTime.Utc) {
	return DateTime.subtract(now, {weeks: 1})
}

// The runs of every app over the last week, read once and then followed as systemd writes them down, so nobody asks twice. A journal that ends or cannot be read is opened again from the start.
export const followJournal = Effect.fnUntraced(function* (
	spawner: ChildProcessSpawner.ChildProcessSpawner['Service'],
	uid: number
) {
	const command = commandRunner(spawner)
	const held = yield* Ref.make<Held>({entries: [], runs: Option.none()})
	const opened = yield* Deferred.make<void>()

	const readWeek = Effect.withSpan(
		Effect.gen(function* () {
			const after = lastWeek(yield* DateTime.now)
			function read(...matches: readonly string[]) {
				const kinds = Array.map(APP_LIFECYCLE_MESSAGES, id => `MESSAGE_ID=${id}`)
				return Effect.map(command('journalctl', [...MANAGER, FIELDS, `_UID=${uid}`, ...kinds, ...matches]), lifecycleOf)
			}
			const since = `@${Math.floor(DateTime.toEpochMillis(after) / 1000)}`
			// The place to follow from is taken before the week is read: an entry read twice counts once.
			const end = yield* command('journalctl', ['--quiet', '--no-pager', '--user', '--lines=0', '--show-cursor'])
			const whole = yield* read(`--since=${since}`, `--lines=${MAX_LINES}`, ...APP_UNITS)
			// When one crashing app fills the cap, read each app alone so it leaves room for the others.
			const week =
				whole.length < MAX_LINES
					? whole
					: Array.flatten(
							yield* Effect.all(
								Array.map(APP_UNITS, unit => read(`--since=${since}`, `--lines=${MAX_LINES}`, unit)),
								{concurrency: 4}
							)
						)
			// Every app needs the few entries before the week that tell a restart from a first start and when a run that stops later began.
			const before = yield* Effect.all(
				Array.map(APP_UNITS, unit => read(`--until=${since}`, '--lines=12', unit)),
				{concurrency: 4}
			)
			const entries = keepRecent([...Array.flatten(before), ...week], after)
			yield* Effect.annotateCurrentSpan('entries', entries.length)
			yield* Ref.set(held, {entries, runs: Option.none()})
			// Without a place to go on from nothing was ever written.
			return pipe(
				end,
				String.match(/^-- cursor: (?<cursor>.+)$/mu),
				Option.match({
					onNone: () => ['--lines=0'],
					onSome: found => ['--no-tail', `--after-cursor=${found.groups?.['cursor']}`]
				})
			)
		}),
		'Inventory.readJournal'
	)

	// Adds what these lines say, and answers how many are about a service: agents run in scopes, which come and go all day.
	const add = Effect.fnUntraced(function* (lines: readonly string[]) {
		const added = Array.filter(lifecycleOf(Array.join(lines, '\n')), entry => HashSet.has(OURS, entry.USER_UNIT))
		if (Array.isReadonlyArrayNonEmpty(added)) {
			yield* Ref.update(held, before => ({entries: [...before.entries, ...added], runs: Option.none()}))
		}
		return Array.countBy(lines, line => Option.isNone(String.match(line, /"USER_UNIT":"[^"]+\.scope"/u)))
	})

	const written = yield* listenedTo(
		'The journal',
		Effect.fnUntraced(
			function* (tell) {
				const place = yield* readWeek.pipe(Effect.tap(tell(1)), Effect.ensuring(Deferred.succeed(opened, undefined)))
				yield* spawner
					.streamLines(
						ChildProcess.make('journalctl', [...MANAGER, FIELDS, `_UID=${uid}`, '--follow', ...place], {
							forceKillAfter: '5 seconds'
						})
					)
					.pipe(
						Stream.timeoutOrElse({duration: SILENCE, orElse: () => Stream.fail(silent)}),
						Stream.runForEachArray(lines => Effect.flatMap(add(lines), tell))
					)
			},
			// oxlint-disable-next-line @deslop/lint/retry-policy -- Silence is no failure, and each time it lasts ten minutes.
			Effect.retry({while: cause => cause === silent})
		)
	)

	return {
		heard: written.heard,
		// The starts and ends of the last hour, and the crashes of the last week.
		starts: Effect.fn('Inventory.starts')(function* (now: DateTime.Utc) {
			yield* Deferred.await(opened)
			const read = yield* Ref.updateAndGet(held, before => {
				if (Option.isSome(before.runs)) return before
				const entries = keepRecent(before.entries, lastWeek(now))
				return {...before, entries, runs: Option.some(runsByApp(entries))}
			})
			if (Option.isNone(yield* written.heard)) {
				return yield* DeployError.make({message: 'The journal could not be read'})
			}
			return startsWithin(Option.getOrElse(read.runs, Array.empty), {after: DateTime.subtract(now, {hours: 1}), now})
		})
	}
})
