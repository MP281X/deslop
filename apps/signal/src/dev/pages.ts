import {Array, Function, Number, Option, Predicate, Schema, String, Tuple, pipe} from 'effect'

import {PASS_WORDS, topPass} from './bench.ts'
import type {Result} from './bench.ts'

import {ROSTER} from '#figure/roster.ts'
import {makeButton, makeSlider, position} from '#menu/controls.ts'
import type {Rect} from '#menu/controls.ts'
import {textWidth} from '#menu/glyphs.ts'
import {icon, torn} from '#menu/icons.ts'
import type {Icon} from '#menu/icons.ts'
import {BONE, GREY, WHITE, OCHRE, TEAL, INK, RED, WEIGHT} from '#menu/ink.ts'
import type {Pen, Point} from '#menu/pen.ts'
import {cell} from '#menu/plans.ts'
import type {Plan} from '#menu/plans.ts'
import type {DevSheet} from '#menu/sheet.ts'
import {GPU_PASSES} from '#render/chip-clock.ts'
import {BossHalf} from '#rules/encounter.ts'
import {ENEMY_KINDS} from '#rules/kinds.ts'
import type {EnemyName} from '#rules/kinds.ts'
import type {LandPlace} from '#rules/land.ts'
import {forRange, larger, smaller} from '#rules/math.ts'
import type {Manner} from '#rules/mind.ts'
import {BUDGET} from '#stage/cadence.ts'

const PASS_LINES = ['PASS', 'P50', 'P99', 'MEAN'] as const
// Pixels below the places for the passes of the graphics chip.
const PASS_ROOM = 58
const HALVES = {away: 'Spawn', first: 'Second half of', second: 'Start again'} as const
// A cross to bring one, two arrows on to its second half, and a turn back to the first.
const BADGES: Readonly<Record<typeof Half.Type, readonly (readonly number[])[]>> = {
	away: [
		[8.5, 2.5, 8.5, 14.5],
		[2.5, 8.5, 14.5, 8]
	],
	first: [
		[3.5, 3.5, 8, 8.5, 3.5, 13.5],
		[9, 3.5, 13.5, 8.5, 9, 13.5]
	],
	second: [
		[4, 5.5, 8.5, 3, 13, 5.5, 13.5, 10.5, 9.5, 14, 4.5, 12.5],
		[3.5, 1.5, 4, 5.5, 8, 7]
	]
}
const FACES = Array.map(ENEMY_KINDS, kind => ({name: kind.name, ...ROSTER[kind.name]}))

// What the face of a boss does next: bring him to it, or once it is there turn its fight to the other half.
export const Half = Schema.Literals(['away', ...BossHalf.literals])

export type AdminSnapshot = {
	readonly benchProgress: Option.Option<number>
	readonly canSpawn: boolean
	readonly foeCount: number
	readonly foeCounts: Readonly<Record<string, number>>
	readonly fog: number
	// Which half of its fight each boss beside him is in.
	readonly halves: Readonly<Record<string, typeof Half.Type>>
	readonly hour: number
	readonly ink: boolean
	readonly manner: typeof Manner.Type
	readonly places: readonly LandPlace[]
	readonly rain: number
	readonly results: readonly Result[]
	readonly shapes: boolean
	readonly undying: boolean
	readonly wind: number
}

export type AdminHandlers = {
	readonly clearEnemies: () => void
	readonly dismissResults: () => void
	readonly runBenchmark: () => void
	readonly setFog: (value: number) => void
	readonly setHour: (value: number) => void
	readonly setNoDeath: (on: boolean) => void
	readonly setRain: (value: number) => void
	readonly setStance: (manner: typeof Manner.Type) => void
	readonly setWind: (value: number) => void
	readonly spawnEnemy: (kind: typeof EnemyName.Type) => void
	readonly stopBenchmark: () => void
	readonly teleport: (place: number) => void
	readonly toggleInk: () => void
	readonly toggleShapes: () => void
	readonly turnBoss: (kind: typeof EnemyName.Type, half: typeof BossHalf.Type) => void
}

function centred(pen: Pen, word: string, at: Point, look: {readonly colour: string; readonly unit: number}) {
	pen.write(word, at.x - textWidth(word, look.unit) / 2, at.y, {...look, width: WEIGHT.letter})
}

function titled(pen: Pen, words: readonly string[], at: Point, look: {readonly colour: string; readonly unit: number}) {
	Array.forEach(words, (word, i) => centred(pen, word, {x: at.x, y: at.y + i * look.unit * 8.4}, look))
}

function metricText(value: number) {
	return value < 0 ? '-' : value.toFixed(1)
}

type ToolCell = {
	readonly act: () => void
	readonly icon: typeof Icon.Type
	readonly label: string
	readonly on: Option.Option<boolean>
	readonly word: string
}

function mountRow(cells: readonly ToolCell[], append: (node: HTMLElement) => void) {
	return Array.map(cells, item => {
		const button = makeButton(item.label, item.act)
		append(button)
		return button
	})
}

function drawResultRow(
	pen: Pen,
	result: Result,
	layout: Rect,
	at: {
		readonly headUnit: number
		readonly rowIdx: number
		readonly unit: number
		readonly x: number
		readonly y: number
	}
) {
	const isAll = result.name === 'ALL'
	const fps = result.rate > 0 ? result.rate.toFixed(0) : '-'
	const slowGpu = result.graphics > BUDGET
	const width = isAll ? 1.3 : 1.18
	const passLabel = Option.match(topPass(result.passes), {
		onNone: Function.constant('-'),
		onSome: best => `${best.name} ${best.ms.toFixed(1)}`
	})
	if (at.rowIdx === 0) {
		pen.write('PLACE', at.x, layout[1], {colour: INK, unit: at.headUnit, width: 1.15})
		for (const head of [
			['FPS', 0.34],
			['P99', 0.48],
			['CPU', 0.62],
			['GPU', 0.76],
			['TOP', 1]
		] as const) {
			pen.write(head[0], at.x + head[1] * layout[2], layout[1], {
				colour: INK,
				right: true,
				unit: at.headUnit,
				width: 1.15
			})
		}
	}
	if (isAll) pen.line([at.x, at.y - 2.5, at.x + layout[2], at.y - 2.5], 1.4, GREY, 0.08)
	pen.write(result.name, at.x, at.y, {colour: isAll ? RED : INK, unit: at.unit, width})
	const cells: readonly {readonly colour: string; readonly end: number; readonly word: string}[] = [
		{colour: isAll ? RED : INK, end: 0.34, word: fps},
		{colour: result.worst > BUDGET * 1.5 ? RED : INK, end: 0.48, word: metricText(result.worst)},
		{colour: result.work > BUDGET ? RED : OCHRE, end: 0.62, word: metricText(result.work)},
		{colour: slowGpu ? RED : TEAL, end: 0.76, word: metricText(result.graphics)},
		{colour: slowGpu ? RED : INK, end: 1, word: passLabel}
	]
	for (const metric of cells) {
		pen.write(metric.word, at.x + metric.end * layout[2], at.y, {
			colour: metric.colour,
			right: true,
			unit: at.unit,
			width
		})
	}
}

function drawRow(
	pen: Pen,
	cells: readonly ToolCell[],
	buttons: readonly HTMLButtonElement[],
	rect: Rect,
	unit: number,
	options: {readonly segmented: boolean}
) {
	const size = smaller(26, rect[3] - 6 * unit - 16)
	const start = rect[1] + (rect[3] - size - 6 * unit - 14) / 2
	const foot = start + size + 6 * unit + 11

	Array.forEach(cells, (item, i) => {
		const button = buttons[i]
		if (Predicate.isUndefined(button)) return
		pen.reset(121 + i)
		const target = cell(rect, cells.length, i)
		position(button, target)
		Option.map(item.on, active => {
			button.ariaPressed = active ? 'true' : 'false'
		})
		const wide = target[2]
		const middle = target[0] + wide / 2
		if (options.segmented) {
			const active = Option.contains(item.on, true)
			torn(pen, [target[0] + 2, target[1] + 2, wide - 4, target[3] - 8], active ? RED : WHITE)
			const colour = active ? WHITE : INK
			const labelWidth = textWidth(item.word, unit)
			const side = smaller(19, wide - labelWidth - 12)
			if (side < 15) {
				centred(pen, item.word, {x: middle, y: target[1] + target[3] / 2 - 2 - 3 * unit}, {colour, unit})
				return
			}
			const x = middle - (side + 5 + labelWidth) / 2
			const y = target[1] + target[3] / 2 - 2
			icon(pen, item.icon, {x, y: y - side / 2}, {ink: colour, paper: active ? RED : WHITE, size: side})
			centred(pen, item.word, {x: middle + (side + 5) / 2, y: y - 3 * unit}, {colour, unit})
			return
		}
		icon(pen, item.icon, {x: middle - size / 2, y: start}, {ink: INK, paper: BONE, size})
		const fit = smaller(unit, (wide - 6) / textWidth(item.word, 1))
		centred(pen, item.word, {x: middle, y: start + size + 5}, {colour: INK, unit: fit})
		if (Option.contains(item.on, true)) {
			const half = smaller(wide / 2 - 4, textWidth(item.word, unit) / 2 + 3)
			pen.line([middle - half, foot, middle, foot - 1.5, middle + half, foot], WEIGHT.edge, RED)
		}
	})
}

export class DevTab implements DevSheet {
	private snapshot: AdminSnapshot
	private readonly handlers: AdminHandlers

	private skyEdit = 0

	constructor(initial: AdminSnapshot, handlers: AdminHandlers) {
		this.snapshot = initial
		this.handlers = handlers
	}

	update(next: AdminSnapshot) {
		this.snapshot = next
	}

	benchProgress() {
		return this.snapshot.benchProgress
	}

	dismissResults() {
		if (Array.isReadonlyArrayEmpty(this.snapshot.results)) return false
		this.handlers.dismissResults()
		return true
	}

	stopBenchmark() {
		this.handlers.stopBenchmark()
	}

	viewKey() {
		return Array.isReadonlyArrayNonEmpty(this.snapshot.results) ? `results:${this.snapshot.results.length}` : 'controls'
	}

	stateKey() {
		const s = this.snapshot
		const counts = pipe(
			FACES,
			Array.map(face => `${s.foeCounts[face.name] ?? 0}${s.halves[face.name] ?? ''}`),
			Array.join(',')
		)

		return `${this.skyEdit}|${s.ink}|${s.shapes}|${s.manner}|${s.undying}|${s.foeCount}|${s.canSpawn}|${counts}|${Number.round(s.hour * 100, 0)}|${Number.round(s.rain * 100, 0)}|${Number.round(s.fog * 100, 0)}|${s.wind}|${s.results.length}`
	}

	private half(name: typeof EnemyName.Type) {
		return this.snapshot.halves[name] ?? 'away'
	}

	private stances() {
		return Array.map(['still', 'guard', 'fight'] as const, manner => ({
			act: () => this.handlers.setStance(manner),
			icon: manner,
			label: `Enemy AI ${String.capitalize(manner)}`,
			on: Option.some(this.snapshot.manner === manner),
			word: String.toUpperCase(manner)
		}))
	}
	private tools() {
		const s = this.snapshot
		return [
			{
				act: () => this.handlers.setNoDeath(!this.snapshot.undying),
				icon: 'undying',
				label: 'Undying',
				on: Option.some(s.undying),
				word: 'UNDYING'
			},
			{
				act: () => this.handlers.toggleShapes(),
				icon: 'shapes',
				label: 'Collisions',
				on: Option.some(s.shapes),
				word: 'COLLISIONS'
			},
			{act: this.handlers.toggleInk, icon: 'map', label: 'Ink world', on: Option.some(s.ink), word: 'INK'},
			this.benchmark()
		] satisfies readonly ToolCell[]
	}
	private destinations() {
		return Array.map(
			this.snapshot.places,
			(place, index) =>
				({
					act: () => this.handlers.teleport(index),
					icon: 'place',
					label: `Teleport to ${place.name}`,
					on: Option.none(),
					word: place.name
				}) satisfies ToolCell
		)
	}
	private benchmark() {
		return {
			act: this.handlers.runBenchmark,
			icon: 'bench',
			label: 'Benchmark',
			on: Option.none(),
			word: 'BENCHMARK'
		} satisfies ToolCell
	}
	private resultTools() {
		return [
			this.benchmark(),
			{act: () => this.handlers.dismissResults(), icon: 'back', label: 'Done', on: Option.none(), word: 'DONE'}
		] satisfies readonly ToolCell[]
	}

	mount(append: (node: HTMLElement) => void) {
		if (Array.isReadonlyArrayNonEmpty(this.snapshot.results)) {
			const cells = this.resultTools()
			const buttons = mountRow(cells, append)
			return (pen: Pen, plan: Plan) => {
				this.drawResults(pen, plan)
				drawRow(pen, cells, buttons, plan.resultsTools, plan.unit, {segmented: false})
			}
		}

		const faces = Array.map(FACES, one => {
			const img = document.createElement('img')
			img.alt = ''
			img.src = one.url
			img.className = 'face'
			const button = makeButton(`Spawn ${Array.join(one.words, ' ')}`, () => {
				const half = this.half(one.name)
				if (half === 'away') this.handlers.spawnEnemy(one.name)
				else this.handlers.turnBoss(one.name, half === 'first' ? 'second' : 'first')
			})
			append(img)
			append(button)
			return {button, img, one}
		})
		const clear = makeButton('Clear enemies', () => {
			this.handlers.clearEnemies()
		})
		append(clear)
		const changes = {
			fog: this.handlers.setFog,
			hour: this.handlers.setHour,
			rain: this.handlers.setRain,
			wind: this.handlers.setWind
		}
		const sky = Array.map(['hour', 'rain', 'fog', 'wind'] as const, mark => {
			const slider = makeSlider({
				label: String.capitalize(mark),
				mark,
				onChange: value => {
					// Paint on the next frame, without waiting for the shared weather checkpoint.
					this.skyEdit = Number.increment(this.skyEdit)
					changes[mark](value)
				},
				snaps: mark === 'hour' ? [0, 0.5, 1] : [0, 1],
				value: () => this.snapshot[mark]
			})
			append(slider.track)
			return slider
		})
		const group = document.createElement('div')
		group.role = 'group'
		group.ariaLabel = 'Enemy AI'
		append(group)
		const modes = mountRow(this.stances(), node => group.append(node))
		const buttons = mountRow(this.tools(), append)
		const places = this.destinations()
		const destinations = mountRow(places, append)

		return (pen: Pen, plan: Plan) => {
			const size = smaller(plan.faceHeight - 32, plan.faces[2] / plan.faceColumns - 5)
			const high = (88 * size) / 94
			function spot(node: HTMLButtonElement, index: number) {
				const [x, y, w] = cell(plan.faces, plan.faceColumns, index % plan.faceColumns)
				const top = y + Math.floor(index / plan.faceColumns) * plan.faceHeight
				position(node, [x, top, w, plan.faceHeight])
				return Tuple.make(x + (w - size) / 2, Number.increment(top), size, high)
			}
			const s = this.snapshot
			Array.forEach(faces, (face, i) => {
				pen.reset(81 + i)
				const [left, fy] = spot(face.button, i)
				const by = fy + high
				const z = size / 94
				position(face.img, [left - 7 * z, fy - 7 * z, 108 * z, 102 * z])
				const right = left + size
				const widest = Array.reduce(face.one.words, 1, (most, word) => larger(most, textWidth(word, 1)))
				const unit = smaller(plan.unit, (plan.faces[2] / plan.faceColumns - 4) / widest)
				titled(pen, face.one.words, {x: left + size / 2, y: by + 6}, {colour: INK, unit})
				const badgeY = by - 11
				const half = this.half(face.one.name)
				const can = s.canSpawn || half !== 'away'
				face.button.toggleAttribute('disabled', !can)
				face.button.setAttribute('aria-label', `${HALVES[half]} ${Array.join(face.one.words, ' ')}`)
				if (can) {
					torn(pen, [right - 12, badgeY, 17, 17], WHITE)
					for (const stroke of BADGES[half]) {
						pen.line(
							Array.map(stroke, (at, n) => at + (n % 2 === 0 ? right - 12 : badgeY)),
							2.6,
							RED
						)
					}
				}
				const count = s.foeCounts[face.one.name] ?? 0
				if (count > 0) {
					torn(pen, [left - 4, badgeY, 9 + count * 5.5, 17], RED)
					forRange(0, count, n => {
						pen.line([left + 2 + n * 5.5, badgeY + 3, left + 0.5 + n * 5.5, badgeY + 14], 2.5, WHITE)
					})
				}
			})
			this.drawClear(pen, spot(clear, faces.length), plan.unit)
			const [x, , w] = plan.faces
			pen.line([x, plan.rule, x + w / 2, Number.decrement(plan.rule), x + w, plan.rule], WEIGHT.rule, INK, 0.09)
			Array.forEach(sky, (slider, i) => slider.draw(pen, cell(plan.weather, sky.length, i, 6), plan.unit))

			const [left, top, width, height] = plan.tools
			const pitch = height / plan.lines
			centred(pen, 'ENEMY AI', {x: left + width / 2, y: top - 13}, {colour: RED, unit: plan.unit})
			const strip: Rect = [left, top, width, pitch]
			torn(pen, [left, top, width, pitch - 4], INK)
			drawRow(pen, this.stances(), modes, strip, plan.unit, {segmented: true})
			const columns = plan.lines === 4 ? 2 : 4
			pipe(
				this.tools(),
				Array.chunksOf(columns),
				Array.forEach((row, index) => {
					drawRow(
						pen,
						row,
						Array.drop(buttons, index * columns),
						[left, top + Number.increment(index) * pitch, width, pitch],
						plan.unit,
						{segmented: false}
					)
				})
			)
			drawRow(pen, places, destinations, [left, top + height - pitch, width, pitch], plan.unit, {segmented: false})
		}
	}

	private drawClear(pen: Pen, rect: Rect, words: number) {
		const [left, fy, size, high] = rect
		const right = left + size
		const low = fy + high
		const hasFoes = this.snapshot.foeCount > 0
		const colour = hasFoes ? INK : GREY
		const arrow = hasFoes ? RED : GREY
		const [tip, middle] = [left + size * 0.68, fy + high * 0.49]
		torn(pen, [left, fy, size, high], WHITE)
		pen.line([left, fy, right, Number.increment(fy)], WEIGHT.rule, colour, 0.12)
		pen.line([right, fy, Number.decrement(right), low], WEIGHT.rule, colour, 0.12)
		pen.line([right, low, left, Number.decrement(low)], WEIGHT.rule, colour, 0.12)
		pen.line([Number.increment(left), low, left, fy], WEIGHT.rule, colour, 0.12)
		pen.line([left + size * 0.17, fy + high * 0.5, tip, middle], 4.2, arrow)
		pen.line([tip - 9, middle - high * 0.24, tip, middle, tip - 8, middle + high * 0.26], 4.2, arrow)
		pen.line([right - 7, fy + high * 0.16, right - 7, fy + high * 0.84], 2.4, colour)
		titled(
			pen,
			hasFoes ? ['CLEAR', `${this.snapshot.foeCount}`] : ['CLEAR'],
			{x: left + size / 2, y: low + 6},
			{colour, unit: words}
		)
	}

	private drawResults(pen: Pen, plan: Plan) {
		const [x, y, w, h] = plan.results
		const rowPitch = (h - PASS_ROOM) / Number.increment(this.snapshot.results.length)
		const unit = smaller(smaller(plan.unit, rowPitch / 9), w / 200)
		const headUnit = unit * 0.92
		Array.forEach(this.snapshot.results, (result, rowIdx) => {
			drawResultRow(pen, result, plan.results, {headUnit, rowIdx, unit, x, y: y + Number.increment(rowIdx) * rowPitch})
		})
		Option.map(Array.last(this.snapshot.results), summary => {
			const column = w / Number.increment(GPU_PASSES.length)
			const size = smaller(headUnit, column / textWidth('SCENE ', 1))
			Array.forEach(PASS_LINES, (line, nth) => {
				const at = y + h - PASS_ROOM + 4 + nth * 13
				pen.write(line, x, at, {colour: TEAL, unit: size, width: 1.15})
				Array.forEach(GPU_PASSES, (name, i) => {
					const pass = summary.passes[name]
					const words = {
						MEAN: metricText(pass.mean),
						P50: metricText(pass.p50),
						P99: metricText(pass.p99),
						PASS: PASS_WORDS[name]
					}
					pen.write(words[line], x + (i + 2) * column, at, {
						colour: line === 'P99' && pass.budget > 1 ? RED : TEAL,
						right: true,
						unit: size,
						width: 1.15
					})
				})
			})
		})
	}
}
