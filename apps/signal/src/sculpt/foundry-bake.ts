// From what stands in the foundry to both of its files: which faces are ever seen, what they wear, and the light on them.
import {Array, Number, Order, pipe} from 'effect'

import {airOf} from './foundry-air.ts'
import {Bricks} from './foundry-bricks.ts'
import {WEAR} from './foundry-clay.ts'
import type {askAll} from './foundry-crew.ts'
import {Edges, facesOf} from './foundry-faces.ts'
import {fluesOf} from './foundry-flues.ts'
import {mapOf, sheetOf} from './foundry-glow.ts'
import {LightNet, NET_WIDTH} from './foundry-net.ts'
import {packed} from './foundry-pack.ts'
import {lightPanes} from './foundry-panes.ts'
import {surfacesOf} from './foundry-planes.ts'
import {sceneOf} from './foundry-scene.ts'
import {Cutter} from './foundry-skin.ts'
import type {raiseFoundry} from './foundry-solid.ts'
import {dress} from './foundry-wear.ts'
import {placeText} from './numbers.ts'

export function bakeFoundry(foundry: ReturnType<typeof raiseFoundry>, crew: typeof askAll) {
	const ask = crew(sceneOf(foundry.solid, foundry.line, foundry.lamps))
	const corners = Array.flatMap(Array.range(0, Number.decrement(foundry.solid.count)), triangle =>
		Array.flatten(foundry.solid.places(triangle))
	)
	const seen = ask('seen', Float32Array.from(corners))
	const faces = facesOf(foundry.solid)
	// Whole faces a player could see any part of.
	const open = Array.filter(
		faces,
		one => seen[one.triangle] === 1 || (one.places.length === 4 && seen[Number.increment(one.triangle)] === 1)
	)
	const worn = dress(open, foundry.line, ask)
	const surfaces = surfacesOf(
		Array.filter(worn, face => face.wear !== WEAR.cinder),
		foundry.line
	)
	const bricks = new Bricks(surfaces)
	const net = new LightNet(surfaces)
	const lit = ask('net', net.questions())
	const cutter = new Cutter({
		edges: new Edges(faces),
		fires: foundry.yard.fires,
		line: foundry.line,
		net,
		solid: foundry.solid
	})
	const cuts = Array.flatMap(surfaces, surface => {
		const layer = bricks.layerOf(surface)
		return Array.map(surface.lying, lying => ({layer, lying, surface}))
	})
	for (const one of Array.sortWith(cuts, cut => cut.lying.face.triangle, Order.Number)) {
		cutter.cut(one.surface, one.lying, one.layer)
	}
	lightPanes(cutter.skin, worn, foundry.line, ask)
	const air = airOf(foundry.lamps)
	const map = mapOf(foundry.line, ask)
	return {
		city: packed({
			air,
			airLight: air.light(ask),
			faces: worn,
			header: {
				glow: [NET_WIDTH, net.high],
				hoist: foundry.hoist,
				lamps: pipe(
					foundry.lamps,
					Array.filter(lamp => lamp[1] > -1.5 && lamp[1] < 14 && lamp[3] > 0.1),
					Array.map(Array.map(value => Number.round(value, 2)))
				),
				probe: map.size,
				wheel: foundry.wheel
			},
			line: foundry.line,
			map: map.bytes,
			sheet: sheetOf(net, lit),
			skin: cutter.skin
		}),
		place: placeText({
			angle: foundry.yard.angle,
			contour: foundry.outline,
			flues: Array.map(
				fluesOf(foundry.houses, cutter.skin, foundry.line),
				Array.map(value => Number.round(value, 3))
			),
			lane: Array.map(foundry.yard.lane, one => ({angle: one.angle, at: one.at, width: one.width})),
			mouth: foundry.yard.mouth,
			points: foundry.line.points,
			slabs: foundry.slabs,
			start: foundry.yard.start
		})
	}
}
