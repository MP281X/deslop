import 'react-native/Libraries/Core/setUpXHR'

import {Mount, Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp, NativeHost} from '@effect/ui-native'
import {Pan, Pressable} from '@effect/ui-native/kit'

import {
	Array,
	Boolean,
	Effect,
	Function,
	HashSet,
	Layer,
	Number,
	Option,
	Predicate,
	Queue,
	Schedule,
	Schema,
	Stream,
	String,
	pipe
} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {AtomRegistry} from 'effect/reactivity'
import type {NativeModule} from 'expo'
import {requireNativeModule} from 'expo'
import {setImageAsync} from 'expo-clipboard'
import {Directory, File, Paths} from 'expo-file-system'
import AppState from 'react-native/Libraries/AppState/AppState'
import Share from 'react-native/Libraries/Share/Share'

import type {PaneLeaf, ToolbarOptions} from '@deslop/components/model'
import {ListDetail, nativeControls} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi, hostedContextMenu} from '@deslop/components/native/expo-ui'
import {NativeImage, native} from '@deslop/components/native/host'
import {Search} from '@deslop/components/native/search'
import {Row} from '@deslop/components/native/swipe'
import {NativeTheme, nativeColor, nativeStyles} from '@deslop/components/native/theme'
import {PaneToolbar, Toolbar} from '@deslop/components/native/toolbar'
import {colors, hues} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {observeVisibleActivityTargets} from '@deslop/runtime/client/push'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {OpmApp, downloadPage, visibleCovers} from '#app'
import type {OpmScreen} from '#app'
import {ChapterTokens, OpmReads, OpmRoute, layerOpm, targetOf} from '#reads'
import {Workspace, chapterContents} from '#view'
import type {ChapterDrawing, ChapterPane, OpmUi} from '#view'

import {ChapterIdentity, ChapterKey, ChapterNumberFromString, Series} from '#chapters/contract.ts'
import {PageDevice} from '#chapters/screen.ts'
import type {ChapterRow} from '#chapters/shared.ts'
import {gridOf} from '#chapters/view.ts'
import {ChapterBundle, ChapterPushError} from '#push/contract.ts'
import {schemeOf} from '#push/shared.ts'

const COVER = 'opm-cover:'
const PANE = {flex: 1, minHeight: 0, minWidth: 0} as const
// OPM's pixel-art mark.
const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAqUExURQAAAHpdTPPRt/7n1bONdOS8nvn15symiyohHMC9rf/88Kd0V8mEgYuJfMbPBo0AAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACQSURBVDjLzdJBDsQgCAVQURAqev/rjhibaTLCbPu3vHxCQkqvCuQM4bggFZ/kjFgruwSISrV4ZAKiGpAFIrLBk/wCkQchhAOQu+W6DkBa24DQA20vOgMTpBIAi66aP0ACoDoXBUBE3St4gd7FAYnZSO/dA7PDiJALbhKAL5mA0fmsRXAMdp/TCI4UBRjSu/IBCNIIBENMR2MAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII='
const PAGE_EDGES = {
	left: {alignItems: 'flex-end', left: 0, marginRight: 0.5, right: '50%'},
	right: {alignItems: 'flex-start', left: '50%', marginLeft: 0.5, right: 0},
	single: {alignItems: 'center', left: 0, right: 0}
} as const
const PAGE_ACTIONS = [
	{id: 'copy', label: 'Copy', symbol: 'doc.on.clipboard'},
	{id: 'share', label: 'Share', symbol: 'square.and.arrow.up'}
] as const

const system = expoUi(expoUiPackage.version)
const Stack = native('opmStack', 'RNSScreenStack')
const Page = native('opmPage', 'RNSScreen')
const SafeArea = native('opmSafeArea', 'RNCSafeAreaView')

declare class ChapterActivities extends NativeModule<{
	chapterStartToken: (event: {readonly value: unknown} | null) => void
}> {
	readonly bundle: string
	opened(url: string): PromiseLike<void>
}

const activity = requireNativeModule<ChapterActivities>('ChapterActivities')
const bundle = Schema.decodeUnknownSync(ChapterBundle)(activity.bundle)
const linkScheme = schemeOf(bundle)

const tokens = Stream.callback<{readonly bundle: ChapterBundle; readonly value: unknown}>(queue =>
	Effect.acquireRelease(
		Effect.sync(() =>
			activity.addListener('chapterStartToken', token => {
				Queue.offerUnsafe(queue, {bundle, value: token?.value})
			})
		),
		listener => Effect.sync(() => listener.remove())
	)
)

type ChapterActivityLink = typeof ChapterActivityLink.Type
const ChapterActivityLink = Schema.TemplateLiteralParser([
	linkScheme,
	'://chapter/',
	Series,
	'/',
	ChapterNumberFromString
])

function chapterLink(url: string) {
	return Option.map(Schema.decodeUnknownOption(ChapterActivityLink)(url), parts => ({
		followed: Effect.void,
		path: OpmRoute.print(OpmRoute.Library({params: {}, search: {chapter: parts[4], series: parts[2]}}))
	}))
}

const foreground = Stream.callback<boolean>(queue =>
	Effect.acquireRelease(
		Effect.sync(() => {
			const listener = AppState.addEventListener('change', state => {
				Queue.offerUnsafe(queue, state === 'active')
			})
			Queue.offerUnsafe(queue, AppState.currentState === 'active')
			return listener
		}),
		listener => Effect.sync(() => listener.remove())
	)
)

// Only the mounted reader can dismiss an activity, after its visible image loaded.
const ReaderReady = Mount.makeStream(
	'Opm/ReaderReady',
	{args: {chapter: Schema.UndefinedOr(ChapterIdentity), generation: Schema.Natural}},
	(_node, _initial, changes) =>
		pipe(
			observeVisibleActivityTargets(
				Stream.map(changes, read => {
					if (read.chapter === undefined) return Option.none()
					return Option.some({chapter: read.chapter, generation: read.generation})
				}),
				foreground
			),
			Stream.mapEffect(
				Effect.fnUntraced(function* (read: {chapter: ChapterIdentity; generation: number}) {
					const reads = yield* OpmReads
					const registry = yield* AtomRegistry.AtomRegistry
					if (AppState.currentState !== 'active' || !reads.isSignedIn(registry, read.generation)) return
					const url = `${linkScheme}://chapter/${read.chapter.series}/${read.chapter.number}`
					yield* Effect.ignore(
						Effect.tryPromise({
							catch: cause =>
								ChapterPushError.make({cause, message: 'The chapter Live Activity could not be dismissed.'}),
							try: () => activity.opened(url)
						}),
						{log: 'Warn'}
					)
				})
			),
			Stream.drain
		)
)

function image(src: string) {
	return NativeImage<never>()
		.prop('source', [{uri: src}])
		.prop('pointerEvents', 'none')
}

type NativeCover = {readonly id: ChapterKey; readonly node: NativeHost.NativeNode}

function nativeCovers(node: NativeHost.NativeNode): readonly NativeCover[] {
	const id = node.props['nativeID']
	if (Predicate.isString(id) && String.startsWith(COVER)(id)) {
		return [{id: ChapterKey.make(String.slice(COVER.length)(id)), node}]
	}
	return Array.flatMap(
		Array.unfold(node.first, child => {
			if (child === undefined) return Option.none()
			return Option.some([child, child.next])
		}),
		nativeCovers
	)
}

function scrollOf(node: NativeHost.NativeNode): Option.Option<NativeHost.NativeNode> {
	if (node.kind.content !== undefined) return Option.some(node)
	return Option.flatMap(Option.fromUndefinedOr(node.parent), scrollOf)
}

function rectOf(node: NativeHost.NativeNode) {
	if (node.shadow === undefined) return undefined
	return node.host.ui.getBoundingClientRect(node.shadow, true)
}

// Cover bottoms are ordered even in a grid. Measure only the visible rows and the probes that find them.
function firstCover(covers: readonly NativeCover[], top: number, start: number, end: number): number {
	if (start >= end) return start
	const probe = Math.floor((start + end) / 2)
	const cover = covers[probe]
	if (cover === undefined) return covers.length
	const rect = rectOf(cover.node)
	if (rect?.[1] === undefined || rect[3] === undefined) return covers.length
	if (rect[1] + rect[3] <= top) return firstCover(covers, top, probe + 1, end)
	return firstCover(covers, top, start, probe)
}

function visibleNativeCovers(node: NativeHost.NativeNode, covers: readonly NativeCover[]) {
	const viewport = rectOf(node)
	const top = viewport?.[1]
	const height = viewport?.[3]
	if (top === undefined || height === undefined || height <= 0) return []
	return Array.unfold(firstCover(covers, top, 0, covers.length), index => {
		const cover = covers[index]
		if (cover === undefined) return Option.none()
		const rect = rectOf(cover.node)
		if (rect?.[1] === undefined || rect[1] >= top + height) return Option.none()
		return Option.some([cover.id, index + 1])
	})
}

const CoverWindow = Mount.makeStream(
	'Opm/CoverWindow',
	{args: {active: Schema.Boolean, id: Schema.String, rows: Schema.String, width: Schema.Finite}},
	(node: unknown, _initial, changes) =>
		Stream.switchMap(changes, state => {
			if (!(node instanceof NativeHost.NativeNode)) return Stream.empty
			if (!state.active) return Stream.empty
			return Option.match(scrollOf(node), {
				onNone: () => Stream.empty,
				onSome: scroll => {
					const covers = nativeCovers(node)
					return pipe(
						Stream.fromSchedule(Schedule.spaced('80 millis')),
						Stream.map(() => rectOf(node)),
						Stream.changes,
						Stream.map(() => visibleNativeCovers(scroll, covers)),
						Stream.changes
					)
				}
			})
		})
)

function pane(id: string, scheme: Scheme) {
	return Page<never>()
		.key(id)
		.prop('screenId', id)
		.prop('activityState', 2)
		.style({
			backgroundColor: nativeColor(scheme, colors.canvas),
			bottom: 0,
			left: 0,
			position: 'absolute',
			right: 0,
			top: 0
		})
}

// The reader's system bar: every action, translucent over the pages and shown with the bars.
function header(h: Native.H<never>, screen: OpmScreen, toolbar: ToolbarOptions) {
	return Toolbar(h, toolbar)
		.prop('hidden', !screen.bars)
		.prop('hideBackButton', true)
		.prop('translucent', true)
		.prop('backgroundColor', 'transparent')
}

function PageImage(
	h: Native.H<never>,
	screen: OpmScreen,
	page: OpmScreen['pages'][number],
	button: ReturnType<typeof nativeComponents<never>>['button']
) {
	const wrapper = h.view
		.key(`${screen.renderer}:${page.index}:${page.src}`)
		.style({
			...PAGE_EDGES[page.side],
			bottom: 0,
			justifyContent: 'center',
			opacity: Boolean.match(page.visible, {onFalse: Function.constant(0), onTrue: Function.constant(1)}),
			position: 'absolute',
			top: 0
		})
		.prop('accessibilityElementsHidden', !page.visible)
		.prop(
			'pointerEvents',
			Boolean.match(page.visible, {onFalse: Function.constant('none'), onTrue: Function.constant('box-none')})
		)
	if (page.failed) {
		return wrapper.children(
			page.visible && button(h, {label: 'Reload page', press: (el, event) => screen.retryPage(el, event, page.src)})
		)
	}
	const mounted = screen.watch(wrapper, downloadPage(page.index, page.src, screen.renderer))
	const uri = page.file
	if (uri === undefined) return mounted
	const location = [page.index, page.src, screen.renderer, uri] as const

	const menu = hostedContextMenu(
		system,
		screen
			.shape(screen.shape(image(uri), 'error', ...location), 'load', ...location)
			.prop('accessible', page.visible)
			.prop('accessibilityLabel', `Page ${page.index + 1}`)
			.prop('resizeMode', 'contain')
			.style({height: '100%', width: '100%'}),
		Boolean.match(page.nativeLoaded && page.visible, {onFalse: Array.empty, onTrue: Function.constant(PAGE_ACTIONS)}),
		(el, event, idOf) => screen.pageAction(el, event, idOf, page.index, page.src, uri)
	)
	const size = Boolean.match(page.side === 'single', {
		onFalse: () => ({aspectRatio: page.aspect, height: '100%', maxWidth: '100%'}) as const,
		onTrue: () => ({height: '100%', width: '100%'}) as const
	})
	return mounted.children(menu.style(size))
}

function Reader(
	h: Native.H<never>,
	screen: OpmScreen,
	reader: NonNullable<OpmScreen['reader']>,
	scheme: Scheme,
	button: ReturnType<typeof nativeComponents<never>>['button']
) {
	const styles = nativeStyles(scheme)
	function pending() {
		if (reader.ready) return undefined
		if (!reader.waiting) return h.text.style(styles.line).children('Chapter unavailable')
		return h.view
			.style({
				aspectRatio: 0.71,
				backgroundColor: nativeColor(scheme, colors.control),
				height: '100%',
				maxWidth: '100%'
			})
			.prop('accessible', true)
			.prop('accessibilityState', {busy: true})
			.prop('accessibilityLabel', 'Loading chapter')
	}
	return screen.selection
		.back(
			Pan(h, {
				element: screen.gesture(Pressable(h, {element: screen.gesture(h.view, 'press')}), 'panEnd'),
				props: {axis: 'x', threshold: 8}
			}),
			'accessibilityEscape'
		)
		.key(reader.id)
		.style({...styles.pane, alignItems: 'center', justifyContent: 'center', overflow: 'hidden'})
		.prop('accessibilityLabel', reader.title)
		.children(
			pending(),
			Array.map(screen.pages, page => PageImage(h, screen, page, button))
		)
}

function Cover(
	h: Native.H<never>,
	screen: OpmScreen,
	row: ChapterRow,
	size: {height: number; radius: number; width: number},
	scheme: Scheme
) {
	function drawing() {
		if (row.cover === undefined || !HashSet.has(screen.loadCovers, row.data.id)) return undefined
		return screen
			.settle(screen.settle(image(row.cover), 'load', row.data.id, row.cover), 'error', row.data.id, row.cover)
			.prop('resizeMode', 'cover')
			.style({height: size.height, width: size.width})
	}
	return h.view
		.style({
			backgroundColor: nativeColor(scheme, colors.control),
			borderRadius: size.radius,
			height: size.height,
			overflow: 'hidden',
			width: size.width
		})
		.prop('accessibilityElementsHidden', true)
		.prop('collapsable', false)
		.prop('nativeID', `${COVER}${row.data.id}`)
		.children(drawing())
}

function Tile(h: Native.H<never>, screen: OpmScreen, row: ChapterRow, scheme: Scheme) {
	const styles = nativeStyles(scheme)
	const width = gridOf(screen.width).tile
	const height = Number.round(width * 1.42, 0)
	const select = screen.selection.select
	return Pressable(h, {
		element: select(select(h.view.key(row.data.id), 'accessibilityTap', row.data.id), 'press', row.data.id),
		props: {}
	})
		.style({gap: 2, width})
		.prop('accessible', true)
		.prop('accessibilityRole', 'button')
		.prop('accessibilityLabel', `${row.data.title}, ${row.note}`)
		.children(
			h.view
				.style({marginBottom: 6})
				.children(
					Cover(h, screen, row, {height, radius: 12, width}, scheme),
					row.progress !== undefined &&
						h.view
							.style({
								backgroundColor: 'rgba(0,0,0,.5)',
								borderRadius: 2,
								bottom: 8,
								height: 4,
								left: 8,
								position: 'absolute',
								right: 8
							})
							.children(
								h.view.style({
									backgroundColor: nativeColor(scheme, colors.accent.opm),
									borderRadius: 2,
									height: 4,
									width: `${row.progress.ratio * 100}%`
								})
							)
				),
			h.text
				.style({
					color: Boolean.match(row.muted, {
						onFalse: Function.constant(styles.title.color),
						onTrue: Function.constant(styles.line.color)
					}),
					fontSize: 15,
					fontWeight: '600',
					lineHeight: 20
				})
				.children(row.data.title),
			h.text.style(styles.line).children(row.note),
			row.arc !== '' && h.text.style(styles.line).prop('numberOfLines', 1).children(row.arc)
		)
}

type ChapterLeaf = PaneLeaf<Native.NoTextInput<never>>
type NativeChapters = ChapterDrawing<Native.H<never>, ChapterLeaf, View.Content<never>>
type ReaderNeeds = AtomRegistry.AtomRegistry | OpmReads
type NativeDrawing = OpmUi<Native.H<never>, ChapterLeaf, View.Content<never, ReaderNeeds>>

function Chapters(h: Native.H<never>, library: ChapterPane, chapterDrawing: NativeChapters) {
	return library.screen
		.watch(
			h.view,
			Mount.map(
				CoverWindow({
					active: library.active,
					id: library.id,
					rows: `${library.screen.chapters.rows.length}:${library.screen.chapters.query}`,
					width: library.screen.width
				}),
				keys => visibleCovers(library.id, keys)
			)
		)
		.children(chapterContents<Native.H<never>, ChapterLeaf, View.Content<never>>(h, chapterDrawing, library))
}

function stageFor(scheme: Scheme) {
	const controls = nativeControls({scheme})
	const styles = nativeStyles(scheme)
	return ((h, screen, parts) => {
		const hasNotice = parts.readingNotice.catalogue !== undefined || parts.readingNotice.save !== undefined
		const reader = h.view
			.onMount(ReaderReady({chapter: screen.readyChapter, generation: screen.readerGeneration}))
			.style(PANE)
			.children(
				hasNotice &&
					SafeArea<never>()
						.prop('edges', {bottom: 'off', left: 'additive', right: 'additive', top: 'additive'})
						.style({
							paddingTop: Boolean.match(screen.bars, {onFalse: Function.constant(0), onTrue: Function.constant(40)})
						})
						.children(
							parts.readingNotice.catalogue !== undefined &&
								controls.Notice(h, parts.readingNotice.catalogue.text, parts.readingNotice.catalogue.retry),
							parts.readingNotice.save !== undefined && controls.Notice(h, parts.readingNotice.save)
						),
				parts.reader
			)
		const beside = screen.reader !== undefined && screen.wide
		const pushed = screen.reader !== undefined && !screen.wide
		const readerBar = {
			...parts.toolbar,
			actions: Array.filter(parts.toolbar.actions, action => parts.list === undefined || action.repeatsList !== true)
		}
		function content() {
			if (!beside) return ListDetail(h, parts.library, scheme, system, {scrollRows: true})
			return h.view.style(styles.panes).children(
				parts.list !== undefined &&
					SafeArea<never>()
						.style({width: screen.listWidth})
						.prop('edges', {
							bottom: 'off',
							left: 'additive',
							right: 'additive',
							top: Boolean.match(screen.bars, {
								onFalse: Function.constant('off'),
								onTrue: Function.constant('additive')
							})
						})
						.children(
							screen.bars && PaneToolbar(h, scheme, parts.library.list.toolbar, undefined, system),
							h.scroll
								.key(`${screen.series}:beside`)
								.style({...PANE, borderRightColor: nativeColor(scheme, colors.rule), borderRightWidth: 1})
								.contentContainerStyle(styles.rows)
								.prop('contentInsetAdjustmentBehavior', 'automatic')
								.prop('accessibilityLabel', 'Chapters')
								.children(Search(h, parts.library.search, scheme), parts.list)
						),
				reader
			)
		}
		return screen
			.resize(h.view, 'layout')
			.style(styles.frame)
			.children(
				Stack<never>()
					.style(styles.frame)
					.prop('nativeContainerBackgroundColor', nativeColor(scheme, colors.canvas))
					.children(
						pane('list', scheme)
							.prop('statusBarHidden', beside && !screen.bars)
							.prop('homeIndicatorHidden', beside && !screen.bars)
							.children(content(), beside && header(h, screen, readerBar)),
						pushed &&
							screen.selection
								.back(pane('reader', scheme), 'dismissed')
								.prop('statusBarHidden', !screen.bars)
								.prop('homeIndicatorHidden', !screen.bars)
								.children(reader, header(h, screen, parts.toolbar))
					),
				parts.notice
			)
	}) satisfies NativeDrawing['stage']
}

function drawingFor(scheme: Scheme) {
	const components = nativeComponents<never>({hue: hues.opm, scheme})
	const chapterDrawing: NativeChapters = {
		...components,
		chapterSwipe: true,
		cover: (h, screen, row) => Cover(h, screen, row, {height: 46, radius: 6, width: 32}, scheme),
		grid: (h, _screen, tiles) =>
			h.view
				.style({columnGap: 14, flexDirection: 'row', flexWrap: 'wrap', paddingVertical: 10, rowGap: 22})
				.children(tiles),
		row: (h, row) => Row(h, row, nativeColor(scheme, colors.accent.opm), scheme, 'leading'),
		tile: (h, screen, row) => Tile(h, screen, row, scheme)
	}
	return {
		...chapterDrawing,
		chapters: (h, library) => Chapters(h, library, chapterDrawing),
		mark: MARK,
		reader: (h, screen, reader) => Reader(h, screen, reader, scheme, components.button),
		stage: stageFor(scheme)
	} satisfies NativeDrawing
}

const App = OpmApp(Native.vocabulary, (h, screen) =>
	NativeTheme(h, scheme =>
		Workspace<Native.H<never>, ChapterLeaf, View.Content<never, ReaderNeeds>>(h, screen, drawingFor(scheme))
	)
)

const layerTokens = Layer.succeed(ChapterTokens, tokens)

const layerPages = Layer.succeed(PageDevice, {
	copy: setImageAsync,
	read: uri => new File(uri).base64(),
	share: uri => Share.share({url: uri}),
	stage: id => {
		const directory = new Directory(Paths.cache, `opm-page-${id}`)
		directory.create()
		return {
			download: (src, signal) => File.downloadFileAsync(src, directory, {signal}),
			remove: () => directory.delete()
		}
	}
})

const layerShell = layerIPhoneShell({
	link: chapterLink,
	linkScheme,
	name: 'opm',
	replace: route => targetOf(route) !== undefined,
	route: OpmRoute
})

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(OpmRoute)),
		Layer.provideMerge(layerOpm, Layer.mergeAll(layerTokens, layerShell, layerPages))
	)
)
