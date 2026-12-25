import type {FileSystem, PlatformError} from 'effect'
import {Array, Effect, Option, Predicate, Record, Result, String, pipe} from 'effect'

import {CgroupPath} from './contract.ts'
import {cgroupUsage} from './sampling.ts'

import {AppId} from '#inventory/contract.ts'
import {DeployError} from '#machine/contract.ts'

const CGROUP = '/sys/fs/cgroup'

// The app a cgroup's whole subtree is: a service other than a user manager, a Docker container's scope, or the slice a user manager names `app-<name>.slice` for what its sibling `<name>.service` starts, like T3 Code's agents; a template's instances share such a slice without that sibling, so it's walked into.
export function ownerOf(path: string, siblings: readonly string[]) {
	function part(pattern: RegExp) {
		return pipe(
			path,
			String.match(pattern),
			Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['part']))
		)
	}
	const scope = Option.isSome(part(/(?<part>user@[0-9]+\.service)\//u)) ? 'user' : 'system'
	return pipe(
		part(/\/docker-(?<part>[a-f0-9]{12})[a-f0-9]{0,52}\.scope$/u),
		Option.map(id => `container:${id}`),
		Option.orElse(() =>
			Option.map(part(/\/(?!user@[0-9]+\.service$)(?<part>[^/]+\.service)$/u), unit => `service:${scope}:${unit}`)
		),
		Option.orElse(() =>
			pipe(
				part(/\/user@[0-9]+\.service\/app\.slice\/app-(?<part>[^/]+)\.slice$/u),
				Option.filter(app => Array.contains(siblings, `${app}.service`)),
				Option.map(app => `service:user:${app}.service`)
			)
		),
		Option.map(id => AppId.make(id))
	)
}
// Each app cgroup's memory and CPU time, which count processes that came and went between samples.
export function readAppCgroups(fs: FileSystem.FileSystem) {
	// The cgroups that are each one app, opened level by level through slices and user managers without entering an app; a cgroup gone mid-walk has no children.
	function walk(
		pending: readonly string[],
		found: readonly {readonly app: AppId; readonly path: string}[]
	): Effect.Effect<typeof found, PlatformError.PlatformError> {
		if (Array.isReadonlyArrayEmpty(pending)) return Effect.succeed(found)
		return pipe(
			pending,
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- A missing directory is already empty. Any other read failure makes the whole cgroup tree incomplete.
			Effect.forEach(
				path =>
					fs.readDirectory(`${CGROUP}${path}`).pipe(
						Effect.catchTag('PlatformError', cause => {
							if (Predicate.isTagged(cause.reason, 'NotFound')) return Effect.succeed(Array.empty<string>())
							return Effect.fail(cause)
						}),
						Effect.map(names =>
							Array.partition(names, name => {
								const child = `${path}/${name}`
								return Option.match(ownerOf(child, names), {
									onNone: () => Result.fail(child),
									onSome: app => Result.succeed({app, path: child})
								})
							})
						)
					),
				{concurrency: 'unbounded'}
			),
			Effect.flatMap(levels =>
				walk(
					pipe(
						levels,
						Array.flatMap(level => level[1]),
						Array.filter(path => Option.isSome(String.match(path, /(?:\.slice|\/user@[0-9]+\.service)$/u)))
					),
					[...found, ...Array.flatMap(levels, level => level[0])]
				)
			)
		)
	}

	return walk([''], []).pipe(
		Effect.flatMap(
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- The machine sample must include every live cgroup or the totals would silently undercount.
			Effect.forEach(
				Effect.fnUntraced(function* (cgroup: {readonly app: AppId; readonly path: string}) {
					const stats = yield* Effect.catchTag(
						Effect.all(
							{
								cpu: fs.readFileString(`${CGROUP}${cgroup.path}/cpu.stat`),
								memory: fs.readFileString(`${CGROUP}${cgroup.path}/memory.stat`)
							},
							{concurrency: 'unbounded'}
						),
						'PlatformError',
						cause => {
							if (Predicate.isTagged(cause.reason, 'NotFound')) return Effect.undefined
							return Effect.fail(cause)
						}
					)
					if (Predicate.isUndefined(stats)) return Option.none()
					const usage = Option.getOrUndefined(cgroupUsage(stats.cpu, stats.memory))
					if (Predicate.isUndefined(usage)) {
						return yield* DeployError.make({message: `The cgroup counters for ${cgroup.path} are missing or invalid.`})
					}
					return Option.some([CgroupPath.make(cgroup.path), {id: cgroup.app, ...usage}] as const)
				}),
				{concurrency: 8}
			)
		),
		Effect.map(readings => Record.fromEntries(Array.getSomes(readings)))
	)
}
