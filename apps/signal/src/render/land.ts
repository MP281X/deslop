// The generated land: tiles, water, grass, trees and everything that stands on them.
import {Array, Function} from 'effect'

import {boundStamps, extent} from './bounds.ts'
import type {Engine, Journey} from './engine.ts'
import {Crowns, Grass} from './grass.ts'
import type {GroveKit} from './grove.ts'
import {Guide} from './guide.ts'
import {lookOf} from './materials.ts'
import {Count, Held} from './meter.ts'
import type {Meter} from './meter.ts'
import {Pieces} from './pieces.ts'
import type {Tile} from './pieces.ts'
import type {Programs} from './programs.ts'
import {Survey, TURN, seesFrom} from './survey.ts'
import {CELLS, TERRAIN_COUNT, VERTICES, triangleOrder} from './terrain.ts'
import {Props} from './visibility.ts'

import type {Country} from '#rules/country.ts'
import {KIND} from '#rules/structures.ts'
import {FIELD, scatter} from '#rules/watershed.ts'
import {Step} from '#stage/watch.ts'

// Clouds over the feet of the falls.
const SPRAYS = 160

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

// What the last whole picture was drawn from.
class Last {
	private readonly words = new Float64Array(20)
	private readonly now = new Float64Array(20)
	private seals: readonly number[] = []
	private whole = false

	is(journey: Journey, eye: {readonly x: number; readonly z: number}) {
		const seals = journey.state.seals ?? []
		this.now.set(journey.frame.viewProj)
		this.now.set([eye.x, eye.z, journey.state.hero?.[0] ?? eye.x, journey.state.hero?.[2] ?? eye.z], 16)
		const same =
			this.whole &&
			this.now.every((word, i) => word === this.words[i]) &&
			seals.length === this.seals.length &&
			Array.every(seals, (seal, i) => this.seals[i] === seal)
		this.whole = same
		return same
	}
	keep(journey: Journey) {
		this.words.set(this.now)
		this.seals = Array.copy(journey.state.seals ?? [])
		this.whole = true
	}
}

export class Land {
	readonly props: Props
	// Where the falls strike: x y z and a seed for each cloud of spray.
	private readonly foam = new Float32Array(SPRAYS * 4)
	private readonly sprays: GPUBuffer
	private spraying = 0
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
	private readonly last = new Last()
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
		this.look = lookOf(options.country.map.biome.look)
		this.props = new Props(engine, options.grove, programs.culling)
		this.shelves = boundStamps(LIMESTONE, options.grove.bounds[this.props.bed] ?? extent())
		this.sprays = device.createBuffer({
			label: Held.Prop,
			size: this.foam.byteLength,
			usage: GPUBufferUsage.COPY_DST + GPUBufferUsage.VERTEX
		})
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
		const jumped = Math.abs(x - this.eye.x) + Math.abs(z - this.eye.z) > FIELD
		this.eye.x = x
		this.eye.z = z
		journey.frame.look.set(this.look)
		if (this.last.is(journey, this.eye)) {
			this.guide.step(journey, this.eye, Function.constVoid)
			return true
		}
		const sees = seesFrom(x, z, journey.frame.viewProj)
		const travels = this.travels(x, z)
		this.pieces.begin({jumped})
		if (travels) this.pieces.turnsAround()
		this.survey.begin(x, z)
		this.guide.step(journey, this.eye, (site, d, options) => {
			const a = Math.floor(site.x / FIELD)
			const b = Math.floor(site.z / FIELD)
			if (travels) this.pieces.ask(a, b, 0, this.pieces.rear)
			const near = d < 77
			if (!near && !sees(site.x, site.z, 70 + d * TURN)) return
			const seen = near || (d < 470 && sees(site.x, site.z, 34))
			this.survey.show(
				a,
				b,
				{band: -1, lit: options.lit ? 1 : 0, near: near ? 1 : 0},
				seen ? this.pieces.needed : this.pieces.ahead
			)
		})
		this.engine.meter.mark(Step.Props)
		this.survey.tiles(sees, {travels})
		this.engine.meter.mark(Step.Terrain)
		this.survey.props(sees, {travels})
		this.survey.end()
		this.pieces.settle()
		// The workers go on baking what lies ahead and behind; only what this picture draws holds it back.
		if (!this.pieces.needed.empty) return false
		this.last.keep(journey)
		this.grass.grow(this.survey.terrain, journey.frame.viewProj, this.eye)
		this.crowns.stand(this.survey.meadow)
		this.engine.meter.mark(Step.Terrain)
		this.place()
		this.gather()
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

	// The same wet corners that paint the foam at the foot of the falls throw the spray over it.
	private gather() {
		const at = {n: 0}
		for (const tile of this.survey.rivers) {
			const room = Array.take(tile.foam, this.foam.length - at.n)
			this.foam.set(room, at.n)
			at.n += room.length
		}
		this.spraying = at.n / 4
		if (at.n > 0) this.engine.device.queue.writeBuffer(this.sprays, 0, this.foam, 0, at.n)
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
		pass.setPipeline(programs.earth)
		this.tiles(pass, this.survey.terrain)
		pass.setPipeline(programs.river)
		for (const tile of this.survey.rivers) {
			pass.setVertexBuffer(0, tile.buffer, 0, VERTICES)
			pass.setIndexBuffer(tile.buffer, 'uint16', VERTICES)
			pass.drawIndexed(tile.waterCount)
		}
		pass.setPipeline(programs.solid)
		this.props.draw(pass, 'solid')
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

	spray(pass: GPURenderPassEncoder, programs: Programs) {
		if (this.spraying === 0) return
		pass.setPipeline(programs.spray)
		pass.setVertexBuffer(0, this.sprays)
		pass.draw(4, this.spraying)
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
