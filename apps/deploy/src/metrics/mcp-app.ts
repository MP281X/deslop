import {Option, pipe} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {resourceBands, usageTable} from '#machine/web.ts'
import type {readScreen} from '#workspace/screen.ts'

export const RESOURCES: AppUri = 'ui://deploy/resources'

// The measure ranked, over the machine's last hour as its home draws it when the model read that hour, then the apps ranked by it with their figures, as the home lists them, read-only.
export function resourcesView(h: WebHost, home: ReturnType<typeof readScreen>, span: {readonly hour: boolean}) {
	return [
		...pipe(
			Option.all([home.board, home.machine]),
			Option.filter(() => span.hour),
			Option.match({
				onNone: () => [],
				onSome: read => resourceBands(h, read[0], read[1], Option.none(), {only: home.usageMetric})
			})
		),
		usageTable(h, home)
	]
}

export const resourcesResource = layerMcpView({name: 'Deploy resources', tool: 'read_resource_history', uri: RESOURCES})
