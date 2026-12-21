import {Array, Effect, Number, Option, Predicate, Schema, String} from 'effect'

import {Component, Mount} from 'effect/ui'
import type {Renderer, View} from 'effect/ui'
import {Html, HtmlHydrate, HtmlServer} from 'effect/ui/html'
import type {BrowserHost} from 'effect/ui/html'

import {Icon} from './icon.ts'
import type {LogoName} from './icon.ts'
import {mountPublicWeb} from './page.ts'
import type {WebVocabulary} from './page.ts'

import {countFormat} from '#src/shared/format.ts'
import type {SymbolName} from '#src/shared/model.ts'

// Portfolio's public profile and printable CV: documents visitors read outside the house apps, laid out by portfolio.css and portfolio-cv.css. Each part names what it is; the app gives it the words.

// A link out of the page opens in a new tab; mail, phone and the CV open in place.
function outward(href: string) {
	return String.startsWith(href, 'https://') ? {rel: 'noopener noreferrer', target: '_blank'} : {}
}

// A public page as the server draws it once, to read and print before any script arrives: its markup, and its state as JSON a script element can hold.
export function drawPublicWeb<Name extends string, Props, Model, Msg, Events, R, V extends View.Elements, RP = never>(
	app: (
		elements: WebVocabulary
	) => Component.Members<Name, Props, Model, Msg, Events, R, V, unknown> & BrowserHost.HtmlRoot<V>,
	props: Component.PropsInput<Props, never, RP>
) {
	return Effect.map(HtmlServer.renderToHtml(app(Html.vocabulary), props, {static: true}), page => ({
		html: page.html,
		state: HtmlServer.serializeState(page.state)
	}))
}

// Shows a public page in `root`: with the state the server drew it with, takes over what stands there and keeps its scroll, selection and focus; otherwise replaces it.
export function showPublicWeb<Name extends string, Props, Model, Msg, Events, R, V extends View.Elements, RP = never>(
	app: (
		elements: WebVocabulary
	) => Component.Members<Name, Props, Model, Msg, Events, R, V, unknown> & BrowserHost.HtmlRoot<V>,
	props: Component.PropsInput<Props, never, RP>,
	root: HTMLElement,
	served: Option.Option<Renderer.State>
) {
	return Option.match(served, {
		onNone: () => {
			root.replaceChildren()
			return mountPublicWeb(app, props, root)
		},
		onSome: state => HtmlHydrate.hydrate(app(Html.vocabulary), props, root, state)
	})
}

// The page under the profile: its column, then the visitors' cursors over it and the footer.
export function ProfilePage<M>(h: Html.H<M>) {
	return h.main.id('portfolio-page').class('portfolio-page').attrs({'aria-label': 'Portfolio', tabindex: '0'})
}

// The reading column every section of the profile stands in.
export function ProfileColumn<M>(h: Html.H<M>) {
	return h.div.class('portfolio-column')
}

// One way to reach the person, or their CV, from the head of the profile.
export type ProfileActionOptions = {
	readonly href: string
	readonly label: string
	readonly symbol: SymbolName | LogoName
}

// The profile's head: the name as the page's one first-level heading, the role, the summary, the place, then each way to reach the person once.
export function ProfileHead<M>(
	h: Html.H<M>,
	options: {
		readonly actions: readonly ProfileActionOptions[]
		readonly actionsLabel: string
		readonly location: string
		readonly name: string
		readonly role: string
		readonly section: string
		readonly summary: string
	}
) {
	return h.header.attr('data-section', options.section).children(
		h.h1.children(options.name),
		h.p.class('portfolio-title').children(options.role),
		h.p.children(options.summary),
		h.p.children(options.location),
		h.nav
			.class('portfolio-quick')
			.attr('aria-label', options.actionsLabel)
			.children(
				Array.map(options.actions, action =>
					h.a
						.key(action.label)
						.attrs({href: action.href, ...outward(action.href)})
						.children(Icon(h, action.symbol), action.label)
				)
			)
	)
}

// A section of the profile under its visible second-level heading; `name` tells the visit's reading time which one it is.
export function ProfileSection<M>(
	h: Html.H<M>,
	options: {readonly body: View.Input<M>; readonly name: string; readonly title: string}
) {
	const heading = `portfolio-${options.name}`
	return h.section
		.key(options.name)
		.attrs({'aria-labelledby': heading, 'data-section': options.name})
		.children(h.h2.id(heading).children(options.title), options.body)
}

// What an entry of the profile is, which its look follows.
export type EntryKind = typeof EntryKind.Type
export const EntryKind = Schema.Literals(['job', 'project'])

// A job or a project, always whole: its name and line as one third-level heading, then what it holds.
export function ProfileEntry<M>(
	h: Html.H<M>,
	options: {readonly body: View.Input<M>; readonly kind: EntryKind; readonly line: string; readonly name: string}
) {
	return h.article
		.key(options.name)
		.class(`portfolio-${options.kind}`)
		.children(h.h3.children(options.name, ' ', h.span.children(options.line)), h.div.children(options.body))
}

// A period or a stack, in the quiet mono line under an entry's heading.
export function ProfileMeta<M>(h: Html.H<M>, text: string) {
	return h.p.class('portfolio-period').children(text)
}

export function ProfileText<M>(h: Html.H<M>, text: string) {
	return h.p.children(text)
}

// What was done in a job, one line each.
export function ProfileHighlights<M>(h: Html.H<M>, lines: readonly string[]) {
	return h.ul.children(Array.map(lines, line => h.li.key(line).children(line)))
}

// A project's source, opening outside the page; `name` tells assistive technology whose source it is when several share the label.
export function ProfileSource<M>(
	h: Html.H<M>,
	options: {readonly href: string; readonly label: string; readonly name: string}
) {
	return h.a
		.class('portfolio-source')
		.attrs({'aria-label': `${options.label}: ${options.name}`, href: options.href, ...outward(options.href)})
		.children(Icon(h, 'github'), options.label, Icon(h, 'arrow.up.right'))
}

// One area of skills: its symbol and name, then the skills.
export function ProfileSkill<M>(
	h: Html.H<M>,
	options: {readonly area: string; readonly items: string; readonly symbol: SymbolName}
) {
	return h.div
		.key(options.area)
		.class('portfolio-skill')
		.children(h.h3.children(Icon(h, options.symbol), options.area), h.p.children(options.items))
}

// A study: the degree and its school over the years.
export function ProfileStudy<M>(
	h: Html.H<M>,
	options: {readonly details: string; readonly period: string; readonly title: string}
) {
	return h.div
		.key(options.title)
		.class('portfolio-education')
		.children(
			h.h3.children(options.title, ' ', h.span.children(options.details)),
			h.span.class('portfolio-period').children(options.period)
		)
}

// Each language and its level, on one line that wraps.
export function ProfileLanguages<M>(
	h: Html.H<M>,
	languages: readonly {readonly language: string; readonly level: string}[]
) {
	return h.ul
		.class('portfolio-languages')
		.children(
			Array.map(languages, entry =>
				h.li.key(entry.language).children(h.span.children(entry.language), h.span.children(entry.level))
			)
		)
}

// Position the arrow in the input event itself. Until a pointer arrives the browser keeps its native cursor.
const Pointer = Mount.make('Portfolio/Pointer', {}, (arrow: HTMLElement) =>
	Effect.as(
		Effect.scoped(
			Effect.gen(function* () {
				const page = arrow.closest('main')
				if (Predicate.isNull(page)) return
				const options = {signal: yield* Effect.abortSignal}
				function hide() {
					arrow.removeAttribute('data-pointing')
					arrow.style.removeProperty('--pointer-x')
					arrow.style.removeProperty('--pointer-y')
				}
				function follow(event: PointerEvent) {
					if (event.pointerType === 'touch') {
						hide()
						return
					}
					arrow.style.setProperty('--pointer-x', `${event.clientX}px`)
					arrow.style.setProperty('--pointer-y', `${event.clientY}px`)
					arrow.toggleAttribute('data-left', event.clientX > innerWidth - 14)
					arrow.toggleAttribute('data-up', event.clientY > innerHeight - 14)
					arrow.toggleAttribute('data-pointing', true)
				}
				page.addEventListener('pointermove', follow, options)
				page.addEventListener('pointerdown', follow, options)
				page.addEventListener('pointerleave', hide, options)
				page.addEventListener('pointercancel', hide, options)
				addEventListener('blur', hide, options)
				addEventListener('resize', hide, options)
				return yield* Effect.never
			})
		),
		Component.noop
	)
)

export function PresenceStage<M>(h: Html.H<M>) {
	return h.div.class('portfolio-stage').attr('aria-hidden', 'true')
}

export function CursorTrails<M>(
	h: Html.H<M>,
	cells: readonly {readonly color: string; readonly key: string; readonly x: number; readonly y: number}[]
) {
	return h
		.el('svg')
		.attrs({class: 'portfolio-trails', 'shape-rendering': 'crispEdges'})
		.children(
			Array.map(cells, cell =>
				h
					.el('rect')
					.key(cell.key)
					.attrs({fill: cell.color, height: '24', width: '24', x: `${cell.x}`, y: `${cell.y}`})
			)
		)
}

// A visitor's name, after GitHub's mark where they signed in with it; the mark says so to VoiceOver.
export function VisitorName<M>(h: Html.H<M>, person: {readonly github: boolean; readonly name: string}) {
	return h.span
		.class('portfolio-name')
		.children(
			person.github && h.span.attrs({'aria-label': 'GitHub', role: 'img'}).children(Icon(h, 'github', 14)),
			person.name
		)
}

// A visitor's arrow in their colour.
function VisitorArrow<M>(h: Html.H<M>) {
	return h.span.class('portfolio-arrow').children(Icon(h, 'cursorarrow'))
}

export function OwnCursor<M>(h: Html.H<M>, color: string) {
	return h.div
		.key('own')
		.class('portfolio-cursor', 'own')
		.onMount(Pointer({}))
		.style({'--cursor-color': color})
		.children(VisitorArrow(h))
}

// Only other cursors carry labels, and only outside the reading column.
export function VisitorCursor<M>(
	h: Html.H<M>,
	cursor: {
		readonly color: string
		readonly flipped: boolean
		readonly github: boolean
		readonly id: string
		readonly labelled: boolean
		readonly name: string
		readonly upward: boolean
		readonly x: number
		readonly y: number
	}
) {
	return h.div
		.key(cursor.id)
		.class('portfolio-cursor', cursor.flipped && 'flipped', cursor.upward && 'upward')
		.style({'--cursor-color': cursor.color, '--cursor-transform': `translate3d(${cursor.x}px, ${cursor.y}px, 0)`})
		.children(VisitorArrow(h), cursor.labelled && VisitorName(h, cursor))
}

// The side of the reading column a recent commit's trail stands on.
export type CommitSide = typeof CommitSide.Type
export const CommitSide = Schema.Literals(['start', 'end'])

// Where a recent commit's trail stands: beside the reading column at its start or end, how far down the window as a fraction, its first cell past the edge, and its cells.
export type CommitPlace = {
	readonly cells: number
	readonly from: number
	readonly side: CommitSide
	readonly top: number
}

// The newest commits as still trails on the grid beside the column, each inked by `strength` towards its head, where a visitor's own label says what changed and how long ago.
export function CommitTrails<M>(
	h: Html.H<M>,
	options: {
		readonly label: string
		readonly trails: readonly {readonly name: string; readonly place: CommitPlace; readonly strength: number}[]
	}
) {
	return h.ul
		.class('portfolio-commits')
		.attr('aria-label', options.label)
		.children(
			Array.map(options.trails, trail =>
				h.li
					.key(`${trail.place.side}-${trail.place.top}`)
					.class('portfolio-commit', trail.place.side)
					.style({'--from': `${trail.place.from}`, '--strength': `${trail.strength}`, '--top': `${trail.place.top}`})
					.children(
						Array.makeBy(trail.place.cells, cell =>
							h.i.key(`${cell}`).style({'--step': `${cell / Number.max(1, Number.decrement(trail.place.cells))}`})
						),
						VisitorName(h, {github: false, name: trail.name})
					)
			)
		)
}

// How the list of who is looking stands: closed, peeked at by hover or focus, or pinned open by a press.
export type RosterMode = typeof RosterMode.Type
export const RosterMode = Schema.Literals(['closed', 'peek', 'pinned'])

// Hover and keyboard focus preview the list of who is looking; a press keeps it open while the pointer moves away; Escape or a press outside closes it.
const Roster = Mount.make('Portfolio/Roster', {}, (root: HTMLElement) =>
	Effect.as(
		Effect.scoped(
			Effect.gen(function* () {
				const button = root.querySelector('button')
				const list = root.querySelector('ul')
				if (Predicate.isNull(button) || Predicate.isNull(list)) return
				const options = {signal: yield* Effect.abortSignal}
				function reveal(mode: RosterMode) {
					root.toggleAttribute('data-pinned', mode === 'pinned')
					button?.setAttribute('aria-expanded', mode === 'closed' ? 'false' : 'true')
					list?.toggleAttribute('hidden', mode === 'closed')
				}
				root.addEventListener(
					'pointerenter',
					event => {
						if (event.pointerType === 'mouse' && !root.hasAttribute('data-pinned')) reveal('peek')
					},
					options
				)
				root.addEventListener(
					'pointerleave',
					event => {
						if (event.pointerType === 'mouse' && !root.hasAttribute('data-pinned') && !root.matches(':focus-within')) {
							reveal('closed')
						}
					},
					options
				)
				button.addEventListener(
					'focus',
					() => {
						if (button.matches(':focus-visible')) reveal('peek')
					},
					options
				)
				button.addEventListener(
					'click',
					() => {
						reveal(root.hasAttribute('data-pinned') ? 'closed' : 'pinned')
					},
					options
				)
				root.addEventListener(
					'focusout',
					event => {
						if (!(event.relatedTarget instanceof Node && root.contains(event.relatedTarget))) reveal('closed')
					},
					options
				)
				root.ownerDocument.addEventListener(
					'pointerdown',
					event => {
						if (event.target instanceof Node && !root.contains(event.target)) reveal('closed')
					},
					options
				)
				root.ownerDocument.addEventListener(
					'keydown',
					event => {
						if (event.key === 'Escape') {
							if (list.contains(root.ownerDocument.activeElement)) button.focus()
							reveal('closed')
						}
					},
					options
				)
				return yield* Effect.never
			})
		),
		Component.noop
	)
)

// Who is looking now, the owner never among them: the count, which opens the list of their names.
export type Looking = {
	readonly color: string
	readonly people: readonly {
		readonly color: string
		readonly github: boolean
		readonly id: string
		readonly name: string
	}[]
}

// The page's foot: the legal line at its start, where it never moves, and who is looking at its end once the room answers.
export function ProfileFooter<M>(
	h: Html.H<M>,
	options: {
		readonly legal: {readonly name: string; readonly rest: string; readonly year: number}
		readonly looking: Option.Option<Looking>
	}
) {
	return h.footer.children(
		h.div.children(
			h.span
				.class('portfolio-legal')
				.children(`© ${options.legal.year}`, h.span.children(` ${options.legal.name}`), ` · ${options.legal.rest}`),
			Option.getOrUndefined(
				Option.map(options.looking, looking =>
					h.div
						.class('portfolio-presence')
						.onMount(Roster({}))
						.children(
							h.button
								.attrs({'aria-controls': 'portfolio-roster', 'aria-expanded': 'false', type: 'button'})
								.style({'--identity-color': looking.color})
								.children(h.span.children(countFormat.format(looking.people.length)), ' looking'),
							h.ul
								.id('portfolio-roster')
								.attrs({'aria-label': 'Looking now', hidden: '', tabindex: '0'})
								.children(
									Array.map(looking.people, person =>
										h.li
											.key(person.id)
											.style({'--cursor-color': person.color})
											.children(VisitorArrow(h), VisitorName(h, person))
									)
								)
						)
				)
			)
		)
	)
}

// The printable CV: its bar on screen, then the A4 page.
export function CvPage<M>(h: Html.H<M>) {
	return h.main.class('portfolio-cv').attrs({tabindex: '0'})
}

// The CV as the profile prints it: the same sheet, on paper only.
export function CvPrint<M>(h: Html.H<M>) {
	return h.div.class('portfolio-print')
}

// The CV's bar on screen: back to the profile, and Print, which also saves a PDF. The button's own markup prints, so it works from the first paint and without the app's code.
export function CvBar<M>(h: Html.H<M>, options: {readonly back: string; readonly home: string}) {
	return h.header.class('portfolio-cv-bar').children(
		// The whole bar's height is the link's target.
		h.a.attr('href', options.home).children(`← ${options.back}`),
		h.button
			.attrs({'aria-label': 'Print or save as PDF', onclick: 'print()', type: 'button'})
			.children(Icon(h, 'printer'), 'Print')
	)
}

// The A4 sheet, in English for the readers that parse it.
export function CvSheet<M>(h: Html.H<M>) {
	return h.article.attr('lang', 'en')
}

// The sheet's head: its grid drawn as lines, so PDF viewers cannot drop background tiles, the name, then the role and summary beside the address.
export function CvHead<M>(
	h: Html.H<M>,
	options: {
		readonly address: View.Input<M>
		readonly firstName: string
		readonly lastName: string
		readonly role: string
		readonly summary: string
	}
) {
	return h.header.children(
		h
			.el('svg')
			.attrs({'aria-hidden': 'true', class: 'cv-grid'})
			.children(
				Array.makeBy(31, column =>
					h
						.el('line')
						.key(`column-${column}`)
						.attrs({
							stroke: 'currentColor',
							x1: `${column * 26 + 0.5}`,
							x2: `${column * 26 + 0.5}`,
							y1: '0',
							y2: '100%'
						})
				),
				Array.makeBy(11, line =>
					h
						.el('line')
						.key(`row-${line}`)
						.attrs({stroke: 'currentColor', x1: '0', x2: '100%', y1: `${line * 26 + 0.5}`, y2: `${line * 26 + 0.5}`})
				)
			),
		h.h1.children(`${options.firstName} `, h.span.children(options.lastName)),
		h.div
			.class('cv-intro')
			.children(
				h.div.children(h.p.class('cv-role').children(options.role), h.p.children(options.summary)),
				h.address.children(options.address)
			)
	)
}

// A link the CV prints as its text.
export function CvLink<M>(h: Html.H<M>, target: {readonly href: string; readonly value: string}) {
	return h.a.attr('href', target.href).children(target.value)
}

// A figure the CV sets in tabular digits, such as a phone number or a period.
export function CvNumber<M>(h: Html.H<M>, value: View.Input<M>) {
	return h.span.class('cv-number').children(value)
}

// The address block's line break.
export function CvBreak<M>(h: Html.H<M>) {
	return h.br
}

// A section of the sheet under its heading.
export function CvSection<M>(h: Html.H<M>, title: string, body: View.Input<M>) {
	return h.section.children(h.h2.children(title), body)
}

// Each area of skills and its skills.
export function CvSkills<M>(h: Html.H<M>, skills: readonly {readonly area: string; readonly items: string}[]) {
	return h.dl.children(
		Array.map(skills, skill =>
			h.div.key(skill.area).children(h.dt.children(`${skill.area}:`), h.dd.children(skill.items))
		)
	)
}

// Entries one under the other.
export function CvEntries<M>(h: Html.H<M>) {
	return h.div.class('cv-entries')
}

// ATS parsers read the PDF's text, not its layout: the title and details share a heading split by visible dots, never by a gap alone; the aside is a separate, right-aligned span.
export function CvEntry<M>(
	h: Html.H<M>,
	input: {
		readonly aside: View.Input<M>
		readonly body?: View.Input<M>
		readonly details: readonly string[]
		readonly period?: boolean
		readonly title: string
	}
) {
	return h.div
		.key(input.title)
		.class('cv-entry')
		.children(
			h.div.children(
				h.h3.children(
					h.strong.children(input.title),
					Array.map(input.details, detail => h.span.key(detail).children(` · ${detail}`))
				),
				h.span.class(input.period === true && 'cv-number').children(input.aside)
			),
			input.body
		)
}

export function CvBullets<M>(h: Html.H<M>, lines: readonly string[]) {
	return h.ul.children(Array.map(lines, item => h.li.key(item).children(item)))
}

export function CvText<M>(h: Html.H<M>, text: string) {
	return h.p.children(text)
}

// A labelled line, such as `Languages: Italian (Native) · English (C1)`.
export function CvLabelled<M>(h: Html.H<M>, label: string, text: string) {
	return h.p.children(h.strong.children(`${label}:`), ' ', text)
}
