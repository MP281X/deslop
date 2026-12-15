import {Array, Option, String, pipe} from 'effect'

import {accessLabel, host, markOf, reasonOf, shown} from '#inventory/screen.ts'
import {workloadName} from '#inventory/shared.ts'
import type {Row} from '#inventory/shared.ts'

// Every HTTPS address Deploy owns: its host, then the service it reaches and why the machine does not serve it as saved, and who reaches it in its state's colour. A row opens the service.
export function exposureRows(rows: readonly Row[]) {
	return Array.flatMap(rows, row =>
		Array.map(row.exposures, site => {
			const service = Option.liftPredicate(workloadName(row.item), () => row.item.kind !== 'exposure')
			return {
				host: Option.match(site.url, {onNone: () => shown(site.port, port => `Port ${port}`), onSome: host}),
				id: site.id,
				line: pipe(
					[service, Option.liftPredicate(reasonOf(site), () => site.health !== 'quiet')],
					Array.getSomes,
					Array.join(' · '),
					Option.liftPredicate(String.isNonEmpty)
				),
				mark: markOf(
					Option.getOrElse(service, () =>
						Option.match(site.url, {
							onNone: () => site.name,
							onSome: url => Array.headNonEmpty(String.split(host(url), '.'))
						})
					),
					Option.some(row.item)
				),
				opens: row.item.id,
				state: {state: site.health === 'quiet' ? ('healthy' as const) : site.health, text: accessLabel(site)}
			}
		})
	)
}
