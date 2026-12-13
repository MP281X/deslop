import type {FileSystem, PlatformError} from 'effect'
import {Array, Effect, Option, Predicate, Record, String, pipe} from 'effect'

import {CgroupPath} from './contract.ts'
import {appCgroup, cgroupUsage} from './sampling.ts'

import {DeployError} from '#machine/contract.ts'
import {processOwner} from '#processes/shared.ts'

const CGROUP = '/sys/fs/cgroup'

// An unreadable machine should report a monitoring error rather than crash the sampler.

// Each app cgroup's memory and CPU time, which count processes that came and went between samples.
export function readAppCgroups(fs: FileSystem.FileSystem) {
	// The cgroups that are each one app, opened level by level through slices and user managers without entering an app; a cgroup gone mid-walk has no children.
	function walk(
		pending: readonly CgroupPath[],
		found: readonly CgroupPath[]
	): Effect.Effect<readonly CgroupPath[], PlatformError.PlatformError> {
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
							pipe(
								names,
								Array.filter(name => Option.isSome(String.match(name, /\.(?:slice|scope|service)$/u))),
								Array.map(name => ({
									app: appCgroup(`${path}/${name}`, names),
									path: CgroupPath.make(`${path}/${name}`)
								}))
							)
						)
					),
				{concurrency: 'unbounded'}
			),
			Effect.flatMap(levels => {
				const children = Array.flatten(levels)
				return walk(
					pipe(
						children,
						Array.filter(
							child => !child.app && Option.isSome(String.match(child.path, /(?:\.slice|\/user@[0-9]+\.service)$/u))
						),
						Array.map(child => child.path)
					),
					[
						...found,
						...pipe(
							children,
							Array.filter(child => child.app),
							Array.map(child => child.path)
						)
					]
				)
			})
		)
	}

	// Each app cgroup's memory and CPU time, which count processes that came and went between samples.

	return walk([CgroupPath.make('')], []).pipe(
		Effect.flatMap(
			// oxlint-disable-next-line @deslop/lint/isolate-item-failure -- The machine sample must include every live cgroup or the totals would silently undercount.
			Effect.forEach(
				Effect.fnUntraced(function* (path: CgroupPath) {
					const owner = Option.getOrUndefined(processOwner(path))
					if (owner === undefined) {
						return yield* DeployError.make({cause: Option.none(), message: `The cgroup ${path} has no app owner.`})
					}
					const stats = yield* Effect.catchTag(
						Effect.all(
							{
								cpu: fs.readFileString(`${CGROUP}${path}/cpu.stat`),
								memory: fs.readFileString(`${CGROUP}${path}/memory.stat`)
							},
							{concurrency: 'unbounded'}
						),
						'PlatformError',
						cause => {
							if (Predicate.isTagged(cause.reason, 'NotFound')) return Effect.undefined
							return Effect.fail(cause)
						}
					)
					if (stats === undefined) return Option.none()
					const usage = Option.getOrUndefined(cgroupUsage(stats.cpu, stats.memory))
					if (usage === undefined) {
						return yield* DeployError.make({
							cause: Option.none(),
							message: `The cgroup counters for ${path} are missing or invalid.`
						})
					}
					return Option.some([path, {id: owner, ...usage}] as const)
				}),
				{concurrency: 8}
			)
		),
		Effect.map(readings => Record.fromEntries(Array.getSomes(readings)))
	)
}
