import {Array, Number, Option, String, pipe} from 'effect'

import {AppId} from '#inventory/contract.ts'

// The service or container a process or cgroup belongs to: `service:<scope>:<unit>` or `container:<short id>`. Under a user manager, `app-<name>.slice` holds what `<name>.service` started outside its own cgroup, like T3 Code's agents.
export function processOwner(cgroup: string) {
	const container = pipe(
		cgroup,
		String.match(/\/(?:docker-|docker\/)(?<container>[a-f0-9]{12,64})(?:\.scope)?(?:\/|\n|$)/u),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['container']))
	)
	if (Option.isSome(container)) return Option.map(container, id => AppId.make(`container:${String.slice(id, 0, 12)}`))
	const segments = String.split(cgroup, /[/\n]/u)
	const service = Array.findLastIndex(segments, String.endsWith('.service'))
	const userService = Array.findFirstIndex(segments, segment =>
		Option.isSome(String.match(segment, /^user@[0-9]+\.service$/u))
	)
	return pipe(
		userService,
		Option.filter(index => !Option.exists(service, last => last > index)),
		Option.flatMap(index =>
			pipe(
				segments,
				Array.drop(Number.increment(index)),
				Array.findFirst(segment => String.match(segment, /^app-(?<app>.+)\.slice$/u))
			)
		),
		Option.map(match => AppId.make(`service:user:${match.groups?.['app']}.service`)),
		Option.orElse(() =>
			Option.map(service, index =>
				AppId.make(
					`service:${Option.exists(userService, first => index > first) ? 'user' : 'system'}:${segments[index]}`
				)
			)
		)
	)
}
