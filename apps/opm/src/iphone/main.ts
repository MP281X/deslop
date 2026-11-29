import 'react-native/Libraries/Core/setUpXHR'

import {Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {Native, NativeApp} from '@effect/ui-native'
import {Pan, Pressable} from '@effect/ui-native/kit'

import {Array, Boolean, Effect, Function, Layer, Number, Option, Queue, Schema, Stream} from 'effect'

import type {NativeModule} from 'expo'
import {requireNativeModule} from 'expo'

import type {PaneLeaf, ToolbarOptions} from '@deslop/components/model'
import {ListDetail, Toolbar, black, fold, native, styles} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {hues} from '@deslop/components/styles'
import {SignOut, SignOutSession} from '@deslop/runtime/client/shell'
import {layerIPhoneShell} from '@deslop/runtime/iphone/shell'

import {OpmApp} from '#app'
import type {OpmScreen} from '#app'
import {ChapterTokens, OpmRoute, layerOpm, targetOf} from '#reads'
import {Workspace} from '#view'
import type {OpmUi} from '#view'

import {ChapterNumberFromString, Series} from '#chapters/contract.ts'
import type {ChapterRow} from '#chapters/screen.ts'
import {gridOf} from '#chapters/view.ts'
import {ChapterPushError} from '#push/contract.ts'
import {variant} from '#push/shared.ts'

const PANE = {flex: 1, minHeight: 0, minWidth: 0} as const
// OPM's pixel-art mark.
const MARK =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAqUExURQAAAHpdTPPRt/7n1bONdOS8nvn15symiyohHMC9rf/88Kd0V8mEgYuJfMbPBo0AAAABdFJOUwBA5thmAAAAAWJLR0QAiAUdSAAAAAd0SU1FB+oLGw8nFq6OM8IAAACQSURBVDjLzdJBDsQgCAVQURAqev/rjhibaTLCbPu3vHxCQkqvCuQM4bggFZ/kjFgruwSISrV4ZAKiGpAFIrLBk/wCkQchhAOQu+W6DkBa24DQA20vOgMTpBIAi66aP0ACoDoXBUBE3St4gd7FAYnZSO/dA7PDiJALbhKAL5mA0fmsRXAMdp/TCI4UBRjSu/IBCNIIBENMR2MAAAAldEVYdGRhdGU6Y3JlYXRlADIwMjYtMTEtMjdUMTU6Mzk6MjIrMDA6MDDVQOYkAAAAJXRFWHRkYXRlOm1vZGlmeQAyMDI2LTExLTI3VDE1OjM5OjIyKzAwOjAwpB1emAAAACh0RVh0ZGF0ZTp0aW1lc3RhbXAAMjAyNi0xMS0yN1QxNTozOToyMiswMDowMPMIf0cAAAAASUVORK5CYII='
const ALIGNMENT = {left: 'flex-end', right: 'flex-start', single: 'center'} as const

const Stack = native('opmStack', 'RNSScreenStack')
const Page = native('opmPage', 'RNSScreen')
const SafeArea = native('opmSafeArea', 'RNCSafeAreaView')
const NativeImage = native('opmImage', 'RCTImageView')

declare class ChapterActivities extends NativeModule<{chapterStartToken: (event: {readonly value: string}) => void}> {
	opened(url: string): PromiseLike<void>
}

const activity = requireNativeModule<ChapterActivities>('ChapterActivities')

// A chapter's Live Activity is dismissed once the chapter it announced is opened.
function dismissActivity(url: string) {
	return Effect.ignore(
		Effect.tryPromise({
			catch: cause => ChapterPushError.make({cause, message: 'The chapter Live Activity could not be dismissed.'}),
			try: () => activity.opened(url)
		}),
		{log: 'Warn'}
	)
}

const tokens = Stream.callback<string>(queue =>
	Effect.acquireRelease(
		Effect.sync(() =>
			activity.addListener('chapterStartToken', token => {
				Queue.offerUnsafe(queue, token.value)
			})
		),
		listener => Effect.sync(() => listener.remove())
	)
)

type ChapterActivityLink = typeof ChapterActivityLink.Type
const ChapterActivityLink = Schema.TemplateLiteralParser([
	variant.scheme,
	'://chapter/',
	Series,
	'/',
	ChapterNumberFromString
])

// A Live Activity's link opens its chapter, and dismisses the activity.
function chapterLink(url: string) {
	return Option.map(Schema.decodeUnknownOption(ChapterActivityLink)(url), parts => ({
		followed: dismissActivity(url),
		path: OpmRoute.print(OpmRoute.Library({params: {}, search: {chapter: parts[4], series: parts[2]}}))
	}))
}

function image(src: string) {
	return NativeImage<never>()
		.prop('source', [{uri: src}])
		.prop('pointerEvents', 'none')
}

const components = nativeComponents<never>({hue: hues.opm})

function pane(id: string) {
	return Page<never>()
		.key(id)
		.prop('screenId', id)
		.prop('activityState', 2)
		.prop('statusBarStyle', 'light')
		.style({backgroundColor: black, bottom: 0, left: 0, position: 'absolute', right: 0, top: 0})
}

// The reader's system bar: every action, translucent over the pages and shown with the bars.
function header(h: Native.H<never>, screen: OpmScreen, toolbar: ToolbarOptions) {
	return Toolbar(h, toolbar)
		.prop('hidden', !screen.bars)
		.prop('hideBackButton', true)
		.prop('translucent', true)
		.prop('backgroundColor', 'transparent')
}

const edge = Boolean.match({onFalse: Function.constant(0), onTrue: Function.constant('50%' as const)})

function PageImage(
	h: Native.H<never>,
	screen: OpmScreen,
	page: OpmScreen['pages'][number],
	size: {height: number; width: number}
) {
	if (page.failed) {
		return (
			page.visible &&
			components.button(h, {label: 'Reload page', press: (el, event) => screen.retryPage(el, event, page.src)})
		)
	}
	return screen
		.shape(screen.shape(image(page.src), 'error', page.src), 'load', page.src)
		.prop('accessible', page.visible)
		.prop('accessibilityLabel', `Page ${page.index + 1}`)
		.prop('resizeMode', 'contain')
		.style(size)
}

function Reader(h: Native.H<never>, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) {
	const active = Array.filter(screen.pages, page => page.visible)
	const spread = active.length === 2
	const available = Boolean.match(screen.wide && !screen.listHidden, {
		onFalse: () => screen.width,
		onTrue: () => screen.width - screen.listWidth
	})
	const half = Number.max(0, (available - 1) / 2)
	// The taller page sets the shared height only if both pages fit inside the two halves.
	const height = Boolean.match(spread, {
		onFalse: () => screen.height,
		onTrue: () => Array.reduce(active, screen.height, (limit, page) => Number.min(limit, half / page.aspect))
	})
	function pending() {
		if (reader.ready) return undefined
		if (!reader.waiting) return h.text.style(styles.line).children('Chapter unavailable')
		return h.view
			.style({backgroundColor: '#202020', height: '100%', width: Number.min(available, screen.height * 0.71)})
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
			Array.map(screen.pages, page => {
				const width = Boolean.match(spread && page.visible, {
					onFalse: () => available,
					onTrue: () => Number.min(half, height * page.aspect)
				})
				return h.view
					.key(`${page.index}`)
					.style({
						alignItems: ALIGNMENT[page.side],
						bottom: 0,
						justifyContent: 'center',
						left: edge(page.side === 'right'),
						opacity: Boolean.match(page.visible, {onFalse: Function.constant(0), onTrue: Function.constant(1)}),
						position: 'absolute',
						right: edge(page.side === 'left'),
						top: 0,
						...(spread &&
							page.visible && {
								marginLeft: Boolean.match(page.side === 'right', {
									onFalse: Function.constant(0),
									onTrue: Function.constant(0.5)
								}),
								marginRight: Boolean.match(page.side === 'left', {
									onFalse: Function.constant(0),
									onTrue: Function.constant(0.5)
								})
							})
					})
					.prop('accessibilityElementsHidden', !page.visible)
					.prop(
						'pointerEvents',
						Boolean.match(page.visible, {onFalse: Function.constant('none'), onTrue: Function.constant('box-none')})
					)
					.children(PageImage(h, screen, page, {height, width}))
			})
		)
}

function Cover(
	h: Native.H<never>,
	screen: OpmScreen,
	row: ChapterRow,
	size: {height: number; radius: number; width: number}
) {
	return h.view
		.style({
			backgroundColor: '#2c2c2e',
			borderRadius: size.radius,
			height: size.height,
			overflow: 'hidden',
			width: size.width
		})
		.prop('accessibilityElementsHidden', true)
		.children(
			row.cover !== undefined &&
				row.loadCover &&
				screen
					.settle(screen.settle(image(row.cover), 'load', row.cover), 'error', row.cover)
					.prop('resizeMode', 'cover')
					.style({height: size.height, width: size.width})
		)
}

function Tile(h: Native.H<never>, screen: OpmScreen, row: ChapterRow) {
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
					Cover(h, screen, row, {height, radius: 12, width}),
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
									backgroundColor: hues.opm,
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
				.prop('numberOfLines', 1)
				.children(row.data.title),
			h.text.style(styles.line).prop('numberOfLines', 1).children(row.note),
			row.arc !== '' && h.text.style(styles.line).prop('numberOfLines', 1).children(row.arc)
		)
}

const drawing: OpmUi<Native.H<never>, PaneLeaf<Native.NoTextInput<never>>, View.Content<never>> = {
	...components,
	chapters: (h, _screen, _options, content) => h.view.children(content),
	cover: (h, screen, row) => Cover(h, screen, row, {height: 46, radius: 6, width: 32}),
	grid: (h, _screen, tiles) =>
		h.view
			.style({columnGap: 14, flexDirection: 'row', flexWrap: 'wrap', paddingVertical: 10, rowGap: 22})
			.children(tiles),
	leave: (h, label, press) => components.button(h, {label, press}),
	mark: MARK,
	native: true,
	problem: (h, text, actions) =>
		h.view
			.style({...PANE, alignItems: 'center', gap: 8, justifyContent: 'center', padding: 20})
			.children(h.text.style(styles.body).children(text), actions),
	reader: Reader,
	retry: (h, label, press) => components.button(h, {label, press}),
	signIn: (h, label, press) => components.button(h, {label, press}),
	stage: (h, screen, parts) => {
		const reader = parts.reader
		const beside = screen.reader !== undefined && screen.wide && parts.problem === undefined
		const pushed = screen.reader !== undefined && !screen.wide && parts.problem === undefined
		function content() {
			if (parts.problem !== undefined) return parts.problem
			if (!beside) return ListDetail(h, parts.library)
			return h.view.style(styles.panes).children(
				parts.list !== undefined &&
					SafeArea<never>()
						.style({width: screen.listWidth})
						.prop('edges', {bottom: 'additive', left: 'additive', right: 'additive', top: 'off'})
						.children(
							h.scroll
								.key(`${screen.series}:beside`)
								.style({...PANE, borderRightColor: fold, borderRightWidth: 1})
								.contentContainerStyle({
									...styles.rows,
									paddingTop: Boolean.match(screen.bars, {onFalse: Function.constant(8), onTrue: Function.constant(52)})
								})
								.prop('contentInsetAdjustmentBehavior', 'never')
								.prop('accessibilityLabel', 'Chapters')
								.children(parts.list)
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
					.prop('nativeContainerBackgroundColor', black)
					.children(
						pane('list')
							.prop('statusBarHidden', beside && !screen.bars)
							.prop('homeIndicatorHidden', beside && !screen.bars)
							.children(content(), beside && header(h, screen, parts.toolbar)),
						pushed &&
							screen.selection
								.back(pane('reader'), 'dismissed')
								.prop('statusBarHidden', !screen.bars)
								.prop('homeIndicatorHidden', !screen.bars)
								.children(reader, header(h, screen, parts.toolbar))
					)
			)
	},
	tile: (h, screen, row) => Tile(h, screen, row)
}

const App = OpmApp(Native.vocabulary, (h, screen) => Workspace(h, screen, drawing))

// The iPhone reports its push-to-start tokens, and asks Auth itself to end the shared session.
const layerActions = Layer.mergeAll(
	Layer.succeed(ChapterTokens, tokens),
	SignOut.toLayer(Effect.map(SignOutSession, signOut => () => signOut({failure: 'Could not clear the session'})))
)

const layerShell = layerIPhoneShell({
	link: chapterLink,
	linkScheme: variant.scheme,
	name: 'opm',
	replace: route => targetOf(route) !== undefined,
	route: OpmRoute
})

NativeApp.register(
	Layer.provide(
		NativeApp.mount(App, Router.props(OpmRoute)),
		Layer.provideMerge(layerOpm, Layer.provideMerge(layerActions, layerShell))
	)
)
