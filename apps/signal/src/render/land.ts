// The generated land: tiles, water, grass, trees and everything that stands on them.
import {Array, Number, Option, Record, pipe} from 'effect'

import {STAMP, boundStamps, extent} from './bounds.ts'
import {bufferOf} from './buffers.ts'
import type {Engine, Journey} from './engine.ts'
import {LAMPS} from './frame.ts'
import type {GroveKit} from './grove.ts'
import {Guide} from './guide.ts'
import {Haze} from './haze.ts'
import {lookOf} from './materials.ts'
import {Count, Held} from './meter.ts'
import type {Meter} from './meter.ts'
import {Pieces} from './pieces.ts'
import type {Tile} from './pieces.ts'
import type {Programs} from './programs.ts'
import {PARTS} from './props.ts'
import {Survey, seesFrom} from './survey.ts'
import {CELLS, CROWNS, ROOTS, TERRAIN_COUNT, VERTICES, triangleOrder} from './terrain.ts'
import {Props} from './visibility.ts'

import {climateAt} from '#rules/climate.ts'
import type {Country} from '#rules/country.ts'
import {PAINT} from '#rules/highlands.ts'
import {clamp, f32, forRange, smaller} from '#rules/math.ts'
import {KIND} from '#rules/structures.ts'
import {FIELD, scatter} from '#rules/survey.ts'
import {Step} from '#stage/steps.ts'

// Who gives light: how high over its foot it burns, how far before its wall, how strong, and whether only where a shrine
// is awake.
const BURNS: Readonly<Record<string, Burning>> = {
	lantern: {out: 0, sacred: true, strong: 1, up: 1.72},
	ward_camp: {out: 0, sacred: false, strong: 1.25, up: 0.55},
	ward_comb_window: {out: 0.75, sacred: false, strong: 0.5, up: 1.5},
	ward_hearth: {out: 0.6, sacred: false, strong: 0.9, up: 0.6},
	ward_lamp: {out: 0, sacred: false, strong: 0.8, up: 0.2},
	ward_window_a: {out: 0.75, sacred: false, strong: 0.5, up: 1.5},
	ward_window_b: {out: 0.75, sacred: false, strong: 0.5, up: 1.5}
}
const UNLIT: Lamp = [0, 0, 0, 0]
// How far from him a lamp still lights anything, in metres.
const LIT = 68
type Burning = {readonly out: number; readonly sacred: boolean; readonly strong: number; readonly up: number}
type Lamp = readonly [x: number, y: number, z: number, strong: number]

// The recessed limestone buttresses flanking the Lagoon curtain.
const LIMESTONE = Float32Array.from(
	Array.flatMap(
		[
			[-11.33, -7.72, 8.5, 1.53],
			[-4.83, -8.86, 7.2, 1.36],
			[-11.87, -3.11, 9.7, 1.8],
			[-11.04, 2.52, 8.3, 1.57]
		] as const,
		shelf =>
			Array.flatten(
				Array.makeBy(10, i => {
					const [x, z, height, radius] = shelf
					const v = scatter(i, Math.floor(z), 17)
					return [
						x + 0.41 * v,
						i * height * 0.1 - 0.22,
						z + 0.53 * v,
						KIND.block,
						radius * (1.19 - 0.24 * v),
						height * 0.118,
						radius * (0.83 + 0.41 * v),
						v,
						Math.cos(v),
						Math.sin(v),
						0,
						0
					]
				})
			)
	)
)

export class Land {
	readonly props: Props
	private readonly haze: Haze
	private readonly engine: Engine
	private readonly pieces: Pieces
	private readonly survey: Survey
	private readonly guide: Guide
	// One index buffer for both meshes. Six unique corners per bent
	// stamp; the first stamp can instead be three independent petals.
	private readonly order: GPUBuffer
	private readonly shelves: Float32Array
	private readonly look: Float32Array
	// Whether the pool in the middle of the authored shore may be in the picture.
	pool = false
	private readonly eye = {x: 0, z: 0}
	private readonly seed: number
	// What burns in the fields drawn now.
	private burning: readonly Lamp[] = []
	private readonly warmed = {x: Infinity, z: Infinity}

	constructor(
		engine: Engine,
		programs: Programs,
		options: {
			readonly country: Country
			readonly failed: () => void
			readonly grid: Int16Array
			readonly grove: GroveKit
			// Of whom drops are kept in the air.
			readonly steps: number
		}
	) {
		const device: GPUDevice = engine.device
		this.engine = engine
		this.pieces = new Pieces({
			device,
			failed: options.failed,
			layout: programs.plots,
			meter: engine.meter,
			seed: {bounds: options.grove.bounds, grid: options.grid, seed: options.country.map.seed}
		})
		this.survey = new Survey(this.pieces)
		this.guide = new Guide(options.country)
		this.seed = options.country.map.seed
		this.look = lookOf(PAINT)
		this.props = new Props(engine, options.grove, programs.culling)
		this.shelves = boundStamps(LIMESTONE, options.grove.bounds[this.props.bed] ?? extent())
		this.haze = new Haze(device, options.steps)
		this.order = bufferOf(device, Held.Terrain, GPUBufferUsage.INDEX, triangleOrder())
	}

	// Whether the authored shore is near enough to be drawn.
	get cove() {
		return this.survey.cove
	}

	// Asks for what this picture needs. The last whole picture stays until all of it is here; the game never waits.
	step(x: number, z: number, journey: Journey) {
		this.eye.x = x
		this.eye.z = z
		journey.frame.look.set(this.look)
		const sees = seesFrom(x, z, journey.frame.viewProj)
		const travels = this.travels(x, z)
		this.pieces.begin()
		if (travels) this.pieces.turnsAround()
		this.survey.begin(x, z)
		this.pool = this.cove && sees(0, 0, 29)
		this.guide.step(journey, (site, d, options) => {
			const a = Math.floor(site.x / FIELD)
			const b = Math.floor(site.z / FIELD)
			if (travels) this.pieces.hold(a, b, 0)
			const near = d < 77
			if (near || (d < 470 && sees(site.x, site.z, 34))) {
				this.survey.show(a, b, {band: -1, lit: options.lit ? 1 : 0, near: near ? 1 : 0})
			}
		})
		this.engine.meter.watch.mark(Step.Props)
		this.survey.tiles(sees)
		if (travels) this.survey.reserve()
		this.engine.meter.watch.mark(Step.Terrain)
		this.survey.props(sees)
		this.survey.end()
		this.pieces.settle()
		// The workers go on baking what lies ahead and behind; only what this picture draws holds it back.
		if (this.pieces.waits) return false
		this.place()
		this.light(journey)
		this.haze.gather(this.survey.rivers)
		this.engine.meter.watch.mark(Step.Props)
		return true
	}

	// The reserve around him follows his walk, not the turns of the camera.
	private travels(x: number, z: number) {
		if (Math.abs(x - this.warmed.x) + Math.abs(z - this.warmed.z) <= 4) return false
		this.warmed.x = x
		this.warmed.z = z
		return true
	}

	// How much of this place lies under snow and wind.
	cold(x: number, z: number) {
		return climateAt(x, z, this.seed).comb
	}

	// The nearest to him that his surroundings can still show. Each fades out before another takes its place.
	private light(journey: Journey) {
		const [x, y, z] = journey.state.hero
		function far(lamp: Lamp) {
			return Math.hypot(lamp[0] - x, lamp[1] - y, lamp[2] - z)
		}
		const near = Array.sortWith(this.burning, far, Number.Order)
		const edge = pipe(
			near,
			Array.get(LAMPS),
			Option.match({onNone: () => LIT, onSome: lamp => smaller(LIT, far(lamp))})
		)
		forRange(0, LAMPS, i => {
			const lamp = near[i] ?? UNLIT
			journey.frame.lamps.set([lamp[0], lamp[1], lamp[2], lamp[3] * clamp(4 * (1 - far(lamp) / edge))], 4 * i)
		})
	}

	private place() {
		if (!this.survey.changed) return
		this.survey.changed = false
		const seen = Array.flatMap(this.survey.fields, field =>
			pipe(
				field.props.packets,
				Array.filter(one => one.site === field.band < 0 && field.band < one.limit),
				Array.map(packet => ({lit: field.lit, near: field.near, packet}))
			)
		)
		this.burning = Array.flatMap(seen, one =>
			pipe(
				Record.get(BURNS, PARTS[one.packet.index]?.name ?? ''),
				Option.filter(burning => !burning.sacred || one.lit > 0),
				Option.match({
					onNone: () => [],
					onSome: burning =>
						// Out of the wall, the way it faces.
						Array.makeBy(one.packet.words.length / STAMP, i => {
							const at = STAMP * i
							return [
								f32(one.packet.words, at) - f32(one.packet.words, at + 9) * burning.out,
								f32(one.packet.words, Number.increment(at)) + burning.up,
								f32(one.packet.words, at + 2) + f32(one.packet.words, at + 8) * burning.out,
								burning.strong
							] satisfies Lamp
						})
				})
			)
		)
		if (this.cove) this.props.add(this.props.bed, {lit: 1, near: 1, words: this.shelves})
		for (const one of seen) this.props.add(one.packet.index, {lit: one.lit, near: one.near, words: one.packet.words})
		this.props.update()
	}

	private tiles(pass: GPURenderPassEncoder, tiles: readonly Tile[]) {
		pass.setIndexBuffer(this.order, 'uint16')
		for (const tile of tiles) {
			pass.setVertexBuffer(0, tile.buffer, 0, VERTICES)
			pass.drawIndexed(TERRAIN_COUNT)
		}
	}

	solids(pass: GPURenderPassEncoder, programs: Programs) {
		this.count()
		pass.setPipeline(programs.wood)
		this.props.trees(pass, {isLate: false})
		pass.setPipeline(programs.seed)
		this.props.seed(pass)
		// What stands on the ground hides much of it.
		pass.setPipeline(programs.solid)
		this.props.draw(pass, 'solid')
		pass.setPipeline(programs.earth)
		this.tiles(pass, this.survey.terrain)
		pass.setPipeline(programs.river)
		for (const tile of this.survey.rivers) {
			pass.setVertexBuffer(0, tile.buffer, 0, VERTICES)
			pass.setIndexBuffer(tile.buffer, 'uint16', VERTICES)
			pass.drawIndexed(tile.mesh.waterCount)
		}
	}

	private count() {
		const meter: Meter = this.engine.meter
		meter.add(Count.TilesCulled, this.survey.culled)
		meter.add(Count.TilesDrawn, this.survey.terrain.length)
		for (const tile of this.survey.meadow) {
			meter.add(Count.GrassDrawn, tile.count)
			meter.add(Count.GrassCulled, CELLS * CELLS - tile.count)
			meter.add(Count.CrownsDrawn, tile.mesh.crowns)
		}
	}

	soil(pass: GPURenderPassEncoder, programs: Programs) {
		pass.setPipeline(programs.soil)
		this.tiles(
			pass,
			Array.filter(this.survey.terrain, tile => tile.distance < 110)
		)
	}

	growth(pass: GPURenderPassEncoder, programs: Programs) {
		if (this.guide.visible) {
			pass.setPipeline(programs.guide)
			pass.draw(6 * 36, 9)
		}
		pass.setPipeline(programs.streamer)
		this.props.ribbons(pass)
		pass.setPipeline(programs.leaf)
		this.props.draw(pass, 'leaf')
		this.props.recalled(pass, 'leaf')
		pass.setIndexBuffer(this.order, 'uint16')
		pass.setPipeline(programs.crown)
		for (const tile of this.survey.meadow) {
			if (tile.mesh.crowns > 0) {
				pass.setVertexBuffer(0, tile.buffer, CROWNS)
				pass.drawIndexed(12 * 12 * 6, tile.mesh.crowns, TERRAIN_COUNT + 72)
			}
		}
		pass.setPipeline(programs.blade)
		for (const tile of this.survey.terrain) {
			if (tile.count > 0) {
				pass.setBindGroup(2, tile.plots)
				pass.setVertexBuffer(0, tile.buffer, ROOTS)
				pass.drawIndexed(tile.corners, tile.count, TERRAIN_COUNT)
			}
		}
	}

	air(pass: GPURenderPassEncoder, programs: Programs) {
		this.haze.draw(pass, programs, {cove: this.cove})
	}

	shade(pass: GPURenderPassEncoder, programs: Programs) {
		pass.setPipeline(programs.hillShade)
		this.tiles(pass, this.survey.shade)
		pass.setPipeline(programs.solidShade)
		this.props.draw(pass, 'shadow')
		pass.setPipeline(programs.leafShade)
		this.props.draw(pass, 'shadeLeaf')
	}

	stop() {
		this.pieces.stop()
	}
}
