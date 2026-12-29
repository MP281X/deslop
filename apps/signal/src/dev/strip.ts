// Compact, persistent Gateway-admin dev overlay inside the live shared world and Dev map.
// Mounted ONLY when the server confirms admin status. Never pauses or resets state on fold/unfold.
import {Array, Function, Number, Option, Predicate} from 'effect'

import {ARENA_PLACES} from './arena.ts'
import type {Result} from './bench.ts'
import {PLACES} from './places.ts'

import type {Edges} from '#hands/glass.ts'
import {makeButton, makeSlider, makeTabButton, screenKind} from '#menu/controls.ts'
import {ENEMY_KINDS} from '#rules/body.ts'
import type {KindName} from '#rules/body.ts'
import {smaller} from '#rules/math.ts'
import type {Manner} from '#rules/mind.ts'

const BUDGET = 1000 / 120

const KIND_LABELS: Readonly<Record<typeof KindName.Type, string>> = {
	caged: 'Caged',
	doorman: 'Doorman',
	first: 'First',
	half: 'Half',
	hero: 'Hero',
	torn: 'Torn'
}

function sliderField(title: string, readout: HTMLSpanElement, input: HTMLInputElement) {
	const wrap = document.createElement('label')
	wrap.className = 'admin-slider'
	const top = document.createElement('span')
	top.className = 'admin-slider-head'
	const name = document.createElement('span')
	name.textContent = title
	top.append(name, readout)
	wrap.append(top, input)
	return wrap
}

function hourLabel(value: number) {
	if (value < 0.33) return 'Day'
	if (value < 0.75) return 'Dusk'
	return 'Night'
}

function shareText(value: number) {
	return `${Number.round(value * 100, 0)} / 100`
}

function metricCell(value: number) {
	return value < 0 ? '-' : value.toFixed(1)
}

export type AdminSnapshot = {
	readonly benchProgress: Option.Option<number>
	readonly devMap: boolean
	readonly foeCount: number
	readonly fog: number
	readonly hour: number
	readonly manner: typeof Manner.Type
	readonly rain: number
	readonly results: readonly Result[]
	readonly shapes: boolean
	readonly undying: boolean
}

export type AdminHandlers = {
	readonly clearEnemies: () => void
	readonly dismissResults: () => void
	readonly heal: () => void
	readonly runBenchmark: () => void
	readonly setFog: (value: number) => void
	readonly setHour: (value: number) => void
	readonly setNoDeath: (on: boolean) => void
	readonly setRain: (value: number) => void
	readonly setStance: (manner: typeof Manner.Type) => void
	readonly spawnEnemy: (kind: typeof KindName.Type) => void
	readonly stopBenchmark: () => void
	readonly teleport: (metres: number) => void
	readonly toggleDevMap: () => void
	readonly toggleShapes: () => void
}

export class AdminStrip {
	private readonly root = document.createElement('aside')
	private readonly pill: HTMLButtonElement
	private readonly panel = document.createElement('div')
	private readonly body = document.createElement('div')
	private readonly resultsBox = document.createElement('div')
	private readonly handlers: AdminHandlers
	private expanded = false
	private kindIndex = 0
	private placeIndex = 0
	private lastKey = ''
	private lastWidth = 0
	private lastHeight = 0

	// Controls updated in place so pointer-captured sliders never lose capture on state updates.
	private readonly devMapBtn: HTMLButtonElement
	private readonly shapesBtn: HTMLButtonElement
	private readonly benchBtn: HTMLButtonElement
	private readonly kindBtn: HTMLButtonElement
	private readonly spawnBtn: HTMLButtonElement
	private readonly clearBtn: HTMLButtonElement
	private readonly stanceBtns: Readonly<Record<typeof Manner.Type, HTMLButtonElement>>
	private readonly noDeathBtn: HTMLButtonElement
	private readonly healBtn: HTMLButtonElement
	private readonly placeBtn: HTMLButtonElement
	private readonly goBtn: HTMLButtonElement
	private readonly hourSlider: HTMLInputElement
	private readonly rainSlider: HTMLInputElement
	private readonly fogSlider: HTMLInputElement
	private readonly hourValue = document.createElement('span')
	private readonly rainValue = document.createElement('span')
	private readonly fogValue = document.createElement('span')
	private readonly benchFill = document.createElement('span')
	private readonly pillLabel = document.createElement('span')
	private snapshot: AdminSnapshot

	constructor(initial: AdminSnapshot, handlers: AdminHandlers) {
		this.snapshot = initial
		this.handlers = handlers

		this.root.id = 'admin-strip'
		this.root.ariaLabel = 'Admin dev controls'

		this.pill = makeButton('Toggle admin dev controls', () => {
			if (Option.isSome(this.snapshot.benchProgress)) {
				this.handlers.stopBenchmark()
				return
			}
			this.expanded = !this.expanded
			this.sync()
		})
		this.pill.className = 'admin-pill'
		this.benchFill.className = 'admin-bench-fill'
		this.pill.append(this.benchFill, this.pillLabel)

		this.panel.className = 'admin-panel'
		this.panel.hidden = true

		// Header: mode + overlays + bench + fold
		const header = document.createElement('div')
		header.className = 'admin-row admin-head'
		this.devMapBtn = makeButton('Dev map', () => {
			this.placeIndex = 0
			this.handlers.toggleDevMap()
		})
		this.devMapBtn.textContent = 'Dev map'
		this.shapesBtn = makeButton('Collision shapes', () => {
			this.handlers.toggleShapes()
		})
		this.shapesBtn.textContent = 'Shapes'
		this.benchBtn = makeButton('Run benchmark', () => {
			if (Option.isSome(this.snapshot.benchProgress)) {
				this.handlers.stopBenchmark()
			} else {
				this.expanded = false
				this.handlers.runBenchmark()
			}
		})
		this.benchBtn.textContent = 'Bench'
		const foldBtn = makeButton('Fold dev strip', () => {
			this.expanded = false
			this.sync()
		})
		foldBtn.className = 'admin-fold'
		foldBtn.textContent = '×'
		header.append(this.devMapBtn, this.shapesBtn, this.benchBtn, foldBtn)

		// Row 1: Spawn enemy (kind picker) + AI stance (still / guard / fight)
		const combat = document.createElement('div')
		combat.className = 'admin-row'
		this.kindBtn = makeButton('Enemy kind', () => {
			this.kindIndex = Number.increment(this.kindIndex) % ENEMY_KINDS.length
			this.sync()
		})
		this.spawnBtn = makeButton('Spawn enemy', () => {
			const kind = ENEMY_KINDS[this.kindIndex]?.name ?? 'first'
			this.handlers.spawnEnemy(kind)
		})
		this.spawnBtn.textContent = '+ Spawn'
		this.clearBtn = makeButton('Clear enemies', () => {
			this.handlers.clearEnemies()
		})
		this.clearBtn.textContent = 'Clear'
		const stanceGroup = document.createElement('div')
		stanceGroup.className = 'admin-seg'
		this.stanceBtns = {
			fight: makeTabButton('AI Fight', {active: initial.manner === 'fight'}, () => this.handlers.setStance('fight')),
			guard: makeTabButton('AI Guard', {active: initial.manner === 'guard'}, () => this.handlers.setStance('guard')),
			still: makeTabButton('AI Still', {active: initial.manner === 'still'}, () => this.handlers.setStance('still'))
		}
		this.stanceBtns.still.textContent = 'Still'
		this.stanceBtns.guard.textContent = 'Guard'
		this.stanceBtns.fight.textContent = 'Fight'
		stanceGroup.append(this.stanceBtns.still, this.stanceBtns.guard, this.stanceBtns.fight)
		combat.append(this.kindBtn, this.spawnBtn, this.clearBtn, stanceGroup)

		// Row 2: Undying + Heal + Teleport place
		const tools = document.createElement('div')
		tools.className = 'admin-row'
		this.noDeathBtn = makeButton('Undying', () => {
			this.handlers.setNoDeath(!this.snapshot.undying)
		})
		this.noDeathBtn.textContent = 'Undying'
		this.healBtn = makeButton('Heal', () => {
			this.handlers.heal()
		})
		this.healBtn.textContent = 'Heal'
		this.placeBtn = makeButton('Teleport place', () => {
			this.placeIndex = Number.increment(this.placeIndex) % this.places.length
			this.sync()
		})
		this.goBtn = makeButton('Teleport', () => {
			if (this.snapshot.devMap) {
				this.handlers.teleport(this.placeIndex)
			} else {
				const place = PLACES[this.placeIndex] ?? PLACES[0]
				this.handlers.teleport(place.metres)
			}
		})
		this.goBtn.textContent = 'Go'
		tools.append(this.noDeathBtn, this.healBtn, this.placeBtn, this.goBtn)

		// Row 3: Hour / Rain / Fog sliders (using shared makeSlider from menu/controls.ts)
		const sliders = document.createElement('div')
		sliders.className = 'admin-sliders'
		this.hourSlider = makeSlider({
			label: 'Hour',
			onChange: value => {
				this.handlers.setHour(value)
			},
			snaps: [0, 0.5, 1],
			value: initial.hour
		})
		this.rainSlider = makeSlider({
			label: 'Rain',
			onChange: value => {
				this.handlers.setRain(value)
			},
			snaps: [0, 1],
			value: initial.rain
		})
		this.fogSlider = makeSlider({
			label: 'Fog',
			onChange: value => {
				this.handlers.setFog(value)
			},
			snaps: [0, 1],
			value: initial.fog
		})
		sliders.append(
			sliderField('Hour', this.hourValue, this.hourSlider),
			sliderField('Rain', this.rainValue, this.rainSlider),
			sliderField('Fog', this.fogValue, this.fogSlider)
		)

		this.body.className = 'admin-body'
		this.body.append(combat, tools, sliders)

		this.resultsBox.className = 'admin-results'
		this.resultsBox.hidden = true

		this.panel.append(header, this.body, this.resultsBox)
		this.root.append(this.pill, this.panel)

		this.root.addEventListener('keydown', event => {
			if (event instanceof KeyboardEvent && event.code !== 'Digit0' && event.code !== 'Escape') {
				event.stopPropagation()
			}
		})

		document.body.append(this.root)
		this.sync()
	}

	private get places() {
		return this.snapshot.devMap ? ARENA_PLACES : PLACES
	}

	showResults() {
		this.expanded = true
		this.sync()
	}

	update(edges: Edges, next: AdminSnapshot) {
		this.snapshot = next
		if (edges.wide > 0 && (this.lastWidth !== edges.wide || this.lastHeight !== edges.high)) {
			this.lastWidth = edges.wide
			this.lastHeight = edges.high
			this.layout(edges)
		}
		const bench = Option.match(next.benchProgress, {onNone: Function.constant(''), onSome: p => p.toFixed(2)})
		const key = `${this.expanded}|${this.kindIndex}|${this.placeIndex}|${next.devMap}|${next.shapes}|${next.manner}|${next.undying}|${next.foeCount}|${Number.round(next.hour * 100, 0)}|${Number.round(next.rain * 100, 0)}|${Number.round(next.fog * 100, 0)}|${bench}|${next.results.length}`
		if (key !== this.lastKey) {
			this.lastKey = key
			this.sync()
		}
	}

	private layout(edges: Edges) {
		const kind = screenKind(edges.wide, edges.high)
		this.root.dataset['layout'] = kind
		const top = Number.max(edges.top + 6, 8)
		// Align the panel to the right inset so it never clips on narrow folded screens;
		// .admin-pill offsets itself left of #sheet-sign via margin-right.
		this.root.style.setProperty('top', `${top}px`)
		this.root.style.setProperty('right', `${edges.right + 8}px`)
		const maxWide = Number.max(260, edges.wide - edges.left - edges.right - 16)
		const targetWide = kind === 'folded' ? smaller(344, maxWide) : smaller(376, maxWide)
		// Guarantee expanded area stays strictly below 26% of screen area even on tiny viewports.
		const areaBudget = edges.wide * edges.high * 0.255
		const scale = smaller(1, Math.sqrt(areaBudget / Number.max(1, targetWide * 162)))
		this.panel.style.setProperty('width', `${targetWide}px`)
		this.panel.style.setProperty('transform', scale < 0.99 ? `scale(${scale})` : '')
	}

	private sync() {
		const measuring = Option.isSome(this.snapshot.benchProgress)
		this.syncPill({measuring})
		this.panel.hidden = !this.expanded || measuring
		if (this.panel.hidden) return
		this.syncControls({measuring})
	}

	private syncPill(state: {readonly measuring: boolean}) {
		const s = this.snapshot
		this.pill.ariaExpanded = this.expanded ? 'true' : 'false'
		this.pill.dataset['active'] = s.devMap || s.shapes || state.measuring ? 'true' : 'false'
		Option.match(s.benchProgress, {
			onNone: () => {
				this.benchFill.style.setProperty('transform', 'scaleX(0)')
				this.pillLabel.textContent = s.devMap ? 'DEV · MAP' : 'DEV'
			},
			onSome: progress => {
				const ratio = Number.round(progress * 100, 0)
				this.benchFill.style.setProperty('transform', `scaleX(${progress})`)
				this.pillLabel.textContent = `BENCH ${ratio}`
			}
		})
	}

	private syncControls(state: {readonly measuring: boolean}) {
		const s = this.snapshot
		this.devMapBtn.ariaPressed = s.devMap ? 'true' : 'false'
		this.shapesBtn.ariaPressed = s.shapes ? 'true' : 'false'
		this.noDeathBtn.ariaPressed = s.undying ? 'true' : 'false'
		this.benchBtn.textContent = state.measuring ? 'Stop' : 'Bench'

		const kind = ENEMY_KINDS[this.kindIndex]?.name ?? 'first'
		this.kindBtn.textContent = KIND_LABELS[kind]
		this.clearBtn.hidden = s.foeCount === 0
		this.clearBtn.textContent = `Clear (${s.foeCount})`

		for (const stance of ['still', 'guard', 'fight'] as const) {
			this.stanceBtns[stance].ariaCurrent = s.manner === stance ? 'true' : 'false'
		}

		const place = this.places[this.placeIndex % this.places.length] ?? this.places[0]
		this.placeBtn.textContent = Predicate.isNotUndefined(place) ? place.name : 'START'

		this.hourSlider.valueAsNumber = Number.round(s.hour * 100, 0)
		this.rainSlider.valueAsNumber = Number.round(s.rain * 100, 0)
		this.fogSlider.valueAsNumber = Number.round(s.fog * 100, 0)
		this.hourValue.textContent = hourLabel(s.hour)
		this.rainValue.textContent = shareText(s.rain)
		this.fogValue.textContent = shareText(s.fog)

		const hasResults = Array.isReadonlyArrayNonEmpty(s.results)
		this.body.hidden = hasResults
		this.resultsBox.hidden = !hasResults
		if (hasResults) this.renderResults(s.results)
	}

	private renderResults(results: readonly Result[]) {
		this.resultsBox.replaceChildren()
		const summary = Array.last(results)
		const list = document.createElement('div')
		list.className = 'admin-results-grid'
		for (const row of Array.takeRight(results, 6)) {
			const item = document.createElement('div')
			item.className = 'admin-result-row'
			const fps = Number.min(row.goal, 1000 / Number.max(0.1, row.middle)).toFixed(0)
			item.dataset['slow'] = row.work > BUDGET || row.graphics > BUDGET ? 'true' : 'false'
			item.textContent = `${row.name}  ${fps}  CPU ${metricCell(row.work)}  GPU ${metricCell(row.graphics)}`
			list.append(item)
		}
		const actions = document.createElement('div')
		actions.className = 'admin-row'
		const againBtn = makeButton('Run benchmark again', () => {
			this.expanded = false
			this.handlers.runBenchmark()
		})
		againBtn.textContent = 'Again'
		const doneBtn = makeButton('Close results', () => {
			this.handlers.dismissResults()
		})
		doneBtn.textContent = Option.isSome(summary) ? 'Done' : 'Close'
		actions.append(againBtn, doneBtn)
		this.resultsBox.append(list, actions)
	}

	remove() {
		this.root.remove()
	}
}
