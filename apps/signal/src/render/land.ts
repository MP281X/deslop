// The generated land: tiles, water, grass, trees and everything that stands on them.
import {Array} from 'effect'

import {boundStamps, extent} from './bounds.ts'
import type {Engine, Journey} from './engine.ts'
import {Crowns, Grass} from './grass.ts'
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
import {CELLS, TERRAIN_COUNT, VERTICES, triangleOrder} from './terrain.ts'
import {Props} from './visibility.ts'

import type {Country} from '#rules/country.ts'
import {PAINT} from '#rules/highlands.ts'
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
	private readonly grass: Grass
	private readonly crowns: Crowns
	private readonly guide: Guide
	// One index buffer for both meshes. Six unique corners per bent
	// stamp; the first stamp can instead be three independent petals.
	private readonly order: GPUBuffer
	private readonly shelves: Float32Array
	private readonly look: Float32Array
	// Whether the pool in the middle of the authored shore may be in the picture.
	pool = false
	private readonly eye = {x: 0, z: 0}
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
		this.grass = new Grass(device)
		this.crowns = new Crowns(device)
		this.guide = new Guide(options.country)
		this.look = lookOf(PAINT)
		this.props = new Props(engine, options.grove, programs.culling)
		this.shelves = boundStamps(LIMESTONE, options.grove.bounds[this.props.bed] ?? extent())
		this.haze = new Haze(device, options.steps)
		const indices = triangleOrder()
		this.order = device.createBuffer({
			label: Held.Terrain,
			size: indices.byteLength,
			usage: GPUBufferUsage.INDEX + GPUBufferUsage.COPY_DST
		})
		device.queue.writeBuffer(this.order, 0, indices)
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
		this.guide.step(journey, this.eye, (site, d, options) => {
			const a = Math.floor(site.x / FIELD)
			const b = Math.floor(site.z / FIELD)
			if (travels) this.pieces.hold(a, b, 0)
			const near = d < 77
			if (near || (d < 470 && sees(site.x, site.z, 34))) {
				this.survey.show(a, b, {band: -1, lit: options.lit ? 1 : 0, near: near ? 1 : 0})
			}
		})
		this.engine.meter.mark(Step.Props)
		this.survey.tiles(sees)
		if (travels) this.survey.reserve()
		this.engine.meter.mark(Step.Terrain)
		this.survey.props(sees)
		this.survey.end()
		this.pieces.settle()
		// The workers go on baking what lies ahead and behind; only what this picture draws holds it back.
		if (this.pieces.waits) return false
		this.grass.grow(this.survey.terrain, journey.frame.viewProj, this.eye)
		this.crowns.stand(this.survey.meadow)
		this.engine.meter.mark(Step.Terrain)
		this.place()
		this.haze.gather(this.survey.rivers)
		this.engine.meter.mark(Step.Props)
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
			for (const packet of field.props.packets) {
				if (packet.site === field.band < 0 && field.band < packet.limit) {
					this.props.add(packet.index, {lit: field.lit, near: field.near, words: packet.words})
				}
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
		meter.add(Count.GrassDrawn, this.grass.n)
		meter.add(Count.GrassCulled, this.survey.meadow.length * CELLS * CELLS - this.grass.n)
		meter.add(Count.CrownsDrawn, this.crowns.total)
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
		pass.setVertexBuffer(0, this.crowns.buffer)
		pass.drawIndexed(12 * 12 * 6, this.crowns.total, TERRAIN_COUNT + 72)
		pass.setPipeline(programs.blade)
		pass.setVertexBuffer(0, this.grass.buffer)
		for (const tile of this.survey.terrain) {
			if (tile.count > 0) {
				pass.setBindGroup(2, tile.plots)
				pass.drawIndexed(tile.corners, tile.count, TERRAIN_COUNT, 0, tile.first)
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
