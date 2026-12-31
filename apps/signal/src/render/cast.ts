// Everybody on the picture. Each is posed once on the graphics chip, and the same points are painted, mirrored in the
// pool, lined with ink and thrown as a shadow.
import {Array, Effect, MutableHashMap, Number, Option, Predicate, pipe} from 'effect'

import {Crowd} from './crowd.ts'
import type {FigurePrograms, LaterPrograms} from './figure-programs.ts'
import {FigureModel, FigureSlot, FigureStore} from './figure.ts'
import type {CastView, CutIndex, FigureAsset, Geometry, Slim} from './figure.ts'

import {HERO_LOOK, PAVING_LOOK, STALKER_LOOK} from '#figure/looks.ts'
import type {Look} from '#figure/looks.ts'
import {STROKED} from '#figure/pose.ts'
import type {Pose} from '#figure/pose.ts'
import {f32} from '#rules/math.ts'

// Into how many pieces a ribbon is cut: of one in a group, of one that is only a blade's stroke, and of a whole dress.
const PIECES = {
	mirror: {grouped: 3, stroked: 54, whole: 75},
	paint: {grouped: 10, stroked: 54, whole: 75},
	shade: {grouped: 3, stroked: 10, whole: 15}
} as const
// From so many friends on they are drawn as a group.
const GROUP = 3
// The nearest of a group keep their finer body.
const NEAREST = 6
const PAWS = {back: 0.06, roll: 1, shift: 2} as const
const BOOTS = {back: 0, roll: 0.43, shift: 0} as const

type Pieces = {readonly grouped: number; readonly stroked: number; readonly whole: number}
type Paints = {readonly body: GPURenderPipeline; readonly pane: Option.Option<GPURenderPipeline>}

// A little behind the ball of the foot. The bind pose gives each
// fighter's stance and boot size; the skin includes network correction.
export function soles(pieces: Float32Array, look = HERO_LOOK, out: Float32Array = new Float32Array(8), offset = 0) {
	const feet = out
	const stalker = look === STALKER_LOOK
	const sole = stalker ? PAWS : BOOTS
	for (const bone of [15, 16]) {
		const toe = look.joints[bone + 2]
		const across = toe?.[0] ?? 0
		const forward = toe?.[2] ?? 0
		const length = stalker ? 0.27 : forward
		const z = forward * sole.roll + sole.back
		const joint = bone + sole.shift
		const at = offset + (bone - 15) * 4
		for (const row of [0, 4, 8]) {
			const m = 12 * joint + row
			feet[at + row / 4] = across * f32(pieces, m) + z * f32(pieces, m + 2) + f32(pieces, m + 3)
		}
		feet[at + 3] = length / 0.13
	}
	return feet
}

// All levels sample the whole ribbon: the number of pieces is in the high bits of the first vertex.
function ribbons(pass: GPURenderPassEncoder, slot: FigureSlot, pipeline: GPURenderPipeline, pieces: Pieces) {
	const each: number = slot.pose.ribbons
	if (each === 0) return
	const single = each === STROKED ? pieces.stroked : pieces.whole
	const cut = slot.grouped ? pieces.grouped : single
	pass.setPipeline(pipeline)
	pass.draw(Number.increment(cut) * 2, each * slot.instances, cut * 256, each * slot.row)
}

function body(pass: GPURenderPassEncoder, slot: FigureSlot, paints: Paints, cut: CutIndex) {
	if (Predicate.isUndefined(slot.batch)) return
	const pane: number = slot.model.look.pack.pane
	pass.setBindGroup(1, slot.batch.paint)
	pass.setVertexBuffer(0, slot.geometry.flat)
	pass.setIndexBuffer(cut.index, 'uint16')
	pass.setPipeline(paints.body)
	pass.drawIndexed(cut.corners - pane, slot.instances, pane, 0, slot.row)
	// Close to the lens the sheet stands open: he is seen through it.
	if (pane === 0 || slot.fading) return
	Option.map(paints.pane, fire => {
		pass.setPipeline(fire)
		pass.drawIndexed(pane, 1, 0, 0, slot.row)
	})
}

export class Cast {
	private readonly programs: FigurePrograms
	private later = Option.none<LaterPrograms>()
	private readonly store: FigureStore
	private readonly models = MutableHashMap.empty<Look, FigureModel>()
	private readonly slims = MutableHashMap.empty<Look, Slim>()
	private readonly crowds = Array.empty<Crowd>()
	// Everybody there ever was, and who stands in each place now.
	private readonly list = Array.empty<FigureSlot>()
	private readonly places = MutableHashMap.empty<number, FigureSlot>()
	// Who is drawn, those drawn together as one.
	private readonly order = Array.empty<FigureSlot>()
	private isGroup = false

	constructor(device: GPUDevice, programs: FigurePrograms) {
		this.programs = programs
		this.store = new FigureStore(device)
	}

	get warm() {
		return Effect.map(this.programs.later, made => {
			this.later = Option.some(made)
		})
	}

	// From now on bodies of this kind can be shown.
	add(asset: FigureAsset) {
		MutableHashMap.set(this.models, asset.look, new FigureModel(this.store, asset))
		this.dress(asset.look)
	}
	slim(look: Look, slim: Slim) {
		MutableHashMap.set(this.slims, look, slim)
		this.dress(look)
	}
	private dress(look: Look) {
		Option.map(Option.all([MutableHashMap.get(this.models, look), MutableHashMap.get(this.slims, look)]), both => {
			const [model, slim] = both
			model.dress(this.store, slim)
			MutableHashMap.remove(this.slims, look)
		})
	}

	read(nth: number) {
		return MutableHashMap.get(this.places, nth)
	}
	hide(nth: number) {
		Option.map(this.read(nth), slot => slot.hide())
	}
	write(nth: number, look: Look, pose: Pose) {
		const now = this.read(nth)
		// Another kind stands in this place now.
		if (Option.exists(now, slot => slot.model.look !== look)) this.hide(nth)
		pipe(
			now,
			Option.filter(slot => slot.model.look === look),
			Option.orElse(() => Array.findFirst(this.list, slot => slot.nth === nth && slot.model.look === look)),
			// Made when somebody first stands in it, and never before his kind has arrived.
			Option.orElse(() =>
				pipe(
					this.models,
					MutableHashMap.get(look),
					Option.map(model => {
						const made = new FigureSlot(model, nth, pose)
						this.list[this.list.length] = made
						return made
					})
				)
			),
			Option.map(slot => {
				MutableHashMap.set(this.places, nth, slot)
				slot.show(pose)
			})
		)
	}

	compute(pass: GPUComputePassEncoder, view: CastView) {
		pass.setPipeline(this.programs.skin)
		this.order.length = 0
		for (const slot of this.list) if (slot.on) slot.focus(view)
		const friends = Array.filter(
			this.list,
			slot => !slot.alone && slot.model.look === HERO_LOOK && Option.isSome(slot.model.slim)
		)
		this.isGroup = friends.length >= GROUP
		if (this.isGroup) {
			pipe(
				friends,
				Array.sortWith(slot => (slot.inView ? slot.distance : 1000 + slot.distance), Number.Order),
				Array.forEach((slot, rank) => {
					slot.group(rank)
					this.enqueue(slot)
				})
			)
		}
		for (const slot of this.list) if (slot.inRange && !slot.grouped) this.enqueue(slot)
		for (const crowd of this.crowds) crowd.compute(pass)
	}
	private enqueue(slot: FigureSlot) {
		const mesh: Geometry = slot.geometry
		const crowd = pipe(
			this.crowds,
			Array.findFirst(one => one.geometry === mesh),
			Option.getOrElse(() => {
				const made = new Crowd(this.store.device, this.programs.layouts, mesh, slot.model.tex)
				this.crowds[this.crowds.length] = made
				return made
			})
		)
		crowd.members[crowd.members.length] = slot
		// Join only neighbours drawn the same way. Nobody moves across another fighter.
		const last = this.order[Number.decrement(this.order.length)]
		if (
			Predicate.isNotUndefined(last) &&
			last.geometry === mesh &&
			last.inView === slot.inView &&
			last.grouped === slot.grouped &&
			!last.alone &&
			!slot.alone &&
			!(slot.grouped && crowd.members.length === Number.increment(NEAREST))
		) {
			last.instances += 1
		} else {
			this.order[this.order.length] = slot
		}
	}

	draw(pass: GPURenderPassEncoder) {
		for (const slot of this.order) if (slot.visible && slot.inView && !slot.local) this.paint(pass, slot)
	}
	private paint(pass: GPURenderPassEncoder, slot: FigureSlot) {
		const mesh: Geometry = slot.geometry
		const isFaded = slot.fading && slot.model.look === HERO_LOOK && this.isGroup
		const grouped = slot.row < NEAREST ? mesh.far : mesh.dim
		const single = isFaded ? mesh.dim : mesh.cut
		body(
			pass,
			slot,
			{body: this.programs.body, pane: Option.map(this.later, later => later.pane)},
			slot.grouped ? grouped : single
		)
		if (!slot.fading) ribbons(pass, slot, this.programs.band, PIECES.paint)
	}
	// Who plays here, last: a wall in front of him is marked where he stands behind it.
	reveal(pass: GPURenderPassEncoder) {
		for (const slot of this.order) {
			if (slot.local && slot.visible && slot.inView) {
				Option.map(this.later, later => {
					body(pass, slot, {body: later.behind, pane: Option.some(later.pane)}, slot.geometry.cut)
				})
				this.paint(pass, slot)
			}
		}
	}
	lines(pass: GPURenderPassEncoder) {
		pass.setPipeline(this.programs.line)
		for (const slot of this.list) {
			if (slot.visible && slot.drawn && slot.count > 0 && Predicate.isNotUndefined(slot.batch)) {
				pass.setBindGroup(1, slot.batch.paint)
				pass.setVertexBuffer(0, slot.geometry.strokes)
				pass.draw(4, slot.count, slot.row * 4)
			}
		}
	}
	mirror(pass: GPURenderPassEncoder) {
		Option.map(this.later, later => {
			const paints = {body: later.mirror, pane: Option.some(later.mirrorPane)}
			for (const slot of Array.filter(this.order, one => one.visible && one.drawn)) {
				body(pass, slot, paints, slot.geometry.dim)
				if (!slot.fading) ribbons(pass, slot, later.mirrorBand, PIECES.mirror)
			}
		})
	}
	shadow(pass: GPURenderPassEncoder) {
		for (const slot of this.order) {
			if (slot.visible && slot.drawn && Predicate.isNotUndefined(slot.batch)) {
				const least: CutIndex = slot.geometry.dim
				pass.setBindGroup(1, slot.batch.depth)
				pass.setPipeline(this.programs.shade)
				pass.setIndexBuffer(least.index, 'uint16')
				pass.drawIndexed(least.corners, slot.instances, 0, 0, slot.row)
				ribbons(pass, slot, this.programs.bandShade, PIECES.shade)
			}
		}
	}

	// Both feet of every nearby fighter, after the same cull as the shadow pass.
	soles(out: Float32Array) {
		const used = {feet: 0}
		for (const slot of this.list) {
			if (slot.visible && slot.drawn && slot.inView && slot.distance < 14 && slot.model.look !== PAVING_LOOK) {
				soles(slot.pose.words, slot.model.look, out, used.feet * 4)
				used.feet += 2
			}
		}
		return used.feet
	}

	destroy() {
		for (const crowd of this.crowds) crowd.destroy()
		this.store.destroy()
	}
}
