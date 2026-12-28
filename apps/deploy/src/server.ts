import {Effect, Function, Layer, Struct} from 'effect'

import {Toolkit} from 'effect/ai'

import {FigureScene} from '@deslop/components/widget'
import {runApp} from '@deslop/runtime/server/cli'
import {layerOpened} from '@deslop/runtime/server/http'
import {layerMcp} from '@deslop/runtime/server/mcp'
import {ToolPath} from '@deslop/runtime/server/process'
import {layerRpc} from '@deslop/runtime/server/rpc'
import {Installed} from '@deslop/runtime/server/scratch'
import {dataDirectory} from '@deslop/runtime/server/store'
import {layerWidget, widgetOf} from '@deslop/runtime/server/widget'
import {WallRpcs} from '@deslop/runtime/shared/wall'

import icon from './icon.svg'

import {exposuresToolHandlers, exposuresTools} from '#exposures/mcp.ts'
import {Exposures} from '#exposures/server.ts'
import {MachineHealth} from '#health/server.ts'
import {deployWidget} from '#health/widget.ts'
import {inventoryToolHandlers, inventoryTools} from '#inventory/mcp.ts'
import {Inventory} from '#inventory/server.ts'
import {metricsToolHandlers, metricsTools} from '#metrics/mcp.ts'
import {Metrics} from '#metrics/server.ts'
import {deployNotifications} from '#push/notifications.ts'

const toolkit = Toolkit.merge(inventoryTools, metricsTools, exposuresTools)

const layerServices = Layer.unwrap(
	Effect.gen(function* () {
		const directory = yield* dataDirectory
		return MachineHealth.layer.pipe(
			Layer.provideMerge(Layer.mergeAll(Metrics.layer, Inventory.layer)),
			Layer.provideMerge((yield* Installed) ? Exposures.layer(directory) : Exposures.scratch),
			Layer.provide(ToolPath.layer)
		)
	})
)

const handlers = WallRpcs.admin.toLayer(
	Effect.map(MachineHealth, health =>
		WallRpcs.admin.of({
			// Its tiles only show how things stand.
			'wall.act': Function.constant(Effect.void),
			'wall.watch': input => health.watch(input.range)
		})
	)
)

runApp({
	access: 'admin',
	icon,
	routes: Layer.provide(
		Layer.mergeAll(
			deployNotifications,
			layerOpened(Effect.map(MachineHealth, Struct.get('opened'))),
			layerWidget(
				widgetOf(FigureScene),
				Effect.map(MachineHealth, health => Effect.map(health.newest, deployWidget)),
				'admin'
			),
			layerRpc({group: WallRpcs.admin, handlers}),
			layerMcp({
				access: {
					create_exposure: 'admin',
					list_apps: 'admin',
					read_resource_history: 'admin',
					remove_exposure: 'admin'
				},
				handlers: Layer.mergeAll(inventoryToolHandlers, metricsToolHandlers, exposuresToolHandlers),
				instructions:
					'list_apps says what runs on the machine, what is down and why; read_resource_history says what used its CPU and RAM over a window and how full its disk was. create_exposure opens an app to the internet and remove_exposure closes it again.',
				toolkit
			})
		),
		layerServices
	)
})
