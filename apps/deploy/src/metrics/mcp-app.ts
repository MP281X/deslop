import type {WebHost} from '@deslop/components/web/page'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {heatTable, hostStrip} from '#home/view.ts'
import type {readMachine} from '#workspace/screen.ts'

export const RESOURCES: AppUri = 'ui://deploy/resources'

// The machine's live CPU · RAM · Disk strip when the model read its last hour, then its services ranked by heat, trouble first and the rest by the measure the model ranked, as the home lists them, read-only.
export function resourcesView(h: WebHost, home: ReturnType<typeof readMachine>, span: {readonly hour: boolean}) {
	return [span.hour && hostStrip(h, home), heatTable(h, home)]
}

export const resourcesResource = layerMcpView({name: 'Deploy resources', tool: 'read_resource_history', uri: RESOURCES})
