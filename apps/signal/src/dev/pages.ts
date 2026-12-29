// Hand-drawn Admin Dev tab rendered inside Sheet's parchment canvas:
// direct clickable portraits for all 5 enemies/bosses (with live count badges) + Clear,
// AI stance (Still / Guard / Fight), Undying / Heal, Hour / Rain / Fog sliders,
// Collisions, Dev map toggle, Teleport, Quick / Full Benchmark and full hand-drawn results table.
import {Array, Function, HashSet, Number, Option, Predicate, Schema, Struct, pipe} from 'effect'

import type {ArenaPlace} from './arena.ts'
import {topPass} from './bench.ts'
import type {BenchMode, Result} from './bench.ts'
import {FACES} from './faces.ts'
import {PLACES} from './places.ts'

import {makeButton, makeSlider, position, sliderTrack} from '#menu/controls.ts'
import type {Rect} from '#menu/controls.ts'
import {textWidth} from '#menu/glyphs.ts'
import {BONE, GREY, WHITE, icon, pairs, sign, torn} from '#menu/icons.ts'
import type {Icon, Sign} from '#menu/icons.ts'
import {CPU, GPU, INK, RED} from '#menu/pen.ts'
import type {Pen, Point} from '#menu/pen.ts'
import type {Plan} from '#menu/plans.ts'
import type {DevSheet} from '#menu/sheet.ts'
import {ENEMY_KINDS} from '#rules/body.ts'
import type {KindName} from '#rules/body.ts'
import {forRange, larger, smaller} from '#rules/math.ts'
import type {Manner} from '#rules/mind.ts'
import {ENEMIES} from '#rules/wire.ts'

const BUDGET = 1000 / 120
// Milliseconds a tapped action stays highlighted with a red brush underline.
const LIT_MS = 220
const SHEET_LAYOUT = {
	390: {
		face: {at: [14, 14] as const, pitch: 61, size: 50, words: 1.25},
		results: {across: 1, at: [24, 22] as const, pitch: [342, 16] as const, unit: 1.05, wide: 342},
		resultsTools: [14, 208, 362, 42] as const,
		rows: [[14, 148, 362, 48] as const, [14, 200, 362, 48] as const],
		rule: 92,
		sliders: [[14, 96, 118, 46] as const, [136, 96, 118, 46] as const, [258, 96, 118, 46] as const],
		unit: 1.05
	},
	585: {
		face: {at: [22, 16] as const, pitch: 91, size: 70, words: 1.55},
		results: {across: 1, at: [34, 24] as const, pitch: [517, 17] as const, unit: 1.35, wide: 517},
		resultsTools: [22, 220, 541, 44] as const,
		rows: [[20, 172, 545, 44] as const, [20, 220, 545, 44] as const],
		rule: 114,
		sliders: [[20, 120, 176, 46] as const, [204, 120, 176, 46] as const, [388, 120, 176, 46] as const],
		unit: 1.25
	},
	726: {
		face: {at: [14, 10] as const, pitch: 61, size: 46, words: 1.1},
		results: {across: 2, at: [34, 18] as const, pitch: [340, 11.4] as const, unit: 0.96, wide: 318},
		resultsTools: [16, 86, 694, 36] as const,
		rows: [[390, 12, 322, 50] as const, [390, 68, 322, 50] as const],
		rule: 0,
		sliders: [[14, 78, 118, 44] as const, [138, 78, 118, 44] as const, [262, 78, 118, 44] as const],
		unit: 1
	}
} as const
const THERE = HashSet.fromIterable(Array.map(ENEMY_KINDS, Struct.get('name')))
const KNOWN = Array.filter(FACES, face => HashSet.has(THERE, face.name))
const SkyKind = Schema.Literals(['fog', 'hour', 'rain'])

export type AdminSnapshot = {
	readonly benchProgress: Option.Option<number>
	readonly devMap: boolean
	readonly foeCount: number
	readonly foeCounts: Readonly<Record<string, number>>
	readonly fog: number
	readonly hour: number
	readonly ink: boolean
	readonly lagoon: boolean
	readonly loading: boolean
	readonly manner: typeof Manner.Type
	readonly places: Option.Option<readonly ArenaPlace[]>
	readonly rain: number
	readonly results: readonly Result[]
	readonly shapes: boolean
	readonly undying: boolean
}

export type AdminHandlers = {
	readonly clearEnemies: () => void
	readonly dismissResults: () => void
	readonly heal: () => void
	readonly runBenchmark: (mode: BenchMode) => void
	readonly setFog: (value: number) => void
	readonly setHour: (value: number) => void
	readonly setNoDeath: (on: boolean) => void
	readonly setRain: (value: number) => void
	readonly setStance: (manner: typeof Manner.Type) => void
	readonly spawnEnemy: (kind: typeof KindName.Type) => void
	readonly stopBenchmark: () => void
	readonly teleport: (metres: number) => void
	readonly toggleDevMap: () => void
	readonly toggleInk: () => void
	readonly toggleLagoon: () => void
	readonly toggleShapes: () => void
}

function centred(pen: Pen, word: string, at: Point, look: {readonly colour: string; readonly unit: number}) {
	pen.write(word, at.x - textWidth(word, look.unit) / 2, at.y, {...look, width: 1.2})
}

function titled(pen: Pen, words: readonly string[], at: Point, look: {readonly colour: string; readonly unit: number}) {
	Array.forEach(words, (word, i) => centred(pen, word, {x: at.x, y: at.y + i * look.unit * 8.4}, look))
}

function hourSign(value: number) {
	if (value < 0.33) return 'world' as const
	return value < 0.75 ? ('dusk' as const) : ('moon' as const)
}

function metricText(value: number) {
	return value < 0 ? '-' : value.toFixed(1)
}

function drawDiamond(pen: Pen, rect: Rect, value: number) {
	const track = sliderTrack(rect[2], 32, 6)
	const from = rect[0] + track.from
	const to = rect[0] + track.to
	const y = rect[1] + rect[3] - 12
	for (const x of [from, (from + to) / 2, to]) pen.line([x, y - 4, x, y + 5], 2.2)
	const x = from + (to - from) * value
	const next = Number.increment(x)
	pen.band(pairs([x, y - 10, x + 8, y, next, y + 10, x - 8, Number.increment(y)]), [], INK)
	pen.band(pairs([x, y - 7, x + 5, y, next, y + 7, x - 5, Number.increment(y)]), [], RED)
}

function drawCompactStroke(pen: Pen, rect: Rect, amount: number) {
	if (amount <= 0) return
	const track = sliderTrack(rect[2], 32, 6)
	const a = rect[0] + track.from
	const b = rect[0] + track.to
	const m = rect[1] + rect[3] - 12
	const to = a + track.span * amount
	pen.reset(40 + Number.round(rect[0] + rect[1] * 7, 0))
	pen.g.save()
	pen.g.beginPath()
	pen.g.rect(a - 6, m - 10, to - a + 6, 20)
	pen.g.clip()
	pen.line([a - 3, Number.increment(m), a + (b - a) * 0.4, Number.decrement(m), b + 4, m], 10, RED)
	pen.g.restore()
	pen.line([to, m - 8, Number.increment(to), m + 8], 2.8)
}

type ToolCell = {
	readonly act: () => void
	readonly icon: typeof Icon.Type
	readonly label: string
	readonly on: Option.Option<boolean>
	readonly word: string
}

function mountRow(cells: readonly ToolCell[], rect: Rect, append: (node: HTMLElement) => void) {
	const wide = rect[2] / cells.length
	Array.forEach(cells, (cell, i) => {
		const btn = makeButton(cell.label, cell.act)
		Option.map(cell.on, active => {
			btn.ariaPressed = active ? 'true' : 'false'
		})
		append(position(btn, [rect[0] + i * wide, rect[1], wide, rect[3]]))
	})
}

function drawResultRow(
	pen: Pen,
	result: Result,
	layout: {readonly at: readonly [number, number]; readonly pitch: readonly [number, number]; readonly wide: number},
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
		pen.write('PLACE', at.x, layout.at[1], {colour: GREY, unit: at.headUnit, width: 1.15})
		for (const head of [
			['FPS', 0.34],
			['P99', 0.48],
			['CPU', 0.62],
			['GPU', 0.76],
			['TOP', 1]
		] as const) {
			pen.write(head[0], at.x + head[1] * layout.wide, layout.at[1], {
				colour: GREY,
				right: true,
				unit: at.headUnit,
				width: 1.15
			})
		}
	}
	if (isAll) pen.line([at.x, at.y - 2.5, at.x + layout.wide, at.y - 2.5], 1.4, GREY, 0.08)
	pen.write(result.name, at.x, at.y, {colour: isAll ? RED : INK, unit: at.unit, width})
	const cells: readonly {readonly colour: string; readonly end: number; readonly word: string}[] = [
		{colour: isAll ? RED : INK, end: 0.34, word: fps},
		{colour: result.worst > BUDGET * 1.5 ? RED : INK, end: 0.48, word: metricText(result.worst)},
		{colour: result.work > BUDGET ? RED : CPU, end: 0.62, word: metricText(result.work)},
		{colour: slowGpu ? RED : GPU, end: 0.76, word: metricText(result.graphics)},
		{colour: slowGpu ? RED : INK, end: 1, word: passLabel}
	]
	for (const cell of cells) {
		pen.write(cell.word, at.x + cell.end * layout.wide, at.y, {colour: cell.colour, right: true, unit: at.unit, width})
	}
}

export class DevTab implements DevSheet {
	private snapshot: AdminSnapshot
	private readonly handlers: AdminHandlers
	private placeIndex = 0
	private readonly buttons = Array.empty<HTMLButtonElement>()
	private litName = ''
	private litUntil = 0

	constructor(initial: AdminSnapshot, handlers: AdminHandlers) {
		this.snapshot = initial
		this.handlers = handlers
	}

	update(next: AdminSnapshot) {
		if (next.devMap !== this.snapshot.devMap || next.lagoon !== this.snapshot.lagoon) this.placeIndex = 0
		this.snapshot = next
	}

	private get places() {
		return Option.getOrElse(this.snapshot.places, () => PLACES)
	}

	private get selectedPlace() {
		return this.places[this.placeIndex % this.places.length] ?? this.places[0]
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
		return Array.isReadonlyArrayNonEmpty(this.snapshot.results)
			? `results:${this.snapshot.results.length}`
			: `controls:${this.snapshot.devMap}:${this.snapshot.lagoon}:${this.snapshot.loading}`
	}

	stateKey() {
		const s = this.snapshot
		const counts = pipe(
			KNOWN,
			Array.map(face => `${s.foeCounts[face.name] ?? 0}`),
			Array.join(',')
		)
		const lit = performance.now() < this.litUntil ? this.litName : ''
		return `${this.placeIndex}|${s.devMap}|${s.shapes}|${s.manner}|${s.undying}|${s.foeCount}|${counts}|${Number.round(s.hour * 100, 0)}|${Number.round(s.rain * 100, 0)}|${Number.round(s.fog * 100, 0)}|${s.results.length}|${lit}`
	}

	private flash(name: string) {
		this.litName = name
		this.litUntil = performance.now() + LIT_MS
	}

	private toolRows() {
		const s = this.snapshot
		const cove = s.loading ? 'LOADING' : 'LAGOON'
		const arena = s.devMap && !s.lagoon
		const ink: ToolCell = {
			act: () => this.handlers.toggleInk(),
			icon: 'map',
			label: 'Ink world',
			on: Option.some(s.ink),
			word: 'INK'
		}
		return [
			[
				{
					act: () => this.handlers.setStance('still'),
					icon: 'still',
					label: 'AI Still',
					on: Option.some(s.manner === 'still'),
					word: 'STILL'
				},
				{
					act: () => this.handlers.setStance('guard'),
					icon: 'guard',
					label: 'AI Guard',
					on: Option.some(s.manner === 'guard'),
					word: 'GUARD'
				},
				{
					act: () => this.handlers.setStance('fight'),
					icon: 'fight',
					label: 'AI Fight',
					on: Option.some(s.manner === 'fight'),
					word: 'FIGHT'
				},
				{
					act: () => this.handlers.setNoDeath(!this.snapshot.undying),
					icon: 'undying',
					label: 'Undying',
					on: Option.some(s.undying),
					word: 'UNDYING'
				},
				{
					act: () => {
						this.flash('HEAL')
						this.handlers.heal()
					},
					icon: 'heal',
					label: 'Heal',
					on: Option.none(),
					word: 'HEAL'
				},
				{
					act: () => this.handlers.toggleShapes(),
					icon: 'shapes',
					label: 'Collisions',
					on: Option.some(s.shapes),
					word: 'COLLISIONS'
				}
			],
			[
				{
					act: () => this.handlers.toggleDevMap(),
					icon: arena ? 'back' : 'map',
					label: arena ? 'Return to Lisbon' : 'Dev map',
					on: Option.none(),
					word: arena ? 'LISBON' : 'DEV MAP'
				},
				...(s.lagoon ? [ink] : []),
				{
					act: () => this.handlers.toggleLagoon(),
					icon: s.lagoon ? 'back' : 'lagoon',
					label: s.lagoon ? 'Return to Lisbon' : 'Sunlit Lagoon',
					on: Option.none(),
					word: s.lagoon ? 'LISBON' : cove
				},
				{
					act: () => {
						this.placeIndex = Number.increment(this.placeIndex) % this.places.length
						this.flash('PLACE')
					},
					icon: 'place',
					label: 'Teleport destination',
					on: Option.none(),
					word: this.selectedPlace.name
				},
				{
					act: () => {
						this.flash('TELEPORT')
						if (this.snapshot.devMap) {
							this.handlers.teleport(this.placeIndex % this.places.length)
						} else {
							const target = PLACES[this.placeIndex % PLACES.length] ?? PLACES[0]
							this.handlers.teleport(target.metres)
						}
					},
					icon: 'back',
					label: 'Teleport',
					on: Option.none(),
					word: 'TELEPORT'
				},
				{
					act: () => {
						this.flash('QUICK')
						this.handlers.runBenchmark('quick')
					},
					icon: 'bench',
					label: 'Quick benchmark',
					on: Option.none(),
					word: 'QUICK'
				},
				{
					act: () => {
						this.flash('FULL')
						this.handlers.runBenchmark('full')
					},
					icon: 'bench',
					label: 'Full benchmark',
					on: Option.none(),
					word: 'FULL'
				}
			]
		] satisfies readonly (readonly ToolCell[])[]
	}

	private resultTools() {
		return [
			{
				act: () => this.handlers.runBenchmark('quick'),
				icon: 'bench',
				label: 'Quick benchmark',
				on: Option.none(),
				word: 'QUICK'
			},
			{
				act: () => this.handlers.runBenchmark('full'),
				icon: 'bench',
				label: 'Full benchmark',
				on: Option.none(),
				word: 'FULL'
			},
			{act: () => this.handlers.dismissResults(), icon: 'back', label: 'Done', on: Option.none(), word: 'DONE'}
		] satisfies readonly ToolCell[]
	}

	mount(plan: Plan, append: (node: HTMLElement) => void) {
		this.buttons.length = 0
		const layout = SHEET_LAYOUT[plan.wide]
		if (Array.isReadonlyArrayNonEmpty(this.snapshot.results)) {
			mountRow(this.resultTools(), layout.resultsTools, append)
			return
		}

		// 5 clickable hand-drawn enemy/boss portraits + Clear button
		const [fx, fy] = layout.face.at
		const z = layout.face.size / 94
		const boxHigh = 88 * z + 10 + layout.face.words * 16
		Array.forEach(KNOWN, (one, i) => {
			const left = fx + i * layout.face.pitch
			const img = document.createElement('img')
			img.alt = ''
			img.src = one.url
			img.className = 'face'
			append(position(img, [left - 7 * z, fy - 7 * z, 108 * z, 102 * z]))
			append(
				position(
					makeButton(`Spawn ${Array.join(one.words, ' ')}`, () => {
						this.flash(one.name)
						this.handlers.spawnEnemy(one.name)
					}),
					[left - 4, fy - 4, layout.face.pitch, boxHigh]
				)
			)
		})
		append(
			position(
				makeButton('Clear enemies', () => {
					this.flash('CLEAR')
					this.handlers.clearEnemies()
				}),
				[fx + KNOWN.length * layout.face.pitch - 4, fy - 4, layout.face.pitch, boxHigh]
			)
		)

		// 3 sky sliders (Hour / Rain / Fog) using shared makeSlider
		const [hourRect, rainRect, fogRect] = layout.sliders
		append(
			makeSlider({
				endInset: 6,
				inset: 32,
				label: 'Hour',
				onChange: value => this.handlers.setHour(value),
				rect: hourRect,
				snaps: [0, 0.5, 1],
				value: this.snapshot.hour
			})
		)
		append(
			makeSlider({
				endInset: 6,
				inset: 32,
				label: 'Rain',
				onChange: value => this.handlers.setRain(value),
				rect: rainRect,
				snaps: [0, 1],
				value: this.snapshot.rain
			})
		)
		append(
			makeSlider({
				endInset: 6,
				inset: 32,
				label: 'Fog',
				onChange: value => this.handlers.setFog(value),
				rect: fogRect,
				snaps: [0, 1],
				value: this.snapshot.fog
			})
		)

		// Tool rows (AI stance, Undying/Heal, Collisions, Dev map, Teleport, Quick/Full Benchmark)
		Array.forEach(this.toolRows(), (cells, idx) => {
			const rect = layout.rows[idx]
			if (Predicate.isNotUndefined(rect)) {
				mountRow(cells, rect, node => {
					if (node instanceof HTMLButtonElement) this.buttons[this.buttons.length] = node
					append(node)
				})
			}
		})
	}

	draw(pen: Pen, plan: Plan) {
		const layout = SHEET_LAYOUT[plan.wide]
		if (Array.isReadonlyArrayNonEmpty(this.snapshot.results)) {
			this.drawResults(pen, plan)
			return
		}
		this.drawFaces(pen, plan)
		if (layout.rule > 0) {
			pen.line(
				[
					plan.tabBar.from + 6,
					Number.increment(layout.rule),
					plan.wide * 0.5,
					Number.decrement(layout.rule),
					plan.tabBar.to - 6,
					layout.rule
				],
				2.2,
				INK,
				0.09
			)
		}
		this.drawSliders(pen, plan)
		const rows = this.toolRows()
		Array.forEach(Array.flatten(rows), (cell, i) => {
			const btn = this.buttons[i]
			Option.map(cell.on, active => {
				if (Predicate.isNotUndefined(btn)) btn.ariaPressed = active ? 'true' : 'false'
			})
		})
		Array.forEach(rows, (cells, idx) => {
			const rect = layout.rows[idx]
			if (Predicate.isNotUndefined(rect)) this.drawRow(pen, cells, rect, layout.unit)
		})
	}

	private drawFaces(pen: Pen, plan: Plan) {
		const face = SHEET_LAYOUT[plan.wide].face
		const [fx, fy] = face.at
		const high = (88 * face.size) / 94
		const s = this.snapshot
		const by = fy + high
		Array.forEach(KNOWN, (one, i) => {
			const left = fx + i * face.pitch
			const right = left + face.size
			titled(pen, one.words, {x: left + face.size / 2, y: by + 6}, {colour: INK, unit: face.words})
			const badgeY = by - 11
			if (s.foeCount < ENEMIES) {
				torn(pen, [right - 12, badgeY, 17, 17], WHITE)
				pen.line([right - 3.5, badgeY + 2.5, right - 3.5, badgeY + 14.5], 2.6, RED)
				pen.line([right - 9.5, badgeY + 8.5, right + 2.5, badgeY + 8], 2.6, RED)
			}
			const count = s.foeCounts[one.name] ?? 0
			if (count > 0) {
				torn(pen, [left - 4, badgeY, 9 + count * 5.5, 17], RED)
				forRange(0, count, n => {
					pen.line([left + 2 + n * 5.5, badgeY + 3, left + 0.5 + n * 5.5, badgeY + 14], 2.5, WHITE)
				})
			}
		})
		// Clear tile beside the 5 portraits
		const left = fx + KNOWN.length * face.pitch
		const right = left + face.size
		const low = fy + high
		const hasFoes = s.foeCount > 0
		const colour = hasFoes ? INK : GREY
		const arrow = hasFoes ? RED : GREY
		const [tip, middle] = [left + face.size * 0.68, fy + high * 0.49]
		torn(pen, [left, fy, face.size, high], WHITE)
		pen.line([left, fy, right, Number.increment(fy)], 2.2, colour, 0.12)
		pen.line([right, fy, Number.decrement(right), low], 2.2, colour, 0.12)
		pen.line([right, low, left, Number.decrement(low)], 2.2, colour, 0.12)
		pen.line([Number.increment(left), low, left, fy], 2.2, colour, 0.12)
		pen.line([left + face.size * 0.17, fy + high * 0.5, tip, middle], 4.2, arrow)
		pen.line([tip - 9, middle - high * 0.24, tip, middle, tip - 8, middle + high * 0.26], 4.2, arrow)
		pen.line([right - 7, fy + high * 0.16, right - 7, fy + high * 0.84], 2.4, colour)
		titled(
			pen,
			hasFoes ? ['CLEAR', `${s.foeCount}`] : ['CLEAR'],
			{x: left + face.size / 2, y: low + 6},
			{colour, unit: face.words}
		)
	}

	private drawSliders(pen: Pen, plan: Plan) {
		const [hourRect, rainRect, fogRect] = SHEET_LAYOUT[plan.wide].sliders
		const unit = plan.wide === 585 ? 1.45 : 1.15
		const items: readonly {
			readonly kind: typeof SkyKind.Type
			readonly rect: Rect
			readonly value: number
			readonly word: string
		}[] = [
			{kind: 'hour', rect: hourRect, value: this.snapshot.hour, word: 'HOUR'},
			{kind: 'rain', rect: rainRect, value: this.snapshot.rain, word: 'RAIN'},
			{kind: 'fog', rect: fogRect, value: this.snapshot.fog, word: 'FOG'}
		]
		for (const item of items) {
			const [x, y, w, h] = item.rect
			const track = sliderTrack(w, 32, 6)
			const from = x + track.from
			const to = x + track.to
			const mid = y + h - 12
			const iconName: typeof Sign.Type = item.kind === 'hour' ? hourSign(item.value) : item.kind
			sign(pen, iconName, {x: Number.increment(x), y: y + (h - 24) / 2}, 0.68)
			pen.write(item.word, from, y + 6, {colour: INK, unit, width: 1.18})
			pen.line([from, mid, (from + to) / 2, mid + 1.2, to, Number.decrement(mid)], 1.8, GREY, 0.12)
			if (item.kind === 'hour') drawDiamond(pen, item.rect, item.value)
			else drawCompactStroke(pen, item.rect, item.value)
		}
	}

	private drawRow(pen: Pen, cells: readonly ToolCell[], rect: Rect, unit: number) {
		const wide = rect[2] / cells.length
		const size = larger(14, rect[3] - 6 * unit - 16)
		const foot = rect[1] + rect[3] - 2
		const now = performance.now()
		Array.forEach(cells, (cell, i) => {
			const middle = rect[0] + (i + 0.5) * wide
			icon(pen, cell.icon, {x: middle - size / 2, y: rect[1] + 2}, {ink: INK, paper: BONE, size})
			const fit = smaller(unit, (wide - 6) / textWidth(cell.word, 1))
			centred(pen, cell.word, {x: middle, y: rect[1] + size + 7}, {colour: INK, unit: fit})
			if (Option.contains(cell.on, true) || (this.litName === cell.word && now < this.litUntil)) {
				const half = smaller(wide / 2 - 4, textWidth(cell.word, unit) / 2 + 3)
				pen.line([middle - half, foot, middle, foot - 1.5, middle + half, foot], 3.2, RED)
			}
		})
	}

	private drawResults(pen: Pen, plan: Plan) {
		const layout = SHEET_LAYOUT[plan.wide]
		const rowsPerCol = Math.ceil(this.snapshot.results.length / layout.results.across)
		const maxHeight = layout.resultsTools[1] - layout.results.at[1] - 20
		const rowPitch = smaller(layout.results.pitch[1], maxHeight / Number.increment(rowsPerCol))
		const unit = smaller(layout.results.unit, rowPitch / 11.5)
		const headUnit = unit * 0.78

		Array.forEach(this.snapshot.results, (result, i) => {
			const rowIdx = i % rowsPerCol
			drawResultRow(pen, result, layout.results, {
				headUnit,
				rowIdx,
				unit,
				x: layout.results.at[0] + Math.floor(i / rowsPerCol) * layout.results.pitch[0],
				y: layout.results.at[1] + Number.increment(rowIdx) * rowPitch
			})
		})

		// Complete 5-pass GPU breakdown footer for ALL (shadow, probes, reflection, main, post).
		Option.map(Array.last(this.snapshot.results), summary => {
			centred(
				pen,
				`PASSES  SHAD ${metricText(summary.passes.shadow)}  PROB ${metricText(summary.passes.probes)}  REFL ${metricText(summary.passes.reflection)}  MAIN ${metricText(summary.passes.main)}  POST ${metricText(summary.passes.post)}`,
				{x: plan.wide / 2, y: layout.resultsTools[1] - 12},
				{colour: GPU, unit: smaller(headUnit, 0.92)}
			)
		})

		this.drawRow(pen, this.resultTools(), layout.resultsTools, layout.unit)
	}
}
