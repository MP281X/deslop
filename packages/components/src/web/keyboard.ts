import {
	Array,
	Effect,
	Function,
	HashSet,
	Layer,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {Component, Mount} from 'effect/ui'
import {HtmlSubscription} from 'effect/ui/html'

import {observeByFrame, scrollerOf} from './layout.ts'
import {addressKey, appHref} from './links.ts'
import {DELETE_KEY, DESTRUCTIVE, PRESSES, swallow} from './menu.ts'
import {ARRIVAL_FRAMES} from './place.ts'
import {APPLE, keyLabel} from './platform.ts'

import {APP_TITLES, WEB_APPS} from '#src/shared/apps.gen.ts'
import {appMarks} from '#src/shared/marks.ts'

// A page opened from another app's palette arrives with the palette open, so the next keys name its row.
const ARRIVE = '#palette'
const ROW = '[data-row-link]'
const LIST = '[data-pane="list"]'
// The bar's field, which grows into the command bar.
const FIELD = '[data-command] input'
// The line the ? sheet follows with the keys a row has of its own.
const OPEN_LABEL = 'Open the row'
// How long a list may take to be whole again after a search, about a second.
const RETURN_FRAMES = 60
// What a person does that takes the page over from a scroll or a focus still on its way.
const ACTS = ['keydown', 'pointerdown', 'touchmove', 'wheel'] as const
// The most a query draws; more matches wait for a narrower one.
const SHOWN = 50
// The command bar's groups, in the order they stand: the list's rows, those of the page beside it once a query names them, actions, the other apps, then what other pages hold, also once a query names it.
export type Group = typeof Group.Type
export const Group = Schema.Literals(['Matches', 'On this page', 'Actions', 'Apps', 'Routes'])

// What the command bar offers: a row of the current list, an action on this page or on one of its rows, or another app.
export type Entry = {
	// The control a row, or a row's own write, runs: two of one name stay two, and the chosen one stays chosen as the page redraws.
	readonly control: Option.Option<Element>
	readonly group: Group
	// The keys that do the same without the bar, such as `?`.
	readonly keys: readonly string[]
	readonly kind: string
	readonly label: string
	readonly mark: Option.Option<Node>
	readonly run: () => void
	// What a query also finds it by, such as a ride's booking code or the app a route is of.
	readonly terms: string
}

export type JumpOptions = typeof JumpOptions.Type
// Something on another page of the app that a search finds from any of them, such as a route of another app in Scope: where it is, its name, and the app it is of.
// oxlint-disable-next-line @deslop/lint/schema-class -- a mount's plain argument, compared by its fields
export const JumpOptions = Schema.Struct({app: Schema.String, href: Schema.String, label: Schema.String})

const jumps = MutableRef.make<readonly JumpOptions[]>([])

// On the command field: what a search finds beyond what the page draws.
export const OfferJumps = Mount.make(
	'DeslopOfferJumps',
	{args: {jumps: Schema.Array(JumpOptions)}},
	(_node: unknown, _args, changes) =>
		pipe(
			changes,
			Stream.runForEach(args => Effect.sync(() => MutableRef.set(jumps, args.jumps))),
			Effect.as(Component.noop)
		)
)

// ⌘K, or Ctrl+K off Apple, where ⌘ is Ctrl.
function paletteKeys(event: KeyboardEvent) {
	return (
		(APPLE ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
		!event.altKey &&
		String.toLowerCase(event.key) === 'k'
	)
}

function elements(scope: ParentNode, selector: string) {
	return Array.fromIterable(scope.querySelectorAll<HTMLElement>(selector))
}

function first(scope: ParentNode, selector: string) {
	return Option.fromNullishOr(scope.querySelector<HTMLElement>(selector))
}

// What an element is called: its label, else its title, else its words with a space between its parts, so a page and its count read "cycling 2", not "cycling2".
function nameOf(element: Element) {
	return pipe(
		[
			element.getAttribute('aria-label'),
			element.getAttribute('title'),
			Array.join(
				Array.unfold(document.createTreeWalker(element, NodeFilter.SHOW_TEXT), walker =>
					Predicate.isNull(walker.nextNode())
						? Option.none()
						: Option.some([walker.currentNode.textContent ?? '', walker] as const)
				),
				' '
			)
		],
		Array.map(text => String.trim(String.replaceAll(text ?? '', /\s+/gu, ' '))),
		Array.findFirst(String.isNonEmpty),
		Option.getOrElse(Function.constant(''))
	)
}

// The symbol or picture an element already draws, for its entry; a picture fills its square there too.
function markOf(element: Element) {
	return Option.map(first(element, '[style*="--icon"], img[alt=""]'), mark => {
		const copy = document.importNode(mark, true)
		copy.toggleAttribute('data-picture', Predicate.isNotNull(mark.closest('[data-picture]')))
		return copy
	})
}

// A slider's arrows move the slider, such as a chart's scrubber.
function sliding(event: KeyboardEvent) {
	return (
		String.startsWith(event.key, 'Arrow') &&
		Option.exists(
			Array.head(event.composedPath()),
			target => target instanceof HTMLInputElement && target.type === 'range'
		)
	)
}

// A key in a text field or an IME composition belongs to the field.
function typing(event: KeyboardEvent) {
	return (
		event.isComposing ||
		event.key === 'Process' ||
		Option.exists(
			Array.head(event.composedPath()),
			target =>
				target instanceof Element &&
				target.matches(
					'textarea, select, [contenteditable]:not([contenteditable="false"]), input:not([type="button"], [type="checkbox"], [type="color"], [type="file"], [type="image"], [type="radio"], [type="range"], [type="reset"], [type="submit"])'
				)
		)
	)
}

function rowsOf(pane: HTMLElement) {
	return Array.filter(elements(pane, ROW), row => row.checkVisibility())
}

// The row a column comes back to: the open one, else the first.
function homeRow(pane: HTMLElement) {
	const rows = rowsOf(pane)
	return pipe(
		rows,
		Array.findFirst(row => row.matches('[aria-current]:not([aria-current="false"])')),
		Option.orElse(() => Array.head(rows))
	)
}

function focusRow(row: HTMLElement) {
	row.focus({preventScroll: true})
	row.scrollIntoView({block: 'nearest'})
}

// The link of one kind drawn for an address, a row unless told.
function linkAt(address: URL, kind = '[data-row-link]') {
	return Array.findFirst(
		elements(document, `a${kind}[href]`),
		link =>
			link.checkVisibility() && addressKey(new URL(link.getAttribute('href') ?? '', address)) === addressKey(address)
	)
}

// Where the page was before a search took the keyboard: the element it was on, if any, with its address where that is a link, and how far down each thing that scrolls stood.
type Origin = {
	readonly address: Option.Option<URL>
	readonly element: Option.Option<HTMLElement>
	readonly scrolls: readonly {readonly scroller: Element; readonly top: number}[]
}

// Gives focus back to where a search took it from, once the list the search narrowed is whole again. Only what the person does meanwhile ends it: a column that comes back also looks for its focus, and would take the open row's.
function returnTo(origin: Origin) {
	const ended = MutableRef.make(false)
	function end() {
		MutableRef.set(ended, true)
		for (const type of ACTS) removeEventListener(type, end, true)
	}
	for (const type of ACTS) addEventListener(type, end, {capture: true, passive: true})
	function settle(frames: number) {
		if (MutableRef.get(ended)) return
		for (const place of origin.scrolls) place.scroller.scrollTo({top: place.top})
		const whole = Array.every(origin.scrolls, place => Math.abs(place.scroller.scrollTop - place.top) < 1)
		const found = Option.match(origin.element, {
			// On none, it goes on from the first row in view.
			onNone: () =>
				Option.flatMap(first(document, LIST), list =>
					Array.findFirst(rowsOf(list), row => {
						const scroller = scrollerOf(row).getBoundingClientRect()
						const box = row.getBoundingClientRect()
						return box.top >= scroller.top && box.bottom <= scroller.bottom
					})
				),
			// A narrowed list draws its links anew, and the filters over it.
			onSome: element =>
				element.isConnected && element.checkVisibility()
					? Option.some(element)
					: Option.flatMap(origin.address, address =>
							linkAt(address, element.matches(ROW) ? undefined : `[class="${element.className}"]`)
						)
		})
		if (frames > 0 && !(whole && Option.isSome(found))) {
			requestAnimationFrame(() => settle(Number.decrement(frames)))
			return
		}
		end()
		Option.match(found, {
			// It is gone, such as a row deleted meanwhile.
			onNone: () => pipe(first(document, LIST), Option.flatMap(homeRow), Option.map(focusRow)),
			onSome: element => element.focus({preventScroll: true})
		})
	}
	settle(RETURN_FRAMES)
}

// Focuses the row of an address once the page has drawn it, unless focus has moved on; the page stays where it is.
function settleRow(address: URL, frames: number) {
	requestAnimationFrame(() => {
		if (document.activeElement !== document.body) return
		const drawn = linkAt(address)
		Option.map(drawn, row => row.focus({preventScroll: true}))
		if (Option.isNone(drawn) && frames > 0) settleRow(address, Number.decrement(frames))
	})
}

// The page moves a frame or more after Back; the row whose address it left is looked for once it has.
function settleBack(left: URL, frames: number) {
	requestAnimationFrame(() => {
		if (document.URL === left.href && frames > 0) {
			settleBack(left, Number.decrement(frames))
			return
		}
		requestAnimationFrame(() => {
			Option.map(linkAt(left), focusRow)
		})
	})
}

// j and k walk the column's rows across its groups; from outside them they start at the open row.
function stepRow(step: number) {
	const panes = Array.filter(elements(document, '[data-pane]'), pane => pane.checkVisibility())
	// The column the keys act on: the one holding focus, else the one showing with rows, the list first.
	return Option.flatMap(
		Option.firstSomeOf([
			Option.flatMap(Option.fromNullishOr(document.activeElement), focused =>
				Array.findFirst(panes, pane => pane.contains(focused))
			),
			Array.findFirst(panes, pane => pane.matches(LIST) && Option.isSome(first(pane, ROW))),
			Array.findFirst(panes, pane => Option.isSome(first(pane, ROW))),
			Array.head(panes)
		]),
		pane => {
			const rows = rowsOf(pane)
			return pipe(
				Array.findFirstIndex(rows, row =>
					pipe(
						document.activeElement,
						Option.fromNullishOr,
						Option.exists(focused => (row.closest('[role="listitem"]') ?? row).contains(focused))
					)
				),
				Option.match({
					onNone: () => homeRow(pane),
					onSome: index =>
						Array.get(rows, Number.clamp(index + step, {maximum: Number.decrement(rows.length), minimum: 0}))
				}),
				Option.map(focusRow)
			)
		}
	)
}

// Back out of the open item or a reader, returning focus to its row: Escape's and ←'s second meaning.
function back() {
	const opened: Option.Option<HTMLElement> = Option.flatMap(first(document, LIST), homeRow)
	const backed = Option.map(first(document, ':is([data-app][data-open], [data-reader]) [data-back]'), found =>
		found.click()
	)
	if (Option.isSome(backed)) {
		requestAnimationFrame(() => {
			if (
				Predicate.isNull(document.activeElement) ||
				document.activeElement === document.body ||
				Predicate.isNotNull(document.activeElement.closest('[data-pane="detail"]'))
			) {
				Option.map(opened, focusRow)
			}
		})
	}
	return backed
}

export type ShortcutOptions = {readonly keys: readonly string[]; readonly label: string}

// The keyboard map, as the ? sheet lists it: the same keys in every app.
export const SHORTCUTS: readonly ShortcutOptions[] = [
	{keys: ['⌘', 'K'], label: 'Search or jump to'},
	{keys: ['/'], label: 'Search or jump to'},
	{keys: ['↑', '↓', 'J', 'K'], label: 'Move through the rows'},
	{keys: ['↵'], label: OPEN_LABEL},
	{keys: ['Esc'], label: 'Close, clear or go back'},
	{keys: ['?'], label: 'Show these shortcuts'}
]

function kbd(key: string) {
	const element = document.createElement('kbd')
	element.className = 'ui-kbd'
	element.textContent = keyLabel(key)
	return element
}

// The entries a query keeps, by group. Rows that hold its every word stay in their list's order, and those the app's own search already chose stay as it chose them. The rest stand best first: the query at the start, at a word's start, inside the name, or its letters in order; then shorter names.
export function matching(all: readonly Entry[], text: string, options: {readonly rowsFiltered: boolean}) {
	const query = String.toLowerCase(String.trim(text))
	if (String.isEmpty(query)) {
		return pipe(
			all,
			Array.filter(entry => entry.group !== 'On this page' && entry.group !== 'Routes'),
			Array.take(SHOWN)
		)
	}
	const words = String.split(query, /\s+/u)
	const ranks = Record.fromEntries(Array.map(Group.literals, (group, at) => Tuple.make(group, at)))
	return pipe(
		all,
		Array.map((entry, index) => {
			const name = String.toLowerCase(`${entry.label} ${entry.terms}`)
			const group = pipe(ranks, Record.get(entry.group), Option.getOrElse(Function.constant(0)))
			if (entry.kind === 'Row') {
				return Option.liftPredicate(
					{entry, key: [group, 0, index] as const},
					() =>
						(options.rowsFiltered && entry.group === 'Matches') ||
						Array.every(words, word => String.includes(name, word))
				)
			}
			return Option.map(
				Option.firstSomeOf([
					Option.liftPredicate(0, () => String.startsWith(name, query)),
					Option.liftPredicate(1, () => String.includes(name, ` ${query}`)),
					Option.liftPredicate(2, () => String.includes(name, query)),
					pipe(
						String.split(query, ''),
						Array.reduce(Option.some(0), (from, letter) =>
							Option.flatMap(from, at => pipe(name, String.indexOf(letter, at), Option.map(Number.increment)))
						),
						Option.as(3)
					)
				]),
				score => ({entry, key: [group, score, name.length] as const})
			)
		}),
		Array.getSomes,
		// Letters strewn through a long name are a last resort, never noise beside a name that holds the query.
		found => {
			const whole = Array.filter(found, match => match.key[1] < 3)
			return Array.isReadonlyArrayEmpty(whole) ? found : whole
		},
		Array.sortWith(Struct.get('key'), Order.Tuple([Order.Number, Order.Number, Order.Number])),
		Array.take(SHOWN),
		Array.map(Struct.get('entry'))
	)
}

// A row's own write, such as Approve beside its link: it acts at once, so it runs only when chosen, never as the default.
function rowWrite(entry: Omit<Entry, 'run'>) {
	return entry.kind === 'Action' && Option.isSome(entry.control)
}

// Back, pressed or reached by Escape, returns focus to the row that opened what it leaves, such as a run's row after its trace, wherever that row is drawn once the page has moved.
function onBack(event: MouseEvent) {
	if (!(event.target instanceof Element) || Predicate.isNull(event.target.closest('[data-back]'))) return
	settleBack(new URL(document.URL), 30)
}

function commandField() {
	return Option.filter(first(document, FIELD), (input): input is HTMLInputElement => input instanceof HTMLInputElement)
}

// Whether the app narrows its own list by what the field holds, rather than leaving the field to jump.
function searches(input: HTMLInputElement) {
	return input.name === 'search'
}

// Empties the field, if it holds a query, and tells the app.
function clearQuery() {
	return pipe(
		commandField(),
		Option.filter(input => String.isNonEmpty(input.value)),
		Option.map(input => {
			input.setRangeText('', 0, input.value.length)
			input.dispatchEvent(new Event('input', {bubbles: true}))
		})
	)
}

// The field's ✕ takes no focus, which would close the bar under the press.
function onHold(event: MouseEvent) {
	if (event.target instanceof Element && Predicate.isNotNull(event.target.closest('[data-search-clear]'))) {
		event.preventDefault()
	}
}

// An app's mark for its entry; a new app has none until its artwork is drawn.
function appImage(app: string) {
	return pipe(
		appMarks,
		Record.get<string>(app),
		Option.map(source => {
			const image = document.createElement('img')
			image.className = 'ui-mark'
			image.alt = ''
			image.width = 16
			image.height = 16
			image.src = source
			image.setAttribute('data-pixel', '')
			return image
		})
	)
}

// The bar's field grows into the command bar in place: one field over the entries it matches, arrows choose, Enter runs, Escape clears and closes. Typing also reaches the app's own search, so its list narrows behind.
function install(root: HTMLElement, options: {readonly arrived: boolean}) {
	// The panel under the field, its list and its hint line, and the scrim behind them.
	const panel = document.createElement('div')
	panel.className = 'ui-command-panel'
	panel.hidden = true
	const matchList = document.createElement('div')
	matchList.className = 'ui-palette-list'
	matchList.id = 'ui-palette-list'
	matchList.setAttribute('role', 'listbox')
	matchList.setAttribute('aria-label', 'Matches')
	const foot = document.createElement('div')
	foot.className = 'ui-command-foot'
	foot.setAttribute('aria-hidden', 'true')
	foot.textContent = '↑↓ move · ↵ open · esc close · ? shortcuts'
	panel.append(matchList, foot)
	const scrim = document.createElement('div')
	scrim.className = 'ui-command-scrim'
	scrim.hidden = true
	const all = MutableRef.make(Array.empty<Entry>())
	const shown = MutableRef.make(Array.empty<Entry>())
	const active = MutableRef.make(0)
	const release = MutableRef.make(Function.constVoid)
	const watching = MutableRef.make(Option.none<MutationObserver>())
	// Where focus was when it came to the field.
	const origin = MutableRef.make(Option.none<Origin>())
	// Whether the last thing pressed was Tab.
	const tabbed = MutableRef.make(false)

	// The ? sheet: every shortcut once, closed by Escape or a press outside.
	const sheet = document.createElement('dialog')
	sheet.className = 'ui-dialog ui-shortcuts'
	sheet.setAttribute('aria-label', 'Keyboard shortcuts')
	const sheetTitle = document.createElement('h2')
	sheetTitle.className = 'ui-dialog-title'
	sheetTitle.textContent = 'Keyboard shortcuts'
	const sheetList = document.createElement('dl')
	sheet.append(sheetTitle, sheetList)

	function choose(index: number) {
		MutableRef.set(active, index)
		const matches = elements(matchList, '[role="option"]')
		Array.forEach(matches, (option, at) => {
			option.setAttribute('aria-selected', at === index ? 'true' : 'false')
		})
		const chosen = Array.get(matches, index)
		// The field names the chosen entry to assistive tech, and names none once nothing is chosen, so it never points at an entry that is gone.
		Option.map(commandField(), input =>
			Option.match(chosen, {
				onNone: () => input.removeAttribute('aria-activedescendant'),
				onSome: option => input.setAttribute('aria-activedescendant', option.id)
			})
		)
		Option.map(chosen, option => {
			option.scrollIntoView({block: 'nearest'})
		})
	}

	function close() {
		if (!document.documentElement.hasAttribute('data-command-open')) return
		document.documentElement.removeAttribute('data-command-open')
		// A closed bar has no entry to point at.
		Option.map(commandField(), input => input.removeAttribute('aria-activedescendant'))
		panel.hidden = true
		scrim.hidden = true
		Option.map(MutableRef.get(watching), observer => observer.disconnect())
		MutableRef.set(watching, Option.none())
		MutableRef.get(release)()
		MutableRef.set(release, Function.constVoid)
		Option.map(commandField(), input => {
			input.removeAttribute('aria-activedescendant')
			input.setAttribute('aria-expanded', 'false')
		})
	}

	// Closes the bar with nothing chosen: the keyboard goes on from where it was, else from the list.
	function leave() {
		close()
		Option.map(commandField(), input => input.blur())
		Option.match(MutableRef.get(origin), {
			onNone: () => pipe(first(document, LIST), Option.flatMap(homeRow), Option.map(focusRow)),
			onSome: from => returnTo(from)
		})
	}

	// `row` is the row it was asked on, if any: only its own menu counts then, once its list has drawn it.
	function fillSheet(row: Option.Option<string>) {
		const menu = Option.match(row, {onNone: Function.constant(''), onSome: key => `="${CSS.escape(key)}"`})
		// What a row's own keys do, such as O to open its original, as its menu names them.
		const rowKeys = Array.map(elements(document, `[data-list-menu${menu}] [aria-keyshortcuts]`), item => {
			const key = item.getAttribute('aria-keyshortcuts') ?? ''
			return {
				keys: [key === DELETE_KEY ? '⌫' : key],
				label: pipe(first(item, 'span:not(.ui-icon)'), Option.map(nameOf), Option.getOrElse(Function.constant('')))
			}
		})
		sheetList.replaceChildren(
			...pipe(
				SHORTCUTS,
				Array.flatMap(shortcut => (shortcut.label === OPEN_LABEL ? [shortcut, ...rowKeys] : [shortcut])),
				Array.flatMap(shortcut => {
					const keys = document.createElement('dt')
					keys.append(...Array.map(shortcut.keys, kbd))
					const label = document.createElement('dd')
					label.textContent = shortcut.label
					return [keys, label]
				})
			)
		)
	}

	function showShortcuts() {
		close()
		const row = pipe(
			Option.fromNullishOr(document.activeElement),
			Option.filter(focused => focused.matches(ROW)),
			Option.flatMapNullishOr(focused => focused.closest('[data-key]')?.getAttribute('data-key'))
		)
		fillSheet(row)
		if (!sheet.isConnected) document.body.append(sheet)
		if (sheet.open) return
		sheet.showModal()
		// A list draws the menu of the row ? was pressed on a moment later.
		const drawn = observeByFrame(() => fillSheet(row))
		drawn.observe(root, {childList: true, subtree: true})
		sheet.addEventListener('close', drawn.disconnect, {once: true})
		// Its Escape is its own, never also the page's.
		sheet.addEventListener('close', HtmlSubscription.holdModal(sheet), {once: true})
	}

	const builtIn: readonly Entry[] = [
		{
			control: Option.none(),
			group: 'Actions',
			keys: ['?'],
			kind: 'Action',
			label: 'Keyboard shortcuts',
			mark: Option.none(),
			run: showShortcuts,
			terms: ''
		}
	]

	function run(index: number) {
		const entry = Array.get(MutableRef.get(shown), index)
		// A jump leaves its query behind, so the next screen is not narrowed by it; a row found by the app's own search keeps the list it was found in.
		if (!Option.exists(entry, found => found.group === 'Matches') || !Option.exists(commandField(), searches)) {
			clearQuery()
		}
		close()
		Option.map(commandField(), input => input.blur())
		Option.map(entry, found => found.run())
	}

	function draw() {
		// The chosen entry stays chosen while the list under it changes.
		const before = Array.get(MutableRef.get(shown), MutableRef.get(active))
		const field = commandField()
		const text = Option.match(field, {onNone: Function.constant(''), onSome: Struct.get('value')})
		// An app that wires its own search narrows its rows itself, so the bar keeps them as the app chose them.
		const matches = matching(MutableRef.get(all), text, {rowsFiltered: Option.exists(field, searches)})
		MutableRef.set(shown, matches)
		// The matches as options under their group's heading, each its mark, its label, and its keys or its kind; or No matches.
		if (Array.isReadonlyArrayEmpty(matches)) {
			const none = document.createElement('div')
			none.className = 'ui-menu-note'
			none.textContent = 'No matches'
			matchList.replaceChildren(none)
			choose(-1)
			return
		}
		matchList.replaceChildren(
			...Array.flatMap(matches, (entry, index) => {
				const row = document.createElement('div')
				row.className = 'ui-menu-item'
				row.id = `ui-palette-${index}`
				row.setAttribute('role', 'option')
				const label = document.createElement('span')
				label.textContent = entry.label
				const end = document.createElement('small')
				end.className = Array.isReadonlyArrayEmpty(entry.keys) ? 'ui-palette-kind' : 'ui-command-keys'
				// A row sits under its group's heading, so it carries no kind word.
				if (Array.isReadonlyArrayEmpty(entry.keys)) end.textContent = entry.kind === 'Row' ? '' : entry.kind
				else end.append(...Array.map(entry.keys, kbd))
				row.append(
					// An entry without a symbol keeps its label on the same edge.
					Option.getOrElse(entry.mark, () => {
						const space = document.createElement('i')
						space.className = 'ui-palette-blank'
						return space
					}),
					label,
					end
				)
				// Each group's first entry stands under its heading.
				if (
					pipe(
						matches,
						Array.get(Number.decrement(index)),
						Option.exists(above => above.group === entry.group)
					)
				) {
					return [row]
				}
				const heading = document.createElement('div')
				heading.className = 'ui-command-heading'
				heading.setAttribute('role', 'presentation')
				heading.textContent = entry.group
				return [heading, row]
			})
		)
		Array.forEach(elements(matchList, '[role="option"]'), (row, index) => {
			row.addEventListener('pointermove', () => {
				if (MutableRef.get(active) !== index) choose(index)
			})
			// The field keeps focus through a press, so the bar does not close before the entry runs.
			row.addEventListener('pointerdown', event => {
				event.preventDefault()
			})
			row.addEventListener('click', () => {
				run(index)
			})
		})
		choose(
			pipe(
				before,
				Option.flatMap(entry =>
					pipe(
						matches,
						Array.findFirstIndex(match =>
							Option.exists(entry.control, control => Option.contains(match.control, control))
						),
						Option.orElse(() =>
							Array.findFirstIndex(matches, match => match.kind === entry.kind && match.label === entry.label)
						)
					)
				),
				// A query chooses first its best match that only opens or moves, and none where every match writes.
				Option.orElse(() => Array.findFirstIndex(matches, match => !rowWrite(match))),
				Option.getOrElse(Function.constant(-1))
			)
		)
	}

	// What the page draws now: the list's rows, the bar's actions, the rows' own and the other apps.
	function collect() {
		const list = first(document, LIST)
		const elsewhere = Array.map(MutableRef.get(jumps), jump => ({
			jump,
			key: addressKey(new URL(jump.href, document.URL))
		}))
		const known = HashSet.fromIterable(Array.map(elsewhere, Struct.get('key')))
		// A row as an entry: its link's label, else its name cell, else what it says.
		const rows = pipe(
			elements(document, `.ui-shell:not([hidden]) > [data-pane] ${ROW}`),
			Array.filter(
				link =>
					HashSet.size(known) === 0 ||
					!(link instanceof HTMLAnchorElement) ||
					!HashSet.has(known, addressKey(new URL(link.href)))
			),
			Array.map(link => {
				const item = Option.fromNullishOr(link.closest('[role="listitem"]'))
				return {
					control: Option.some<Element>(link),
					group: Predicate.isNull(link.closest(LIST)) ? 'On this page' : 'Matches',
					keys: [],
					kind: 'Row',
					label: pipe(
						Option.some(nameOf(link)),
						Option.filter(String.isNonEmpty),
						Option.orElse(() =>
							pipe(
								item,
								Option.flatMap(found => first(found, '[data-name]')),
								Option.orElse(() => item),
								Option.map(nameOf)
							)
						),
						Option.getOrElse(Function.constant(''))
					),
					mark: Option.flatMap(item, markOf),
					run: () => {
						link.focus()
						// One the page draws only once it is open, such as a route on a folded front page, takes focus there.
						if (!link.checkVisibility() && link instanceof HTMLAnchorElement) {
							settleRow(new URL(link.href), ARRIVAL_FRAMES)
						}
						link.click()
					},
					terms: link.getAttribute('data-terms') ?? ''
				} satisfies Entry
			})
		)
		const actions = pipe(
			elements(document, '.ui-shell > .ui-bar > .ui-bar-end'),
			// A page under a reader keeps its actions to itself, so none acts on what is out of sight.
			Array.filter(bar => bar.checkVisibility()),
			Array.flatMap(bar =>
				elements(
					bar,
					`:is(button, a[href]):not(:disabled, [popovertarget], [popover] *, [data-back], [data-command] *, ${DESTRUCTIVE}), [data-menu] [data-menu-item]:not(:disabled, .ui-account *, ${DESTRUCTIVE})`
				)
			),
			Array.map(
				element =>
					({
						control: Option.none(),
						group: 'Actions',
						keys: [],
						kind: 'Action',
						// A menu's or filter's item reads with its group's name, such as Sort › Newest.
						label: pipe(
							element.closest('[data-menu], [role="group"][aria-label]'),
							Option.fromNullishOr,
							Option.map(nameOf),
							Option.filter(name => String.isNonEmpty(name) && name !== 'More' && name !== 'Actions'),
							Option.match({onNone: () => nameOf(element), onSome: name => `${name} › ${nameOf(element)}`})
						),
						mark: markOf(element),
						run: () => element.click(),
						terms: ''
					}) satisfies Entry
			)
		)
		// A row's own write, such as Approve or End beside its link, named for its item; toggles stay on the row. A destructive control, such as Deny or Delete, is never a command: it stays where the eye is on its item.
		const rowActions = pipe(
			list,
			Option.match({
				onNone: Array.empty<HTMLElement>,
				onSome: pane =>
					elements(
						pane,
						`[role="listitem"] button[aria-label]:not(:disabled, [data-row-link], [popovertarget], [aria-expanded], [aria-pressed], ${DESTRUCTIVE})`
					)
			}),
			Array.map(
				element =>
					({
						control: Option.some<Element>(element),
						group: 'Actions',
						keys: [],
						kind: 'Action',
						label: nameOf(element),
						mark: markOf(element),
						run: () => element.click(),
						terms: ''
					}) satisfies Entry
			)
		)
		// The other apps, each opening with its command bar.
		const otherApps = pipe(
			WEB_APPS,
			Array.filter(app => appHref(app) !== `${location.origin}/`),
			Array.map(
				app =>
					({
						control: Option.none(),
						group: 'Apps',
						keys: [],
						kind: 'App',
						label: APP_TITLES[app],
						mark: appImage(app),
						run: () => location.assign(appHref(app, `/${ARRIVE}`)),
						terms: ''
					}) satisfies Entry
			)
		)
		// What other pages hold, each named with its app; one this page draws too is named here alone.
		const routes = Array.map(elsewhere, found => {
			const app = pipe(
				APP_TITLES,
				Record.get<string>(found.jump.app),
				Option.getOrElse(() => found.jump.app)
			)
			return {
				control: Option.none(),
				group: 'Routes',
				keys: [],
				kind: app,
				label: found.jump.label,
				mark: appImage(found.jump.app),
				run: () => {
					// The page's router follows a link pressed anywhere in it.
					const link = document.createElement('a')
					link.href = found.jump.href
					document.body.append(link)
					settleRow(new URL(link.href), ARRIVAL_FRAMES)
					link.click()
					link.remove()
				},
				terms: app
			} satisfies Entry
		})
		// Every entry once, in the order collected, each with a name. An action both columns draw is one entry; two rows of the same name, such as two notes of one title, and their own writes stay two.
		MutableRef.set(
			all,
			pipe(
				Array.dedupeWith(
					[...actions, ...rowActions, ...builtIn, ...otherApps],
					(one, other) => Option.isNone(one.control) && one.kind === other.kind && one.label === other.label
				),
				Array.prependAll(rows),
				Array.appendAll(routes),
				Array.filter(entry => String.isNonEmpty(entry.label))
			)
		)
		draw()
	}

	function open() {
		Option.map(commandField(), input => {
			if (document.activeElement !== input) input.focus()
			if (document.documentElement.hasAttribute('data-command-open')) return
			if (!panel.isConnected) document.body.append(scrim, panel)
			document.documentElement.setAttribute('data-command-open', '')
			panel.hidden = false
			scrim.hidden = false
			input.setAttribute('role', 'combobox')
			input.setAttribute('aria-controls', 'ui-palette-list')
			input.setAttribute('aria-expanded', 'true')
			// A fresh bar chooses its first entry, not the last query's.
			MutableRef.set(shown, Array.empty())
			MutableRef.set(active, 0)
			collect()
			MutableRef.set(release, HtmlSubscription.holdModal(panel))
			// What the page draws while the bar is open, such as rows a search just brought, joins the entries.
			const observer = observeByFrame(collect)
			observer.observe(root, {
				attributeFilter: ['aria-current', 'aria-pressed', 'disabled'],
				childList: true,
				subtree: true
			})
			MutableRef.set(watching, Option.some(observer))
		})
	}

	// ↓ and ↑ choose the next or previous entry, round the ends; with none chosen, ↓ starts at the first and ↑ at the last.
	function stepChosen(event: KeyboardEvent, by: number) {
		event.preventDefault()
		const count = MutableRef.get(shown).length
		if (count === 0) return
		const chosen = MutableRef.get(active)
		choose(Number.remainder((chosen >= 0 ? chosen + by : Number.min(0, by)) + count, count))
	}

	// What each key does in the open bar's field.
	const fieldKeys: Readonly<Record<string, (event: KeyboardEvent, input: HTMLInputElement) => void>> = {
		'?': event => {
			event.preventDefault()
			showShortcuts()
		},
		ArrowDown: event => stepChosen(event, 1),
		ArrowUp: event => stepChosen(event, -1),
		// Enter runs the chosen entry; with none chosen, as when every match writes, it waits for an arrow.
		Enter: event => {
			event.preventDefault()
			if (MutableRef.get(active) >= 0) run(MutableRef.get(active))
		},
		// A field with text clears first, as a search field does by itself; an empty one closes the bar.
		Escape: (event, input) => {
			if (String.isNonEmpty(input.value)) return
			event.preventDefault()
			leave()
		}
	}

	function onFieldKey(event: KeyboardEvent) {
		if (
			!(event.target instanceof HTMLInputElement) ||
			!event.target.matches(FIELD) ||
			event.isComposing ||
			event.key === 'Process'
		) {
			return
		}
		if (!document.documentElement.hasAttribute('data-command-open')) {
			if (event.key === 'ArrowDown' || event.key === 'Enter') open()
			return
		}
		const input = event.target
		pipe(
			fieldKeys,
			Record.get(event.key),
			Option.map(press => press(event, input))
		)
	}

	function onFocusIn(event: FocusEvent) {
		if (event.target instanceof Element && event.target.matches(FIELD)) {
			if (!document.documentElement.hasAttribute('data-command-open')) {
				const element = Option.filter(
					Option.fromNullishOr(event.relatedTarget),
					(found): found is HTMLElement => found instanceof HTMLElement
				)
				MutableRef.set(
					origin,
					Option.some({
						address: pipe(
							element,
							Option.filter(found => found.matches('a[href]')),
							Option.map(link => new URL(link.getAttribute('href') ?? '', document.URL))
						),
						element,
						// Folded, a list scrolls with its page.
						scrolls: pipe(
							elements(document, '[data-scroll]'),
							Array.filter(scroller => scroller.checkVisibility()),
							Array.flatMap(scroller => [scroller, scrollerOf(scroller)]),
							Array.dedupe,
							Array.map(scroller => ({scroller, top: scroller.scrollTop}))
						)
					})
				)
			}
			// Tab only passes through: the bar opens over the page once something is typed, or by Enter or ↓.
			if (!MutableRef.get(tabbed)) open()
			return
		}
		// Focus that leaves the field and the panel closes the bar.
		if (
			document.documentElement.hasAttribute('data-command-open') &&
			event.target instanceof Node &&
			!panel.contains(event.target)
		) {
			close()
		}
	}

	function onInput(event: Event) {
		if (!(event.target instanceof HTMLInputElement) || !event.target.matches(FIELD)) return
		if (!document.documentElement.hasAttribute('data-command-open')) {
			// A query cleared leaves the bar closed.
			if (String.isEmpty(event.target.value)) return
			open()
		}
		// A new query chooses its best match.
		MutableRef.set(shown, Array.empty())
		draw()
	}

	function onPress(event: MouseEvent) {
		if (!(event.target instanceof Element)) return
		if (Predicate.isNotNull(event.target.closest('[data-shortcuts-open]'))) showShortcuts()
		if (Predicate.isNotNull(event.target.closest('[data-search-clear]'))) clearQuery()
	}

	// What each key does outside text fields, held sheets and menus; none leaves the key to the page.
	const keys: Readonly<Record<string, (event: KeyboardEvent) => Option.Option<void>>> = {
		'/': event => {
			if (event.repeat) return Option.none()
			open()
			return Option.some(undefined)
		},
		// A page without the field has no rows either, so nothing to list.
		'?': () => Option.map(first(document, FIELD), showShortcuts),
		ArrowDown: () => stepRow(1),
		ArrowLeft: () => (document.activeElement?.matches(ROW) === true ? back() : Option.none()),
		ArrowUp: () => stepRow(-1),
		// With nothing to go back to, it clears the query a list is still narrowed by.
		Escape: event =>
			typing(event) || event.defaultPrevented
				? Option.none()
				: Option.orElse(back(), () =>
						// The list is whole again, and the keyboard where it was before the search.
						Option.map(clearQuery(), () => {
							Option.map(MutableRef.get(origin), from => {
								if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
								returnTo(from)
							})
						})
					),
		j: () => stepRow(1),
		k: () => stepRow(-1)
	}

	function onAnyKey(event: KeyboardEvent) {
		MutableRef.set(tabbed, event.key === 'Tab')
	}

	// A press outside an open menu closes it and does nothing else; the button that opened it closes it by itself.
	function onAnyPress(event: PointerEvent) {
		MutableRef.set(tabbed, false)
		for (const type of PRESSES) removeEventListener(type, swallow, true)
		const menus = elements(document, ':is([popover="auto"], [data-list-menu]):popover-open')
		const target = event.target instanceof Element ? event.target : document.body
		if (
			event.button !== 0 ||
			Array.isReadonlyArrayEmpty(menus) ||
			Array.some(
				menus,
				menu => menu.contains(target) || Predicate.isNotNull(target.closest(`[popovertarget="${CSS.escape(menu.id)}"]`))
			)
		) {
			return
		}
		for (const type of PRESSES) addEventListener(type, swallow, {capture: true, once: true})
	}

	// App keys come first: a key a screen already took, such as its own Escape, is not taken again.
	function onKeyDown(event: KeyboardEvent) {
		if (event.isComposing || (event.defaultPrevented && event.key !== 'Escape')) return
		// A chord types nothing, so it works from a field as well, before the browser takes Ctrl+K for its own search.
		if (paletteKeys(event)) {
			event.preventDefault()
			open()
			return
		}
		if (event.ctrlKey || event.metaKey || event.altKey) return
		if (sliding(event) || (event.key !== 'Escape' && typing(event))) return
		// A sheet, menu or popover holds the keys while it is open.
		if (Predicate.isNotNull(document.querySelector('dialog:modal, :popover-open'))) return
		if (
			pipe(
				Record.get(keys, event.key),
				Option.flatMap(press => press(event)),
				Option.isSome
			)
		) {
			event.preventDefault()
		}
	}

	sheet.addEventListener('click', event => {
		if (event.target === sheet) sheet.close()
	})
	scrim.addEventListener('click', leave)
	addEventListener('keydown', onAnyKey, true)
	addEventListener('pointerdown', onAnyPress, true)
	document.addEventListener('focusin', onFocusIn)
	document.addEventListener('input', onInput)
	document.addEventListener('keydown', onFieldKey)
	addEventListener('keydown', onKeyDown)
	root.addEventListener('mousedown', onHold)
	root.addEventListener('click', onPress)
	root.addEventListener('click', onBack)
	if (options.arrived) requestAnimationFrame(open)
	return () => {
		removeEventListener('keydown', onKeyDown)
		removeEventListener('keydown', onAnyKey, true)
		removeEventListener('pointerdown', onAnyPress, true)
		for (const type of PRESSES) removeEventListener(type, swallow, true)
		document.removeEventListener('focusin', onFocusIn)
		document.removeEventListener('input', onInput)
		document.removeEventListener('keydown', onFieldKey)
		root.removeEventListener('mousedown', onHold)
		root.removeEventListener('click', onPress)
		root.removeEventListener('click', onBack)
		close()
		panel.remove()
		scrim.remove()
		sheet.remove()
	}
}

// One installation per page, however many views it mounts.
const installed = MutableRef.make(false)

// The command bar and the keys every app shares: rows walk with ↑↓ or j and k and open with Enter, Escape and ← go back, and ? lists them.
export function layerKeyboard(root: HTMLElement) {
	const arrived = location.hash === ARRIVE
	if (arrived) history.replaceState(history.state, '', `${location.pathname}${location.search}`)
	return Layer.effectDiscard(
		Effect.acquireRelease(
			Effect.sync(() => {
				if (MutableRef.get(installed)) return Function.constVoid
				MutableRef.set(installed, true)
				const uninstall = install(root, {arrived})
				return () => {
					MutableRef.set(installed, false)
					uninstall()
				}
			}),
			cleanup => Effect.sync(cleanup)
		)
	)
}
