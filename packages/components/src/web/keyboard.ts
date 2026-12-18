import {
	Array,
	Effect,
	Function,
	Layer,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	String,
	Struct,
	pipe
} from 'effect'

import magnifyingGlassSvg from '@phosphor-icons/core/regular/magnifying-glass.svg'
import {HtmlSubscription} from 'effect/ui/html'

import {observeByFrame} from './layout.ts'

import {APP_NAMES, APP_PORTS, APP_TITLES, SERVICE_NAMES} from '#src/shared/apps.gen.ts'
import {appMarks} from '#src/shared/marks.ts'

// A page opened from another app's palette arrives with the palette open, so the next keys name its row.
const ARRIVE = '#palette'
const ROW = '[data-row-link]'
const LIST = '[data-pane="list"]'
const SEARCH = '[role="search"] > input'
// The most a query draws; more matches wait for a narrower one.
const SHOWN = 50

// What the palette offers: a row of the current list, an action on this page or on one of its rows, a page of this app or another app, collected in that order.
export type Entry = {
	// The control a row, or a row's own write, runs: two of one name stay two, and the chosen one stays chosen as the page redraws.
	readonly control: Option.Option<Element>
	readonly kind: string
	readonly label: string
	readonly mark: Option.Option<Node>
	readonly run: () => void
}

const apple = String.includes(navigator.platform, 'Mac') || String.startsWith(navigator.platform, 'iP')

// ⌘K, or Ctrl+K off Apple, where ⌘ is Ctrl.
function paletteKeys(event: KeyboardEvent) {
	return (
		(apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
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

// The symbol or picture an element already draws, for its entry.
function markOf(element: Element) {
	return Option.map(first(element, '[style*="--icon"], img[alt=""]'), mark => mark.cloneNode(true))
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

// Another app's address: its subdomain in place of this one's, or on a host without a domain, its port.
function appOrigin(app: string, port: number) {
	const labels = String.split(location.host, '.')
	return pipe(
		Array.head(labels),
		Option.filter(label => labels.length > 1 && Array.contains(SERVICE_NAMES, label)),
		Option.match({
			onNone: () => `${location.protocol}//${location.hostname}:${port}`,
			onSome: () => `${location.protocol}//${Array.join([app, ...Array.drop(labels, 1)], '.')}`
		})
	)
}

// The column the keys act on: the one holding focus, else the one showing with rows, the list first.
function activePane() {
	const panes = Array.filter(elements(document, '[data-pane]'), pane => pane.checkVisibility())
	return Option.firstSomeOf([
		Option.flatMap(Option.fromNullishOr(document.activeElement), active =>
			Array.findFirst(panes, pane => pane.contains(active))
		),
		Array.findFirst(panes, pane => Option.isSome(first(pane, ROW))),
		Array.head(panes)
	])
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

// An address as the page keeps it: its path and its search in any order.
function addressKey(url: URL) {
	return `${url.pathname}?${pipe([...url.searchParams], Array.map(String.String), Array.sort(Order.String), Array.join('&'))}`
}

// The page moves a frame or more after Back; the row whose address it left is looked for once it has.
function settleBack(left: URL, frames: number) {
	requestAnimationFrame(() => {
		if (document.URL === left.href && frames > 0) {
			settleBack(left, Number.decrement(frames))
			return
		}
		requestAnimationFrame(() => {
			pipe(
				elements(document, 'a[data-row-link][href]'),
				Array.findFirst(
					link =>
						link.checkVisibility() && addressKey(new URL(link.getAttribute('href') ?? '', left)) === addressKey(left)
				),
				Option.map(focusRow)
			)
		})
	})
}

// j and k walk the column's rows across its groups; from outside them they start at the open row.
function stepRow(step: number) {
	return Option.flatMap(activePane(), pane => {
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
	})
}

// What each key does outside text fields, held sheets and menus; none leaves the key to the page.
const KEYS: Readonly<Record<string, (event: KeyboardEvent) => Option.Option<void>>> = {
	// `/` focuses the column's search field, where it has one.
	'/': event =>
		pipe(
			elements(
				Option.getOrElse(activePane(), () => document.body),
				SEARCH
			),
			Array.findFirst(input => input.checkVisibility() && !event.repeat),
			Option.map(input => {
				input.focus()
				if (input instanceof HTMLInputElement) input.select()
			})
		),
	// Escape from an empty search field returns to its rows; elsewhere it backs out of the open item, returning focus to its row.
	Escape: event =>
		pipe(
			document.activeElement,
			Option.fromNullishOr,
			Option.filter(
				(element): element is HTMLInputElement => element instanceof HTMLInputElement && element.matches(SEARCH)
			),
			Option.match({
				onNone: () => {
					if (typing(event) || event.defaultPrevented) return Option.none()
					// The open row, read before Back closes it.
					const opened: Option.Option<HTMLElement> = Option.flatMap(first(document, LIST), homeRow)
					// An open item's Back, or a reader's, which covers the whole page.
					const backed = Option.map(first(document, ':is([data-app][data-open], [data-reader]) [data-back]'), back =>
						back.click()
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
				},
				onSome: field => {
					// A field with text clears first, as a search field does by itself.
					if (String.isNonEmpty(field.value)) return Option.none()
					pipe(
						field.closest<HTMLElement>('[data-pane]'),
						Option.fromNullishOr,
						Option.flatMap(homeRow),
						Option.match({onNone: () => field.blur(), onSome: focusRow})
					)
					return Option.some(undefined)
				}
			})
		),
	j: () => stepRow(1),
	k: () => stepRow(-1)
}

// The entries a query keeps, best first: its start, a word's start, inside the name, or its letters in order; then shorter names. Ties keep the collected order, as an empty query does.
function matching(all: readonly Entry[], text: string) {
	const query = String.toLowerCase(String.trim(text))
	if (String.isEmpty(query)) return Array.take(all, SHOWN)
	return pipe(
		all,
		Array.map(entry => {
			const name = String.toLowerCase(entry.label)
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
				score => ({entry, key: [score, name.length] as const})
			)
		}),
		Array.getSomes,
		Array.sortWith(Struct.get('key'), Order.Tuple([Order.Number, Order.Number])),
		Array.take(SHOWN),
		Array.map(Struct.get('entry'))
	)
}

// The palette's parts: the dialog, its search bar and the list its entries draw in.
function paletteParts() {
	const dialog = document.createElement('dialog')
	dialog.className = 'ui-dialog ui-palette'
	dialog.setAttribute('aria-label', 'Go to')
	const search = document.createElement('label')
	search.className = 'ui-search'
	const glass = document.createElement('span')
	glass.className = 'ui-icon'
	glass.setAttribute('aria-hidden', 'true')
	glass.style.setProperty('--icon', `url("${magnifyingGlassSvg}")`)
	glass.style.setProperty('--size', '14px')
	const field = document.createElement('input')
	field.type = 'text'
	field.placeholder = 'Go to an app, row or action'
	field.autocomplete = 'off'
	field.spellcheck = false
	field.enterKeyHint = 'go'
	field.setAttribute('autocapitalize', 'none')
	field.setAttribute('role', 'combobox')
	field.setAttribute('aria-autocomplete', 'list')
	field.setAttribute('aria-expanded', 'true')
	field.setAttribute('aria-controls', 'ui-palette-list')
	field.setAttribute('aria-label', 'Go to')
	const hint = document.createElement('kbd')
	hint.className = 'ui-kbd'
	hint.setAttribute('aria-hidden', 'true')
	hint.textContent = 'esc'
	search.append(glass, field, hint)
	const list = document.createElement('div')
	list.className = 'ui-palette-list'
	list.id = 'ui-palette-list'
	list.setAttribute('role', 'listbox')
	list.setAttribute('aria-label', 'Matches')
	dialog.append(search, list)
	return {dialog, field, list}
}

// The matches as options, each its mark, its label and its kind, or No matches.
function drawMatches(parts: ReturnType<typeof paletteParts>, matches: readonly Entry[]) {
	if (Array.isReadonlyArrayEmpty(matches)) {
		const none = document.createElement('div')
		none.className = 'ui-menu-note'
		none.textContent = 'No matches'
		parts.list.replaceChildren(none)
		parts.field.removeAttribute('aria-activedescendant')
		return []
	}
	const rows = Array.map(matches, (entry, index) => {
		const row = document.createElement('div')
		row.className = 'ui-menu-item'
		row.id = `ui-palette-${index}`
		row.setAttribute('role', 'option')
		const label = document.createElement('span')
		label.textContent = entry.label
		const kind = document.createElement('small')
		kind.className = 'ui-palette-kind'
		kind.textContent = entry.kind
		row.append(
			// An entry without a symbol keeps its label on the same edge.
			Option.getOrElse(entry.mark, () => {
				const space = document.createElement('i')
				space.className = 'ui-palette-blank'
				return space
			}),
			label,
			kind
		)
		return row
	})
	parts.list.replaceChildren(...rows)
	return rows
}

// The option at `index` chosen, and the field pointing at it.
function markChosen(parts: ReturnType<typeof paletteParts>, index: number) {
	const options = elements(parts.list, '[role="option"]')
	Array.forEach(options, (option, at) => {
		option.setAttribute('aria-selected', at === index ? 'true' : 'false')
	})
	return pipe(
		options,
		Array.get(index),
		Option.map(option => {
			parts.field.setAttribute('aria-activedescendant', option.id)
			return option
		})
	)
}

// The other apps, each opening with its palette.
function otherApps() {
	return pipe(
		APP_NAMES,
		Array.filter(app => appOrigin(app, APP_PORTS[app]) !== location.origin),
		Array.map(
			app =>
				({
					control: Option.none(),
					kind: 'App',
					label: APP_TITLES[app],
					// A new app has no mark until its artwork is drawn.
					mark: pipe(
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
					),
					run: () => location.assign(`${appOrigin(app, APP_PORTS[app])}/${ARRIVE}`)
				}) satisfies Entry
		)
	)
}

// Every entry once, in the order collected, each with a name. An action both columns draw is one entry; two rows of the same name, such as two saves of one title, and their own writes stay two.
function entriesOf(found: readonly Entry[]) {
	return pipe(
		found,
		Array.filter(entry => String.isNonEmpty(entry.label)),
		Array.dedupeWith((one, other) => Option.isNone(one.control) && one.kind === other.kind && one.label === other.label)
	)
}

// The palette as it opens with `query` typed over `entries` and the other apps, the best match chosen, drawn still and open in place for the gallery.
export function stillPalette(query: string, entries: readonly Omit<Entry, 'run'>[]) {
	const parts = paletteParts()
	parts.field.value = query
	drawMatches(
		parts,
		matching(entriesOf([...Array.map(entries, entry => ({...entry, run: Function.constVoid})), ...otherApps()]), query)
	)
	markChosen(parts, 0)
	parts.dialog.setAttribute('open', '')
	return parts.dialog
}

// Back, pressed or reached by Escape, returns focus to the row that opened what it leaves, such as a run's row after its trace, wherever that row is drawn once the page has moved.
function onBack(event: MouseEvent) {
	if (!(event.target instanceof Element) || Predicate.isNull(event.target.closest('[data-back]'))) return
	settleBack(new URL(document.URL), 30)
}

// ⌘K (Ctrl+K off Apple) opens the palette over any app: one field over the entries it matches, arrows choose, Enter runs, Escape closes.
function install(root: HTMLElement, options: {readonly arrived: boolean}) {
	const parts = paletteParts()

	const all = MutableRef.make(Array.empty<Entry>())
	const shown = MutableRef.make(Array.empty<Entry>())
	const active = MutableRef.make(0)
	const release = MutableRef.make(Function.constVoid)

	function choose(index: number) {
		MutableRef.set(active, index)
		Option.map(markChosen(parts, index), option => {
			option.scrollIntoView({block: 'nearest'})
		})
	}

	function close() {
		if (parts.dialog.open) parts.dialog.close()
	}

	function run(index: number) {
		const entry = Array.get(MutableRef.get(shown), index)
		close()
		Option.map(entry, found => found.run())
	}

	function draw() {
		// The chosen entry stays chosen while the list under it changes.
		const before = Array.get(MutableRef.get(shown), MutableRef.get(active))
		const matches = matching(MutableRef.get(all), parts.field.value)
		MutableRef.set(shown, matches)
		const rows = drawMatches(parts, matches)
		if (Array.isReadonlyArrayEmpty(rows)) return
		Array.forEach(rows, (row, index) => {
			row.addEventListener('pointermove', () => {
				if (MutableRef.get(active) !== index) choose(index)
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
				Option.getOrElse(Function.constant(0))
			)
		)
	}

	// What the page draws now: the list's rows, the showing columns' bar actions and menus, the sidebar's pages and the other apps.
	function collect() {
		const rows = pipe(
			first(document, LIST),
			Option.match({onNone: Array.empty<HTMLElement>, onSome: pane => elements(pane, ROW)}),
			Array.map(link => {
				const item = Option.fromNullishOr(link.closest('[role="listitem"]'))
				return {
					control: Option.some<Element>(link),
					kind: 'Row',
					// The link's label, else the row's name cell, else what the row says.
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
						link.click()
					}
				} satisfies Entry
			})
		)
		const actions = pipe(
			elements(document, '[data-pane] > header'),
			// A folded column's actions wait until it shows, so none acts on an item out of sight.
			Array.filter(bar => bar.checkVisibility()),
			Array.flatMap(bar =>
				elements(
					bar,
					// The bar's own palette button is where the palette came from, not an action in it; account actions, such as Sign out, live only in the account menu.
					':is(button, a[href]):not(:disabled, [popovertarget], [popover] *, [data-palette-open], [data-account] *), [data-menu] [data-menu-item]:not(:disabled, [data-account] *)'
				)
			),
			Array.map(
				element =>
					({
						control: Option.none(),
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
						run: () => element.click()
					}) satisfies Entry
			)
		)
		// A row's own write, such as Approve or End beside its link, named for its item; disclosure and toggles stay on the row.
		const rowActions = pipe(
			first(document, LIST),
			Option.match({
				onNone: Array.empty<HTMLElement>,
				onSome: pane =>
					elements(
						pane,
						'[role="listitem"] button[aria-label]:not(:disabled, [data-row-link], [popovertarget], [aria-expanded], [aria-pressed])'
					)
			}),
			Array.map(
				element =>
					({
						control: Option.some<Element>(element),
						kind: 'Action',
						label: nameOf(element),
						mark: markOf(element),
						run: () => element.click()
					}) satisfies Entry
			)
		)
		const pages = Array.map(
			elements(document, 'nav[popover] [data-menu-item]:not([aria-current="page"])'),
			link =>
				({
					control: Option.none(),
					kind: 'Page',
					label: nameOf(link),
					mark: markOf(link),
					run: () => link.click()
				}) satisfies Entry
		)
		MutableRef.set(all, entriesOf([...rows, ...actions, ...rowActions, ...pages, ...otherApps()]))
		draw()
	}

	// What the page draws while the palette is open, such as rows a read just brought, joins the entries.
	const observer = observeByFrame(collect)

	function open() {
		if (parts.dialog.open) return
		if (!parts.dialog.isConnected) document.body.append(parts.dialog)
		parts.field.value = ''
		// A fresh palette chooses its first entry, not the last query's.
		MutableRef.set(shown, Array.empty())
		MutableRef.set(active, 0)
		collect()
		parts.dialog.showModal()
		parts.field.focus()
		MutableRef.set(release, HtmlSubscription.holdModal(parts.dialog))
		observer.observe(root, {
			attributeFilter: ['aria-current', 'aria-pressed', 'disabled'],
			childList: true,
			subtree: true
		})
	}

	function onFieldKey(event: KeyboardEvent) {
		if (event.isComposing || event.key === 'Process') return
		const count = MutableRef.get(shown).length
		// The keys that opened the palette close it again.
		if (paletteKeys(event)) {
			event.preventDefault()
			close()
			return
		}
		if (event.key === 'Enter') {
			event.preventDefault()
			run(MutableRef.get(active))
			return
		}
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
		event.preventDefault()
		if (count === 0) return
		choose(Number.remainder(MutableRef.get(active) + (event.key === 'ArrowDown' ? 1 : Number.decrement(count)), count))
	}

	// A new query chooses its best match.
	function onInput() {
		MutableRef.set(shown, Array.empty())
		draw()
	}

	function onClose() {
		observer.disconnect()
		MutableRef.get(release)()
		MutableRef.set(release, Function.constVoid)
	}

	// A press on the scrim, outside the dialog's box, closes it.
	function onScrim(event: MouseEvent) {
		if (event.target === parts.dialog) close()
	}

	// A control that names the palette, such as the list bar's, opens it.
	function onPress(event: MouseEvent) {
		if (event.target instanceof Element && Predicate.isNotNull(event.target.closest('[data-palette-open]'))) open()
	}

	// App keys come first: a key a screen already took, such as its own `/` or Escape, is not taken again.
	function onKeyDown(event: KeyboardEvent) {
		// A screen's own Escape, such as closing its search, still leaves an empty field for its rows.
		if (event.isComposing || (event.defaultPrevented && event.key !== 'Escape')) return
		// A chord types nothing, so it opens the palette from a field as well, before the browser takes Ctrl+K for its own search.
		if (paletteKeys(event)) {
			event.preventDefault()
			open()
			return
		}
		if (event.ctrlKey || event.metaKey || event.altKey) return
		if (event.key !== 'Escape' && typing(event)) return
		// A sheet, menu or popover holds the keys while it is open.
		if (Predicate.isNotNull(document.querySelector('dialog:modal, :popover-open'))) return
		if (Option.isSome(Option.flatMap(Option.fromUndefinedOr(KEYS[event.key]), press => press(event)))) {
			event.preventDefault()
		}
	}

	parts.field.addEventListener('keydown', onFieldKey)
	parts.field.addEventListener('input', onInput)
	parts.dialog.addEventListener('close', onClose)
	parts.dialog.addEventListener('click', onScrim)
	addEventListener('keydown', onKeyDown)
	root.addEventListener('click', onPress)
	root.addEventListener('click', onBack)
	if (options.arrived) open()
	return () => {
		removeEventListener('keydown', onKeyDown)
		root.removeEventListener('click', onPress)
		root.removeEventListener('click', onBack)
		parts.field.removeEventListener('keydown', onFieldKey)
		parts.field.removeEventListener('input', onInput)
		parts.dialog.removeEventListener('click', onScrim)
		close()
		parts.dialog.removeEventListener('close', onClose)
		onClose()
		parts.dialog.remove()
	}
}

// One installation per page, however many views it mounts.
const installed = MutableRef.make(false)

// The palette and the table keys every app shares: every table walks with j and k, opens with Enter, backs out with Escape and searches with `/`.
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
