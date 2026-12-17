import {Option, pipe} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import type {AppsTableOptions} from '#home/view.ts'
import {resourceBands} from '#machine/web.ts'
import {appsPage} from '#workspace/web.ts'

export const RESOURCES: AppUri = 'ui://deploy/resources'

// The machine's CPU, RAM and disk over the last hour as its home draws them, only when the model read that hour, then the Apps page with each app's own.
export function resourcesView(h: WebHost, apps: AppsTableOptions, span: {readonly hour: boolean}) {
	return [
		...pipe(
			Option.all([apps.board, apps.machine]),
			Option.filter(() => span.hour),
			Option.match({onNone: () => [], onSome: read => resourceBands(h, read[0], read[1], Option.none())})
		),
		...appsPage(h, apps)
	]
}

export const resourcesResource = layerMcpView({name: 'Deploy resources', tool: 'read_resource_history', uri: RESOURCES})
