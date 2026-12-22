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
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {HtmlSubscription} from 'effect/ui/html'

import {observeByFrame} from './layout.ts'
import {appHref} from './links.ts'
import {DESTRUCTIVE, PRESSES, swallow} from './menu.ts'
import {APPLE, keyLabel} from './platform.ts'

import {APP_NAMES, APP_TITLES} from '#src/shared/apps.gen.ts'
import {appMarks} from '#src/shared/marks.ts'

// A page opened from another app's palette arrives with the palette open, so the next keys name its row.
const ARRIVE = '#palette'
const ROW = '[data-row-link]'
const FOLDS = '[role="listitem"] [aria-expanded]'
const MOVE_LABEL = 'Move through the rows'
const LIST = '[data-pane="list"]'
// The bar's field, which grows into the command bar.
const FIELD = '[data-command] input'
// The general line the ? sheet replaces with each section's G letter.
const JUMP_LABEL = 'Jump to a section'
const SIDEBAR_LABEL = 'Toggle the sidebar'
const UNDO_LABEL = 'Undo the last delete'
// The most a query draws; more matches wait for a narrower one.
const SHOWN = 50
// Where the window is wide enough for the sidebar's own column.
const WIDE = '(width >= 1100px)'
// The theme chosen in the account menu, kept per browser.
const THEME_KEY = 'deslop:theme'
// How long after G its letter still jumps.
const JUMP_MS = 1500

// The command bar's groups, in the order they stand: what needs a look, the list's rows, the app's sections, actions, then the other apps.
export type Group = typeof Group.Type
export const Group = Schema.Literals(['Needs a look', 'Matches', 'Go to', 'Actions', 'Apps'])

// What a key asks of the focused row's fold.
export type FoldIntent = typeof FoldIntent.Type
export const FoldIntent = Schema.Literals(['open', 'close', 'toggle'])

// What the command bar offers: a row of the current list, an action on this page or on one of its rows, a section of this app or another app.
export type Entry = {
	// The control a row, or a row's own write, runs: two of one name stay two, and the chosen one stays chosen as the page redraws.
	readonly control: Option.Option<Element>
	readonly group: Group
	// The keys that do the same without the bar, such as `G M`.
	readonly keys: readonly string[]
	readonly kind: string
	readonly label: string
	readonly mark: Option.Option<Node>
	readonly run: () => void
}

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

// ⌘\, or Ctrl+\ off Apple devices: the sidebar's chord.
function sidebarKeys(event: KeyboardEvent) {
	return (APPLE ? event.metaKey : event.ctrlKey) && event.key === '\\'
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

// The focused row's item, with its fold where it has one, such as an app's processes.
function focusedRow() {
	return pipe(
		Option.fromNullishOr(document.activeElement),
		Option.filter((element): element is HTMLElement => element instanceof HTMLElement && element.matches(ROW)),
		Option.map(link => ({
			fold: Option.fromNullishOr(
				(link.closest('[role="listitem"]') ?? link.parentElement)?.querySelector<HTMLElement>('button[aria-expanded]')
			),
			link
		}))
	)
}

// Space toggles the focused row's fold; → opens it and ← closes it, each doing nothing where the row is already so.
function fold(want: FoldIntent) {
	return Option.flatMap(focusedRow(), row =>
		Option.flatMap(row.fold, button => {
			const open = button.getAttribute('aria-expanded') === 'true'
			if ((want === 'open' && open) || (want === 'close' && !open)) return Option.none()
			button.click()
			// The fold redraws its row; focus stays on the row's link.
			requestAnimationFrame(() => {
				if (row.link.isConnected) row.link.focus({preventScroll: true})
			})
			return Option.some(undefined)
		})
	)
}

// The row an element stands in, or the row whose opened part holds it, such as a member's Remove.
function rowOf(element: Element) {
	return Option.fromNullishOr(
		element.closest('[data-row-more]')?.previousElementSibling ?? element.closest('[role="listitem"]')
	)
}

// Fold the open row, else back out of the open item or a reader, returning focus to its row: Escape's and ←'s second meaning.
function back() {
	// The open row holding focus folds first, then focus stands on its link. A row open elsewhere stays open: Escape away from it means back. With focus on the page, as Safari leaves it after a click, the list's one open row folds.

	const folded = Option.map(
		Predicate.isNull(document.activeElement) || document.activeElement === document.body
			? pipe(
					first(document, LIST),
					Option.map(list =>
						Array.filter(
							elements(list, '[role="listitem"] button[aria-expanded="true"]'),
							button => button.checkVisibility() && Predicate.isNull(button.closest('[data-verdict]'))
						)
					),
					Option.filter(open => open.length === 1),
					Option.flatMap(Array.head)
				)
			: pipe(
					Option.fromNullishOr(document.activeElement),
					Option.flatMap(rowOf),
					Option.flatMap(item => first(item, 'button[aria-expanded="true"]')),
					Option.filter(button => button.checkVisibility())
				),
		button => {
			const item = rowOf(button)
			button.click()
			requestAnimationFrame(() => {
				pipe(
					item,
					Option.filter(Struct.get('isConnected')),
					Option.flatMap(found => first(found, ROW)),
					Option.orElse(() => Option.filter(Option.some(button), Struct.get('isConnected'))),
					Option.map(target => target.focus({preventScroll: true}))
				)
			})
		}
	)
	if (Option.isSome(folded)) return folded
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

// The visible control of the list's view switch at `index`, such as CPU · RAM · Disk.
function viewAt(index: number) {
	return pipe(
		first(document, `${LIST} > header`),
		Option.map(header => elements(header, '.ui-segmented > :is(a, button)')),
		Option.flatMap(Array.get(index)),
		Option.filter(control => control.checkVisibility()),
		Option.map(control => control.click())
	)
}

// The sidebar's state is kept per app.
function sidebarKey() {
	return `deslop:sidebar:${document.querySelector('[data-app]')?.getAttribute('data-app') ?? ''}`
}

// Only an app with pages beyond its sections draws the sidebar.
function hasSidebar() {
	return Option.isSome(first(document, '#ui-pages'))
}

// A column that hides where the window is wide, a sheet over the list where it isn't.
function toggleSidebar() {
	if (!hasSidebar()) return
	if (matchMedia(WIDE).matches) {
		const hidden = !document.documentElement.hasAttribute('data-sidebar-hidden')
		document.documentElement.toggleAttribute('data-sidebar-hidden', hidden)
		localStorage.setItem(sidebarKey(), hidden ? 'hidden' : 'shown')
		return
	}
	Option.map(first(document, '#ui-pages'), pages => pages.togglePopover())
}

// The system's theme, or light or dark whatever the system says.
function applyTheme(theme: string) {
	const chosen = theme === 'light' || theme === 'dark' ? theme : 'system'
	document.documentElement.style.colorScheme = chosen === 'system' ? '' : chosen
	if (chosen === 'system') localStorage.removeItem(THEME_KEY)
	else localStorage.setItem(THEME_KEY, chosen)
	Array.forEach(elements(document, '[data-theme-choice]'), button => {
		button.setAttribute('aria-pressed', button.getAttribute('data-theme-choice') === chosen ? 'true' : 'false')
	})
}

export type ShortcutOptions = {
	readonly keys: readonly string[]
	readonly label: string
	readonly needs?: string | undefined
}

// The keyboard map, as the ? sheet lists it: the same keys in every app. A one-bar page leaves out those that act on what it does not draw, which `needs` finds.
export const SHORTCUTS: readonly ShortcutOptions[] = [
	{keys: ['⌘', 'K'], label: 'Search or jump to'},
	{keys: ['/'], label: 'Search or jump to'},
	{keys: ['↑', '↓'], label: MOVE_LABEL},
	{keys: ['↵'], label: 'Open the row'},
	{keys: ['→'], label: 'Expand the row', needs: FOLDS},
	{keys: ['←'], label: 'Collapse the row, or go back', needs: FOLDS},
	{keys: ['Space'], label: 'Expand or collapse the row', needs: FOLDS},
	{keys: ['Esc'], label: 'Close, clear or go back'},
	{keys: ['G', 'letter'], label: JUMP_LABEL, needs: '[data-section-key]'},
	{keys: ['1', '2', '3'], label: 'Switch the view', needs: `${LIST} > header`},
	{keys: ['⌘', '\\'], label: SIDEBAR_LABEL},
	// Shown only while there is one to take back.
	{keys: ['⌘', 'Z'], label: UNDO_LABEL},
	{keys: ['?'], label: 'Show these shortcuts'}
]

function kbd(key: string) {
	const element = document.createElement('kbd')
	element.className = 'ui-kbd'
	element.textContent = keyLabel(key)
	return element
}

// The entries a query keeps, best first by group, then: its start, a word's start, inside the name, or its letters in order; then shorter names. Ties keep the collected order, as an empty query does. Rows the app's own search already chose stay as it chose them.
function matching(all: readonly Entry[], text: string, options: {readonly rowsFiltered: boolean}) {
	const query = String.toLowerCase(String.trim(text))
	if (String.isEmpty(query)) return Array.take(all, SHOWN)
	const ranks = Record.fromEntries(Array.map(Group.literals, (group, at) => Tuple.make(group, at)))
	return pipe(
		all,
		Array.map((entry, index) => {
			const name = String.toLowerCase(entry.label)
			const group = pipe(ranks, Record.get(entry.group), Option.getOrElse(Function.constant(0)))
			if (options.rowsFiltered && entry.group === 'Matches') {
				return Option.some({entry, key: [group, 0, index] as const})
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
		Array.sortWith(Struct.get('key'), Order.Tuple([Order.Number, Order.Number, Order.Number])),
		Array.take(SHOWN),
		Array.map(Struct.get('entry'))
	)
}

// The command bar's parts: the panel under the field, its list and its hint line, and the scrim behind them.
function commandParts() {
	const panel = document.createElement('div')
	panel.className = 'ui-command-panel'
	panel.hidden = true
	const list = document.createElement('div')
	list.className = 'ui-palette-list'
	list.id = 'ui-palette-list'
	list.setAttribute('role', 'listbox')
	list.setAttribute('aria-label', 'Matches')
	const foot = document.createElement('div')
	foot.className = 'ui-command-foot'
	foot.setAttribute('aria-hidden', 'true')
	foot.textContent = '↑↓ move · ↵ open · esc close · ? shortcuts'
	panel.append(list, foot)
	const scrim = document.createElement('div')
	scrim.className = 'ui-command-scrim'
	scrim.hidden = true
	return {list, panel, scrim}
}

// The matches as options under their group's heading, each its mark, its label, and its keys or its kind; or No matches.
function drawMatches(list: HTMLElement, matches: readonly Entry[], field: Option.Option<HTMLElement>) {
	if (Array.isReadonlyArrayEmpty(matches)) {
		const none = document.createElement('div')
		none.className = 'ui-menu-note'
		none.textContent = 'No matches'
		list.replaceChildren(none)
		Option.map(field, input => input.removeAttribute('aria-activedescendant'))
		return []
	}
	list.replaceChildren(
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
					Option.exists(before => before.group === entry.group)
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
	return elements(list, '[role="option"]')
}

// The option at `index` chosen, and the field pointing at it.
function markChosen(list: HTMLElement, field: Option.Option<HTMLElement>, index: number) {
	const options = elements(list, '[role="option"]')
	Array.forEach(options, (option, at) => {
		option.setAttribute('aria-selected', at === index ? 'true' : 'false')
	})
	const chosen = Array.get(options, index)
	// The field names the chosen entry to assistive tech, and names none once nothing is chosen, so it never points at an entry that is gone.
	Option.map(field, input =>
		Option.match(chosen, {
			onNone: () => input.removeAttribute('aria-activedescendant'),
			onSome: option => input.setAttribute('aria-activedescendant', option.id)
		})
	)
	return chosen
}

// A row's own write, such as Approve beside its link: it acts at once, so it runs only when chosen, never as the default.
function rowWrite(entry: Omit<Entry, 'run'>) {
	return entry.kind === 'Action' && Option.isSome(entry.control)
}

// The entry a query chooses first: its best match that only opens or moves, none where every match writes.
function defaultChosen(matches: readonly Omit<Entry, 'run'>[]) {
	return pipe(
		matches,
		Array.findFirstIndex(entry => !rowWrite(entry)),
		Option.getOrElse(Function.constant(-1))
	)
}

// The other apps, each opening with its command bar.
function otherApps() {
	return pipe(
		APP_NAMES,
		Array.filter(app => appHref(app) !== `${location.origin}/`),
		Array.map(
			app =>
				({
					control: Option.none(),
					group: 'Apps',
					keys: [],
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
					run: () => location.assign(appHref(app, `/${ARRIVE}`))
				}) satisfies Entry
		)
	)
}

// Every entry once, in the order collected, each with a name. An action both columns draw is one entry; two rows of the same name, such as two notes of one title, and their own writes stay two.
function entriesOf(found: readonly Entry[]) {
	return pipe(
		found,
		Array.filter(entry => String.isNonEmpty(entry.label)),
		Array.dedupeWith((one, other) => Option.isNone(one.control) && one.kind === other.kind && one.label === other.label)
	)
}

// The command bar as it opens with `query` typed over `entries` and the other apps, the best match chosen, drawn still and open in place for the gallery.
export function stillPalette(query: string, entries: readonly Omit<Entry, 'run'>[]) {
	const parts = commandParts()
	parts.panel.hidden = false
	parts.panel.style.position = 'static'
	parts.panel.style.transform = 'none'
	const matches = matching(
		entriesOf([...Array.map(entries, entry => ({...entry, run: Function.constVoid})), ...otherApps()]),
		query,
		{rowsFiltered: false}
	)
	drawMatches(parts.list, matches, Option.none())
	markChosen(parts.list, Option.none(), defaultChosen(matches))
	return parts.panel
}

// Back, pressed or reached by Escape, returns focus to the row that opened what it leaves, such as a run's row after its trace, wherever that row is drawn once the page has moved.
function onBack(event: MouseEvent) {
	if (!(event.target instanceof Element) || Predicate.isNull(event.target.closest('[data-back]'))) return
	settleBack(new URL(document.URL), 30)
}

// A row of the list as an entry: its link's label, else its name cell, else what it says.
function rowEntry(link: HTMLElement, group: Group) {
	const item = Option.fromNullishOr(link.closest('[role="listitem"]'))
	return {
		control: Option.some<Element>(link),
		group,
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
			link.click()
		}
	} satisfies Entry
}

function commandField() {
	return Option.filter(first(document, FIELD), (input): input is HTMLInputElement => input instanceof HTMLInputElement)
}

// The bar's field grows into the command bar in place: one field over the entries it matches, arrows choose, Enter runs, Escape clears and closes. Typing also reaches the app's own search, so its list narrows behind.
function install(root: HTMLElement, options: {readonly arrived: boolean}) {
	const parts = commandParts()
	const all = MutableRef.make(Array.empty<Entry>())
	const shown = MutableRef.make(Array.empty<Entry>())
	const active = MutableRef.make(0)
	const release = MutableRef.make(Function.constVoid)
	const watching = MutableRef.make(Option.none<MutationObserver>())
	// Whether the last thing pressed was Tab.
	const tabbed = MutableRef.make(false)
	// When G was pressed, for the letter after it.
	const armed = MutableRef.make(Option.none<number>())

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
		Option.map(markChosen(parts.list, commandField(), index), option => {
			option.scrollIntoView({block: 'nearest'})
		})
	}

	function close() {
		if (!document.documentElement.hasAttribute('data-command-open')) return
		document.documentElement.removeAttribute('data-command-open')
		// A closed bar has no entry to point at.
		Option.map(commandField(), input => input.removeAttribute('aria-activedescendant'))
		parts.panel.hidden = true
		parts.scrim.hidden = true
		Option.map(MutableRef.get(watching), observer => observer.disconnect())
		MutableRef.set(watching, Option.none())
		MutableRef.get(release)()
		MutableRef.set(release, Function.constVoid)
		Option.map(commandField(), input => {
			input.removeAttribute('aria-activedescendant')
			input.setAttribute('aria-expanded', 'false')
		})
	}

	function showShortcuts() {
		close()
		// G's letters are the sections the app draws now, each by its name; an app without them keeps the general line.
		const jumps = Array.flatMap(elements(document, 'nav[data-pages] [data-section-key]'), link =>
			Option.toArray(
				Option.map(Option.fromNullishOr(link.getAttribute('data-section-key')), key => ({
					keys: ['G', String.toUpperCase(key)],
					label: `Go to ${nameOf(link)}`
				}))
			)
		)
		const barred = Option.isSome(first(document, 'main[data-bar]'))
		sheetList.replaceChildren(
			...pipe(
				SHORTCUTS,
				Array.filter(
					shortcut =>
						!barred ||
						shortcut.label === UNDO_LABEL ||
						Predicate.isUndefined(shortcut.needs) ||
						Option.isSome(first(document, shortcut.needs))
				),
				Array.flatMap(shortcut =>
					shortcut.label === JUMP_LABEL && Array.isReadonlyArrayNonEmpty(jumps) ? jumps : [shortcut]
				),
				Array.filter(shortcut => shortcut.label !== SIDEBAR_LABEL || hasSidebar()),
				Array.flatMap(shortcut => {
					const keys = document.createElement('dt')
					keys.append(
						...Array.map([...shortcut.keys, ...(barred && shortcut.label === MOVE_LABEL ? ['J', 'K'] : [])], kbd)
					)
					const label = document.createElement('dd')
					label.textContent = shortcut.label
					if (shortcut.label === UNDO_LABEL) for (const part of [keys, label]) part.setAttribute('data-undoes', '')
					return [keys, label]
				})
			)
		)
		if (!sheet.isConnected) document.body.append(sheet)
		if (!sheet.open) sheet.showModal()
	}

	const builtIn: readonly Entry[] = [
		{
			control: Option.none(),
			group: 'Actions',
			keys: ['⌘', '\\'],
			kind: 'Action',
			label: 'Toggle sidebar',
			mark: Option.none(),
			run: toggleSidebar
		},
		{
			control: Option.none(),
			group: 'Actions',
			keys: ['?'],
			kind: 'Action',
			label: 'Keyboard shortcuts',
			mark: Option.none(),
			run: showShortcuts
		}
	]

	function run(index: number) {
		const entry = Array.get(MutableRef.get(shown), index)
		// A jump elsewhere leaves its query behind, so the next screen is not narrowed by it; a row found keeps the list it was found in.
		pipe(
			commandField(),
			Option.filter(input => String.isNonEmpty(input.value) && Option.exists(entry, found => found.kind !== 'Row')),
			Option.map(input => {
				input.setRangeText('', 0, input.value.length)
				input.dispatchEvent(new Event('input', {bubbles: true}))
			})
		)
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
		const matches = matching(MutableRef.get(all), text, {
			rowsFiltered: Option.exists(field, input => input.name === 'search')
		})
		MutableRef.set(shown, matches)
		const rows = drawMatches(parts.list, matches, field)
		if (Array.isReadonlyArrayEmpty(rows)) return
		Array.forEach(rows, (row, index) => {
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
				Option.getOrElse(() => defaultChosen(matches))
			)
		)
	}

	// What the page draws now: what needs a look, the list's rows, the sections, the columns' actions and the other apps.
	function collect() {
		const list = first(document, LIST)
		const links = Option.match(list, {onNone: Array.empty<HTMLElement>, onSome: pane => elements(pane, ROW)})
		const needsLook = Array.filter(links, link => Predicate.isNotNull(link.closest('[data-verdict]')))
		const rows = Array.filter(links, link => Predicate.isNull(link.closest('[data-verdict]')))
		const actions = pipe(
			// With one bar over both columns, their controls stand at its end.
			elements(document, '[data-pane] > header, [data-bar] > .ui-bar > .ui-bar-end'),
			// A folded column's actions wait until it shows, so none acts on an item out of sight.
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
						run: () => element.click()
					}) satisfies Entry
			)
		)
		// A row's own write, such as Approve or End beside its link, named for its item; disclosure and toggles stay on the row. A destructive control, such as Deny or Delete, is never a command: it stays where the eye is on its item.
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
						run: () => element.click()
					}) satisfies Entry
			)
		)
		const sections = Array.map(
			elements(document, 'nav[data-pages] [data-menu-item]'),
			link =>
				({
					control: Option.none(),
					group: 'Go to',
					keys: Option.match(Option.fromNullishOr(link.getAttribute('data-section-key')), {
						onNone: Array.empty<string>,
						onSome: key => ['G', String.toUpperCase(key)]
					}),
					kind: 'Page',
					label: pipe(
						first(link, 'span:not(.ui-icon, .ui-count)'),
						Option.map(nameOf),
						Option.getOrElse(() => nameOf(link))
					),
					mark: markOf(link),
					run: () => link.click()
				}) satisfies Entry
		)
		MutableRef.set(
			all,
			entriesOf([
				...Array.map(needsLook, link => rowEntry(link, 'Needs a look')),
				...Array.map(rows, link => rowEntry(link, 'Matches')),
				...sections,
				...actions,
				...rowActions,
				...Array.filter(builtIn, entry => entry.run !== toggleSidebar || hasSidebar()),
				...otherApps()
			])
		)
		draw()
	}

	function open() {
		Option.map(commandField(), input => {
			if (document.activeElement !== input) input.focus()
			if (document.documentElement.hasAttribute('data-command-open')) return
			if (!parts.panel.isConnected) document.body.append(parts.scrim, parts.panel)
			document.documentElement.setAttribute('data-command-open', '')
			parts.panel.hidden = false
			parts.scrim.hidden = false
			input.setAttribute('role', 'combobox')
			input.setAttribute('aria-controls', 'ui-palette-list')
			input.setAttribute('aria-expanded', 'true')
			// A fresh bar chooses its first entry, not the last query's.
			MutableRef.set(shown, Array.empty())
			MutableRef.set(active, 0)
			collect()
			MutableRef.set(release, HtmlSubscription.holdModal(parts.panel))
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
		ArrowDown: event => stepChosen(event, 1),
		ArrowUp: event => stepChosen(event, -1),
		// Enter runs the chosen entry; with none chosen, as when every match writes, it waits for an arrow.
		Enter: event => {
			event.preventDefault()
			if (MutableRef.get(active) >= 0) run(MutableRef.get(active))
		},
		// A field with text clears first, as a search field does by itself; an empty one closes the bar and returns to the rows.
		Escape: (event, input) => {
			if (String.isNonEmpty(input.value)) return
			event.preventDefault()
			close()
			input.blur()
			pipe(first(document, LIST), Option.flatMap(homeRow), Option.map(focusRow))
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
			// Tab only passes through: the bar opens over the page once something is typed, or by Enter or ↓.
			if (!MutableRef.get(tabbed)) open()
			return
		}
		// Focus that leaves the field and the panel closes the bar.
		if (
			document.documentElement.hasAttribute('data-command-open') &&
			event.target instanceof Node &&
			!parts.panel.contains(event.target)
		) {
			close()
		}
	}

	function onInput(event: Event) {
		if (!(event.target instanceof Element) || !event.target.matches(FIELD)) return
		if (!document.documentElement.hasAttribute('data-command-open')) open()
		// A new query chooses its best match.
		MutableRef.set(shown, Array.empty())
		draw()
	}

	function onPress(event: MouseEvent) {
		if (!(event.target instanceof Element)) return
		if (Predicate.isNotNull(event.target.closest('[data-sidebar-toggle]'))) {
			event.preventDefault()
			toggleSidebar()
			return
		}
		if (Predicate.isNotNull(event.target.closest('[data-shortcuts-open]'))) {
			showShortcuts()
			return
		}
		const theme = event.target.closest('[data-theme-choice]')
		if (Predicate.isNotNull(theme)) applyTheme(theme.getAttribute('data-theme-choice') ?? 'system')
	}

	// What each key does outside text fields, held sheets and menus; none leaves the key to the page.
	const keys: Readonly<Record<string, (event: KeyboardEvent) => Option.Option<void>>> = {
		' ': () => fold('toggle'),
		'/': event => {
			if (event.repeat) return Option.none()
			open()
			return Option.some(undefined)
		},
		'?': () => {
			showShortcuts()
			return Option.some(undefined)
		},
		'1': () => viewAt(0),
		'2': () => viewAt(1),
		'3': () => viewAt(2),
		ArrowDown: () => stepRow(1),
		ArrowLeft: () => Option.orElse(fold('close'), () => (Option.isSome(focusedRow()) ? back() : Option.none())),
		ArrowRight: () => fold('open'),
		ArrowUp: () => stepRow(-1),
		Escape: event => (typing(event) || event.defaultPrevented ? Option.none() : back()),
		g: event => {
			MutableRef.set(armed, Option.some(event.timeStamp))
			return Option.some(undefined)
		},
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
			;(document.documentElement.hasAttribute('data-command-open') ? close : open)()
			return
		}
		if (sidebarKeys(event)) {
			event.preventDefault()
			toggleSidebar()
			return
		}
		if (event.ctrlKey || event.metaKey || event.altKey) return
		// Shift alone types nothing: a G jump to a capital letter still waits for the letter.
		if (event.key === 'Shift' || sliding(event) || (event.key !== 'Escape' && typing(event))) return
		// A sheet, menu or popover holds the keys while it is open.
		if (Predicate.isNotNull(document.querySelector('dialog:modal, :popover-open'))) return
		// G, then a section's letter: its jump, while the letter follows soon enough; otherwise the key's own action.
		if (
			pipe(
				MutableRef.getAndSet(armed, Option.none()),
				Option.filter(at => event.timeStamp - at < JUMP_MS && event.key.length === 1),
				Option.flatMap(() =>
					first(document, `nav[data-pages] [data-section-key="${CSS.escape(String.toLowerCase(event.key))}"]`)
				),
				Option.map(link => () => {
					link.click()
					return Option.some(undefined)
				}),
				Option.orElse(() => Record.get(keys, event.key)),
				Option.flatMap(press => press(event)),
				Option.isSome
			)
		) {
			event.preventDefault()
		}
	}

	if (localStorage.getItem(sidebarKey()) === 'hidden') document.documentElement.setAttribute('data-sidebar-hidden', '')
	applyTheme(localStorage.getItem(THEME_KEY) ?? 'system')
	sheet.addEventListener('click', event => {
		if (event.target === sheet) sheet.close()
	})
	parts.scrim.addEventListener('click', close)
	addEventListener('keydown', onAnyKey, true)
	addEventListener('pointerdown', onAnyPress, true)
	document.addEventListener('focusin', onFocusIn)
	document.addEventListener('input', onInput)
	document.addEventListener('keydown', onFieldKey)
	addEventListener('keydown', onKeyDown)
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
		root.removeEventListener('click', onPress)
		root.removeEventListener('click', onBack)
		close()
		parts.panel.remove()
		parts.scrim.remove()
		sheet.remove()
	}
}

// One installation per page, however many views it mounts.
const installed = MutableRef.make(false)

// The command bar and the keys every app shares: rows walk with ↑↓ or j and k, open with Enter, expand with → or Space, collapse or back out with ← and Escape; G jumps to a section, 1–3 switch the view, ⌘\ toggles the sidebar and ? lists them.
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
