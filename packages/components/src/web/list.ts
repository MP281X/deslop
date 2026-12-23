import './system.css'

import {
	Array,
	Duration,
	Equal,
	Effect,
	Function,
	MutableRef,
	Number,
	Option,
	Predicate,
	Queue,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import {Html} from 'effect/ui/html'
import {VirtualList, VirtualListScrollTarget} from 'effect/ui/kit'

import {Menu} from './controls.ts'
import {observeByFrame, scrollerOf, watch} from './layout.ts'
import {DELETE_KEY, PRESSES, menuKeyOf, swallow} from './menu.ts'
import {RowTarget, tableTracks} from './table.ts'
import type {ColumnOptions, TableRow, Target} from './table.ts'

import {countFormat} from '#src/shared/format.ts'
import {Control} from '#src/shared/model.ts'
import type {MenuItem, ToolbarOptions} from '#src/shared/model.ts'
import {OPEN_SETTLES} from '#src/shared/undo.ts'

const ROW = '[data-row-link]'
const ITEM = '[data-key]'
const HEADING = '[data-heading]'
// How long a finger rests on a row before its menu opens, and how far it may drift meanwhile.
const HOLD = '500 millis'
const GONE = ['pointerup', 'pointercancel', 'pointermove'] as const
// How near the window's edge a menu may stand.
const EDGE = 8
// How far apart two presses land and still count as one press made twice.
const NEAR = 12
// Rows drawn before the browser has measured the pane: a tall screen's worth.
const FIRST_ROWS = 32
// The keys a row answers by itself: its menu's letters, but for those that walk or jump in every app, and delete.
const ROW_KEYS = [DELETE_KEY, ...String.split('ABCDEFHILMNOPQRSTUVWXYZ', '')]

// One width in every row, since only the rows in view exist to size a column: pixels, or a share of the room left.
export type ListColumnOptions = Omit<ColumnOptions, 'width'> & {
	readonly width: `${number}px` | `minmax(0, ${number}fr)`
}

// Rows under their heading and count, and at its end what holds for all of them; without a title, the rows alone.
export type ListGroupOptions<A, M = never> = {
	// The heading says enough by itself, such as a person who has no device, so it stands without rows too.
	readonly always?: boolean | undefined
	readonly count?: number | undefined
	readonly key: string
	// What the heading offers, asked for as a row's menu is.
	readonly menu?: RowMenuOptions | undefined
	// Where the heading itself leads, such as a person's spend; the row keys then reach it too.
	readonly open?: Target<M> | undefined
	readonly rows: readonly A[]
	readonly title?: string | undefined
	readonly trailing?: View.Input<M>
}

// What a row offers beyond opening, the same items as the iPhone's touch menu.
export type RowMenuOptions = Pick<ToolbarOptions, 'choose'> & {
	readonly items: readonly MenuItem[]
	readonly label: string
}

// What was asked of a row: its menu, where it was asked to open, or the item one of its keys names.
type AskOptions = {readonly act: (menu: HTMLElement) => unknown; readonly row: string}

// Presses the item of a menu that a key names.
function press(key: string) {
	return (menu: HTMLElement) =>
		Option.map(
			Option.fromNullishOr(
				menu.querySelector<HTMLElement>(`[aria-keyshortcuts="${CSS.escape(menuKeyOf(key))}"]:not(:disabled)`)
			),
			item => item.click()
		)
}

function reveal(link: HTMLElement) {
	;(link.closest(ITEM) ?? link).scrollIntoView({block: 'nearest'})
}

// A heading may be drawn far below its own line, on top of the list.
function boxOf(item: HTMLElement) {
	return (item.querySelector(HEADING) ?? item).getBoundingClientRect()
}

function keyOf(link: HTMLElement) {
	return Option.fromNullishOr(link.closest<HTMLElement>(ITEM)?.dataset['key'])
}

function focusedRow(node: HTMLElement) {
	return Option.filter(
		Option.fromNullishOr(document.activeElement),
		(active): active is HTMLElement => active instanceof HTMLElement && active.matches(ROW) && node.contains(active)
	)
}

// What a pointer and a keyboard do to a list: one Tab stop; ↑ ↓ j k Home and End reach every row, drawn yet or not; and a row's menu opens by a right click, a resting finger or the Menu key, or its item runs from its key alone. Sends the row whose menu to draw.
const ListInput = Mount.makeStream('DeslopListInput', {args: {}}, (node: HTMLElement) => {
	const ask = MutableRef.make(Option.none<AskOptions>())
	// The row focus is on its way to, until it is drawn.
	const pending = MutableRef.make(Option.none<number>())
	// Until when Delete leaves the rows alone: the row that takes focus from a deleted one stands a moment first, so a double press takes one.
	const settles = MutableRef.make(0)
	// The open row, as last drawn.
	const opened = MutableRef.make(Option.none<string>())
	// The last press that acted on a row, and where.
	const acted = MutableRef.make({at: -Infinity, x: 0, y: 0})
	// The second of two presses, from its start to its end.
	const doubled = MutableRef.make(false)
	// The finger on the list, until it lifts, drifts or scrolls.
	const resting = MutableRef.make(Option.none<PointerEvent>())
	// A finger rests on the menu it opened, until it lifts.
	const held = MutableRef.make(false)

	function countOf() {
		return pipe(node.dataset['count'] ?? '', Number.parse, Option.getOrElse(Function.constant(0)))
	}
	function rowAt(index: number) {
		return Option.fromNullishOr(node.querySelector<HTMLElement>(`[data-index="${index}"] ${ROW}`))
	}
	function focus(link: HTMLElement) {
		MutableRef.set(pending, Option.none())
		link.focus({preventScroll: true})
		reveal(link)
	}
	// The next row from `from`, past any group's heading.
	function seek(from: number, by: number): Option.Option<number> {
		const next = from + by
		if (next < 0 || next >= countOf()) return Option.none()
		return pipe(node.dataset['headings'] ?? '', String.split(' '), Array.contains(`${next}`))
			? seek(next, by)
			: Option.some(next)
	}
	// A row far off is not drawn: once the list has scrolled there, it is, and takes focus.
	function go(target: Option.Option<number>, scroll: () => unknown) {
		Option.map(target, index =>
			Option.match(rowAt(index), {
				onNone: () => {
					MutableRef.set(pending, target)
					scroll()
				},
				onSome: focus
			})
		)
	}
	// The neighbour's own row, once in view, has those around it drawn.
	function step(at: number, by: number) {
		go(seek(at, by), () => Option.map(rowAt(at), reveal))
	}
	const walks: Readonly<Record<string, (at: number) => void>> = {
		ArrowDown: at => step(at, 1),
		ArrowUp: at => step(at, -1),
		End: () =>
			go(seek(countOf(), -1), () => {
				node.scrollIntoView({behavior: 'instant', block: 'end'})
			}),
		// To what stands over the rows too, such as tags to narrow them by.
		Home: () => {
			const scroller = scrollerOf(node)
			// In one scroll with the page, the list's own start.
			if (scroller.matches('[data-scroll]')) scroller.scrollTo({behavior: 'instant', top: 0})
			else node.scrollIntoView({behavior: 'instant', block: 'start'})
			go(seek(-1, 1), Function.constVoid)
		},
		j: at => step(at, 1),
		k: at => step(at, -1)
	}

	function menu() {
		return Option.fromNullishOr(node.querySelector<HTMLElement>('[data-list-menu]'))
	}
	function openMenu() {
		return Option.filter(menu(), found => found.matches(':popover-open'))
	}
	// The open menu, when something happens outside it.
	function menuBeside(event: Event) {
		return Option.filter(openMenu(), drawn => !(event.target instanceof Node && drawn.contains(event.target)))
	}
	// Whether a Delete, on a row or in its menu, follows another too closely to be meant.
	function deletesTwice(key: string) {
		if (menuKeyOf(key) !== DELETE_KEY) return false
		const twice = performance.now() < MutableRef.get(settles)
		if (!twice) MutableRef.set(settles, performance.now() + Duration.toMillis(OPEN_SETTLES))
		return twice
	}
	// Once the list has drawn what was asked for, the menu does it, or nothing when the row offers none: what a row could not do then is never done later.
	function answer() {
		Option.map(MutableRef.get(ask), asked => {
			const row = node.querySelector(`[data-key="${CSS.escape(asked.row)}"]`)
			if (Predicate.isNotNull(row) && !row.hasAttribute('data-asked')) return
			MutableRef.set(ask, Option.none())
			pipe(
				menu(),
				Option.filter(drawn => drawn.getAttribute('data-list-menu') === asked.row),
				Option.map(asked.act)
			)
		})
	}
	// The row, or the heading, an element stands in, where it has a menu.
	function menuRow(target: Option.Option<Element>) {
		return pipe(
			target,
			Option.filter(found => node.contains(found)),
			Option.flatMapNullishOr(found => found.closest<HTMLElement>(ITEM)),
			Option.filter(
				item =>
					item.hasAttribute('data-menu') ||
					(node.hasAttribute('data-menus') &&
						Predicate.isNull(item.querySelector(HEADING)) &&
						Predicate.isNotNull(item.querySelector(ROW)))
			)
		)
	}

	// A press outside an open menu closes it, and the page's keys layer lets that press do nothing else; a right click then opens another row's.
	function onPointerDown(event: PointerEvent) {
		Option.map(menuBeside(event), drawn => drawn.hidePopover())
		MutableRef.set(resting, event.pointerType === 'touch' ? Option.some(event) : Option.none())
	}
	function onPointerGone(event: PointerEvent) {
		if (
			event.type !== 'pointermove' ||
			Option.exists(
				MutableRef.get(resting),
				down => Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > 10
			)
		) {
			MutableRef.set(resting, Option.none())
		}
	}
	// A double press acts once: the row that slides under the pointer as its neighbour leaves is not the one it was meant for, and takes no focus either.
	function onTwice(event: MouseEvent) {
		const before = MutableRef.get(acted)
		// Judged as it starts, however long it is held and wherever it is let go.
		if (event.type === 'mousedown') {
			MutableRef.set(
				doubled,
				event.button === 0 &&
					Array.some(event.composedPath(), over => over === node) &&
					event.timeStamp - before.at < Duration.toMillis(OPEN_SETTLES) &&
					Math.hypot(event.clientX - before.x, event.clientY - before.y) < NEAR
			)
		}
		if (MutableRef.get(doubled)) swallow(event)
	}
	// Heard one step after the page's own guards, so a press that only closed a menu is none. What folds, toggles or opens a menu is pressed as often as wanted.
	function onAct(event: MouseEvent) {
		if (
			event.detail === 0 ||
			!(event.target instanceof Element) ||
			!Array.some(event.composedPath(), over => over === node)
		) {
			return
		}
		const pressed = event.target.closest(
			'button:not([data-row-link], [aria-expanded], [aria-pressed], [popovertarget])'
		)
		if (Predicate.isNull(pressed)) return
		MutableRef.set(acted, {at: event.timeStamp, x: event.clientX, y: event.clientY})
		// A Delete key right after a pressed Delete would take the row that came in its place.
		if (pressed.getAttribute('aria-keyshortcuts') === DELETE_KEY) deletesTwice(DELETE_KEY)
	}
	// That finger lifting is no press of the row or the menu under it, which would take focus or run an item.
	function onLift(event: TouchEvent) {
		if (MutableRef.getAndSet(held, false)) event.preventDefault()
	}
	// Focus gone elsewhere, such as to the search ⌘K opens, closes the menu.
	function onFocus(event: FocusEvent) {
		Option.map(menuBeside(event), drawn => drawn.hidePopover())
	}
	// In the open menu, an item's own key presses it and Escape closes it.
	function onMenuKey(event: KeyboardEvent) {
		if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return
		Option.map(openMenu(), drawn => {
			// A key typed anywhere else is not the menu's.
			if (document.activeElement !== document.body && !drawn.contains(document.activeElement)) return
			if (event.key === 'Escape') drawn.hidePopover()
			else if (deletesTwice(event.key) || Option.isNone(press(event.key)(drawn))) return
			event.preventDefault()
		})
	}

	// Safari on a phone sends no contextmenu, so a finger resting on a row asks for its menu, unless it lifts, scrolls or drifts first.
	return Stream.merge(
		watch<string>(out => {
			function askFor(item: HTMLElement, act: AskOptions['act']) {
				const row = item.dataset['key'] ?? ''
				MutableRef.set(ask, Option.some({act, row}))
				Queue.offerUnsafe(out, row)
				answer()
			}
			// Focus stands on the row, where the menu gives it back; the menu opens at the point, inside the window.
			function open(item: HTMLElement, x: number, y: number) {
				item.querySelector<HTMLElement>(ROW)?.focus({preventScroll: true})
				// What is pressed in a menu just asked for is meant for its row, however soon after the last.
				MutableRef.set(acted, {at: -Infinity, x: 0, y: 0})
				MutableRef.set(settles, 0)
				askFor(item, drawn => {
					drawn.showPopover()
					const box = drawn.getBoundingClientRect()
					const left = Number.clamp(x, {maximum: innerWidth - box.width - EDGE, minimum: EDGE})
					const top = y + box.height <= innerHeight - EDGE ? y : Number.max(EDGE, y - box.height)
					drawn.style.setProperty('left', `${left}px`)
					drawn.style.setProperty('top', `${top}px`)
				})
			}
			function settle() {
				pipe(MutableRef.get(pending), Option.flatMap(rowAt), Option.map(focus))
				const all = Array.fromIterable(node.querySelectorAll<HTMLElement>(ROW))
				const current = Array.findFirst(all, link => link.matches('[aria-current="true"]'))
				// Focus on the open row, or on nothing, such as after a press on Undo, goes along when another opens in its place, so the keys act on the item on show.
				Option.map(current, link => {
					const before = MutableRef.getAndSet(opened, keyOf(link))
					if (Option.isNone(before) || Equal.equals(before, keyOf(link))) return
					if (
						document.activeElement === document.body ||
						pipe(focusedRow(node), Option.flatMap(keyOf), Equal.equals(before))
					) {
						focus(link)
					}
				})
				// The focused row, else the open one, else the first.
				const stop = Option.firstSomeOf([focusedRow(node), current, Array.head(all)])
				for (const link of all) {
					const tabIndex = Option.contains(stop, link) ? 0 : -1
					if (link.tabIndex !== tabIndex) link.tabIndex = tabIndex
				}
				answer()
			}
			// On a row, the keys that walk, then the one that opens its menu, then its menu's own.
			function onRowKey(event: KeyboardEvent) {
				if (
					event.defaultPrevented ||
					event.altKey ||
					event.ctrlKey ||
					event.metaKey ||
					event.isComposing ||
					Predicate.isNotNull(document.querySelector('dialog:modal, :popover-open'))
				) {
					return
				}
				if (
					Option.isSome(
						Option.map(
							Option.all({
								at: pipe(
									focusedRow(node),
									Option.flatMapNullishOr(link => link.closest('[data-index]')?.getAttribute('data-index')),
									Option.flatMap(Number.parse)
								),
								walk: Record.get(walks, event.key)
							}),
							found => found.walk(Option.getOrElse(MutableRef.get(pending), Function.constant(found.at)))
						)
					)
				) {
					event.preventDefault()
					return
				}
				pipe(
					focusedRow(node),
					// The open row stands in while focus is on the page, as Safari leaves it after a click.
					Option.orElse(() =>
						document.activeElement === document.body
							? Option.fromNullishOr(node.querySelector<HTMLElement>(`${ROW}[aria-current="true"]`))
							: Option.none()
					),
					menuRow,
					Option.map(item => {
						if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
							event.preventDefault()
							const box = boxOf(item)
							open(item, box.left + 16, box.bottom)
						} else if (!event.repeat && Array.contains(ROW_KEYS, menuKeyOf(event.key))) {
							event.preventDefault()
							if (!deletesTwice(event.key)) askFor(item, press(event.key))
						} else if (event.key === '?') {
							// The page's own key shows the sheet, which lists this row's keys.
							askFor(item, Function.constVoid)
						}
					})
				)
			}
			function onContextMenu(event: MouseEvent) {
				pipe(
					Option.liftPredicate(event.target, (target): target is Element => target instanceof Element),
					menuRow,
					Option.map(item => {
						event.preventDefault()
						open(item, event.clientX, event.clientY)
					})
				)
			}
			const observer = observeByFrame(settle)
			observer.observe(node, {attributeFilter: ['aria-current', 'data-asked'], childList: true, subtree: true})
			node.addEventListener('focusin', settle)
			// Before the page's own handlers, which hear a click on its way down.
			for (const type of PRESSES) addEventListener(type, onTwice, true)
			document.addEventListener('click', onAct, true)
			node.addEventListener('contextmenu', onContextMenu)
			node.addEventListener('touchend', onLift)
			node.addEventListener('touchcancel', onLift)
			// The page's own keys wait at the window, so one a list takes is never taken twice.
			document.addEventListener('keydown', onRowKey)
			document.addEventListener('keydown', onMenuKey)
			document.addEventListener('focusin', onFocus)
			document.addEventListener('pointerdown', onPointerDown, true)
			for (const type of GONE) document.addEventListener(type, onPointerGone, true)
			settle()
			return () => {
				observer.disconnect()
				node.removeEventListener('focusin', settle)
				for (const type of PRESSES) removeEventListener(type, onTwice, true)
				document.removeEventListener('click', onAct, true)
				node.removeEventListener('contextmenu', onContextMenu)
				node.removeEventListener('touchend', onLift)
				node.removeEventListener('touchcancel', onLift)
				document.removeEventListener('keydown', onRowKey)
				document.removeEventListener('keydown', onMenuKey)
				document.removeEventListener('focusin', onFocus)
				document.removeEventListener('pointerdown', onPointerDown, true)
				for (const type of GONE) document.removeEventListener(type, onPointerGone, true)
			}
		}),
		pipe(
			Stream.fromEventListener<PointerEvent>(node, 'pointerdown'),
			Stream.filter(down => down.pointerType === 'touch'),
			Stream.switchMap(down => Stream.fromEffect(Effect.as(Effect.sleep(HOLD), down))),
			Stream.filter(down => Option.contains(MutableRef.get(resting), down)),
			Stream.tap(down =>
				Effect.sync(() => {
					// A browser that sends its own contextmenu has opened it by now.
					if (Option.isSome(openMenu())) return
					MutableRef.set(held, true)
					down.target?.dispatchEvent(
						new MouseEvent('contextmenu', {
							bubbles: true,
							cancelable: true,
							clientX: down.clientX,
							clientY: down.clientY
						})
					)
				})
			),
			Stream.drain
		)
	)
})

// The row whose menu was last asked for: one menu is drawn per list, never one per row.
const AskedRow = Html.component({message: Schema.String, model: Schema.Option(Schema.String), name: 'DeslopList'}).make(
	{
		init: Option.none,
		parts: (p, asked) => ({asked, root: p.part(['div'], el => el.onMount(ListInput({})))}),
		update: ($, id) => $.set(Option.some(id))
	}
)

// Rows of any number, drawing only those in view: 5,000 cost what 30 do. Each row is `row`'s cells in `columns`, at any height; a group's heading stays on top while its rows scroll under it. `current` is brought into view when it changes, such as the next item after a delete. It scrolls with its pane, or whatever scrolls around it; a server draws every row.
export function List<M, A extends {readonly id: string}>(
	h: Html.H<M>,
	options: {
		readonly columns: readonly ListColumnOptions[]
		// The id of the item someone opened, which the list keeps in view; its own `RowTarget` marks it. An item the page only starts with is marked but not passed here: folded, the list follows that page in one scroll and would skip it.
		readonly current?: Option.Option<string> | undefined
		readonly groups: readonly ListGroupOptions<A, M>[]
		// Another key is another list, such as another tag's, which opens at its own place.
		readonly key: string
		readonly label: string
		// What a row offers on a right click, a resting finger or its keys, asked only for the row that needs it.
		readonly menu?: ((row: A) => RowMenuOptions) | undefined
		// The row's own drawing, called only for rows in view.
		readonly row: (row: A) => ReturnType<typeof TableRow<M>>
		// The usual row's height, which places the scrollbar before rows are measured: 40 px on one line, 53 on two.
		readonly rowHeight?: number | undefined
	}
) {
	const lines = Array.flatMap(options.groups, group => [
		...(Predicate.isUndefined(group.title) || (group.always !== true && Array.isReadonlyArrayEmpty(group.rows))
			? []
			: [{group, key: `group:${group.key}`, row: Option.none<A>()}]),
		...Array.map(group.rows, row => ({group, key: row.id, row: Option.some(row)}))
	])
	const headings = Array.flatMap(lines, (line, index) => (Option.isNone(line.row) ? [index] : []))
	const current = Option.getOrUndefined(options.current ?? Option.none())
	return AskedRow(h, {
		key: options.key,
		props: {},
		view: list =>
			list
				.root(h.div)
				.class('ui-table')
				.attrs({
					'data-count': `${lines.length}`,
					// Those the row keys pass over.
					'data-headings': pipe(
						headings,
						Array.filter(index => Predicate.isUndefined(lines[index]?.group.open)),
						Array.map(String.String),
						Array.join(' ')
					),
					'data-list': '',
					'data-menus': Predicate.isUndefined(options.menu) ? undefined : ''
				})
				.style(tableTracks(options.columns))
				.children(
					VirtualList(h, {
						key: 'rows',
						props: {
							initialCount: typeof document === 'undefined' ? lines.length : FIRST_ROWS,
							itemSize: options.rowHeight ?? 40,
							keys: Array.map(lines, Struct.get('key')),
							scrollContainer: 'nearest',
							...(Predicate.isNotUndefined(current) && {
								scrollTo: {align: 'nearest' as const, id: current, target: VirtualListScrollTarget.Key({key: current})}
							}),
							sticky: headings
						},
						view: rows =>
							rows.list(h.div.class('ui-list').attr('aria-label', options.label)).children(
								Array.flatMap(rows.items, index => {
									const line = lines[index]
									if (Predicate.isUndefined(line)) return []
									const drawn = Option.match(line.row, {
										onNone: () =>
											h.div
												.class('ui-heading')
												.attr('data-menu', Predicate.isUndefined(line.group.menu) ? undefined : '')
												.children(
													h.div.class('ui-heading-track').children(
														h.div
															.class('ui-group')
															.attr('data-heading', '')
															.children(
																Predicate.isUndefined(line.group.open)
																	? h.span.children(line.group.title)
																	: RowTarget(h, line.group.open).children(line.group.title),
																Predicate.isNotUndefined(line.group.count) &&
																	h.span.class('ui-count').children(countFormat.format(line.group.count)),
																Predicate.isNotUndefined(line.group.trailing) && h.span.children(line.group.trailing)
															)
													)
												),
										onSome: options.row
									}).attr('data-asked', Option.contains(list.asked, line.key) ? '' : undefined)
									return [rows.item({element: drawn.key(line.key), index})]
								})
							)
					}),
					Option.getOrUndefined(
						pipe(
							Array.findFirst(lines, line => Option.contains(list.asked, line.key)),
							// Until one is asked for, the open row's, else the first's, whose keys the ? sheet lists from the account menu.
							Option.orElse(() => Array.findFirst(lines, line => line.key === current)),
							Option.orElse(() => Array.findFirst(lines, line => Option.isSome(line.row))),
							Option.flatMap(line =>
								pipe(
									line.row,
									Option.match({onNone: () => line.group.menu, onSome: row => options.menu?.(row)}),
									Option.fromUndefinedOr,
									Option.map(offers => ({key: line.key, offers}))
								)
							),
							// A row with nothing to offer opens none.
							Option.filter(found => Array.isReadonlyArrayNonEmpty(found.offers.items)),
							Option.map(found =>
								Menu(h, {
									choose: found.offers.choose,
									items: found.offers.items,
									keyed: true,
									label: found.offers.label
								})
									// Its own per row and per what its Delete names, so an open one goes with what it was asked for, also when a later one took its place in the row.
									.key(
										Array.join(
											[
												'menu',
												found.key,
												...pipe(
													found.offers.items,
													Array.filter(Control.isAnyOf(['Command'])),
													Array.filter(Struct.get('destructive')),
													Array.map(Struct.get('id'))
												)
											],
											':'
										)
									)
									.attrs({'data-list-menu': found.key, popover: 'manual'})
							)
						)
					)
				)
	})
}
