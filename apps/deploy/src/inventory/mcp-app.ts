import {Array, Option} from 'effect'

import type {WebHost} from '@deslop/components/web/page'
import {layerMcpView} from '@deslop/runtime/server/mcp-app'
import type {AppUri} from '@deslop/runtime/server/mcp-app'

import {exposuresList} from '#exposures/web.ts'
import type {AppsTableOptions} from '#home/view.ts'
import {appsPage} from '#workspace/web.ts'

export const APPS: AppUri = 'ui://deploy/apps'

// The pages list_apps answered for, as Deploy draws them: the Apps page with its previews among the apps, then the Jobs page and the Exposures page where the answer holds any.
export function appsView(
	h: WebHost,
	pages: {
		readonly apps: AppsTableOptions
		readonly exposures: Option.Option<AppsTableOptions>
		readonly jobs: Option.Option<AppsTableOptions>
	}
) {
	return [
		...appsPage(h, pages.apps),
		...Option.match(pages.jobs, {onNone: Array.empty, onSome: jobs => appsPage(h, jobs)}),
		...Option.toArray(Option.map(pages.exposures, sites => exposuresList(h, sites)))
	]
}

export const appsResource = layerMcpView({name: 'Deploy apps', tool: 'list_apps', uri: APPS})
