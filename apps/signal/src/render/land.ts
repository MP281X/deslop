// The generated land: tiles, water, grass, trees and everything that stands on them.
import {Array, Option} from 'effect'

import {boundStamps, extent} from './bounds.ts'
import {bufferOf} from './buffers.ts'
import type {Engine, Journey} from './engine.ts'
import type {GroveKit} from './grove.ts'
import {Guide} from './guide.ts'
import {Haze} from './haze.ts'
import {lookOf} from './materials.ts'
import {Count, Held} from './meter.ts'
import type {Meter} from './meter.ts'
import {Pieces} from './pieces.ts'
import type {Tile} from './pieces.ts'
import type {Programs} from './programs.ts'
import {Survey, seesFrom} from './survey.ts'
import {BLADES, CELLS, CROWNS, ROOTS, STEMS, TERRAIN_COUNT, VERTICES, triangleOrder} from './terrain.ts'
import {Props} from './visibility.ts'

import type {Country} from '#rules/country.ts'
import {PAINT} from '#rules/highlands.ts'
import {larger} from '#rules/math.ts'
import {KIND} from '#rules/structures.ts'
import {FIELD, scatter} from '#rules/survey.ts'
import {Step} from '#stage/steps.ts'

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
	private destination = Option.none<{readonly book: () => void; readonly until: number}>()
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
			seed: {
				bounds: options.grove.bounds,
				grid: options.grid,
				plans: options.country.map.plans,
				seed: options.country.map.seed,
				version: import.meta.url
			}
		})
		this.survey = new Survey(this.pieces)
		this.guide = new Guide(options.country)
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

	// Bake in parallel with the crossing, without replacing the survey being drawn.
	approach(at: {readonly x: number; readonly yaw?: number; readonly z: number}) {
		const survey = new Survey(this.pieces)
		const book = () => {
			this.pieces.cross(() => {
				survey.approach(at)
			})
		}
		this.destination = Option.some({book, until: performance.now() + 10_000})
		book()
	}

	// Asks for what this picture needs. The last whole picture stays until all of it is here; the game never waits.
	step(x: number, z: number, journey: Journey) {
		const landing = larger(Math.abs(x - this.warmed.x), Math.abs(z - this.warmed.z)) > 32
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
			if (travels) this.pieces.hold(a, b, 0, {landing: landing && (d < 87 || sees(site.x, site.z, 44))})
			const near = d < 77
			if (near || (d < 470 && sees(site.x, site.z, 34))) {
				this.survey.show(a, b, {band: -1, lit: options.lit ? 1 : 0, near: near ? 1 : 0})
			}
		})
		this.engine.meter.watch.mark(Step.Props)
		this.survey.tiles(sees)
		if (travels) {
			this.survey.reserve(sees, {landing})
			// Walking while the server answers renews the departure reserve.
			// Keep the destination in it until the jump or a failed crossing.
			Option.map(this.destination, trip => {
				if (landing || performance.now() > trip.until) this.destination = Option.none()
				else trip.book()
			})
		}
		this.engine.meter.watch.mark(Step.Terrain)
		this.survey.props(sees)
		this.survey.end()
		this.pieces.settle()
		// The workers go on baking what lies ahead and behind; on arrival we also wait for one stride.
		if (this.pieces.waits) return false
		this.place()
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

	private place() {
		if (!this.survey.changed) return
		this.survey.changed = false
		if (this.cove) this.props.add(this.props.bed, {lit: 1, near: 1, words: this.shelves})
		for (const field of this.survey.fields) {
			const seen = Array.filter(field.props.packets, one => one.site === field.band < 0 && field.band < one.limit)
			for (const packet of seen) {
				this.props.add(packet.index, {lit: field.lit, near: field.near, words: packet.words})
			}
		}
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
		// Use exactly the opaque vertices that paint will use. A tree which tears
		// open in front of the camera is absent from both runs.
		pass.setPipeline(programs.seed)
		this.props.draw(pass, 'solid')
		pass.setPipeline(programs.earthSeed)
		this.tiles(pass, this.survey.terrain)
		pass.setPipeline(programs.wood)
		this.props.trees(pass, {isLate: false})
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
				pass.drawIndexed(12 * 12 * 6, tile.mesh.crowns, TERRAIN_COUNT + BLADES)
			}
		}
		pass.setPipeline(programs.blade)
		for (const tile of this.survey.terrain) {
			if (tile.count > 0) {
				pass.setBindGroup(2, tile.plots)
				pass.setVertexBuffer(0, tile.buffer, ROOTS)
				pass.drawIndexed(tile.corners, tile.count, tile.corners <= 24 ? STEMS : TERRAIN_COUNT)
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
