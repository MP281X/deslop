import {Array, Option} from 'effect'

import {Modifier} from '@deslop/components/native/modifiers'
import {list, opensMark, row, section} from '@deslop/components/native/pane'
import type {ColumnLayout} from '@deslop/components/native/split'
import {system} from '@deslop/components/native/swift-ui'
import type {Theme} from '@deslop/components/native/theme'
import {shownItem} from '@deslop/components/panes'
import {iphonePalettes} from '@deslop/components/tokens'

import {SECTION_TITLES, sections} from './screen.ts'

import {keyRows} from '#ai-proxy/iphone.ts'
import type {ListedScreen} from '#identity/screen.ts'
import {personEntry} from '#people/iphone.ts'
import {sessionRows} from '#sessions/iphone.ts'

const SYMBOLS = {keys: 'key', people: 'person.2', sessions: 'iphone'} as const

export function home(screen: ListedScreen, theme: Theme, layout: ColumnLayout) {
	return list<never>(system, {
		key: 'home',
		rows: section<never>(
			system,
			'sections',
			'',
			Array.map(sections({admin: screen.kind === 'directory'}), id =>
				row<never>(system, theme, {
					action:
						id === 'people' && Array.isReadonlyArrayNonEmpty(screen.waiting)
							? system
									.Text<never>()
									.prop('text', `${screen.waiting.length}`)
									.prop('modifiers', [
										Modifier.cases.font.make({textStyle: Option.some('caption'), weight: Option.some('bold')}),
										Modifier.cases.foregroundStyle.make({style: iphonePalettes.dark.ink}),
										Modifier.cases.frame.make({minHeight: Option.some(20), minWidth: Option.some(20)}),
										Modifier.cases.background.make({shape: Option.some('circle'), style: iphonePalettes.light.error}),
										Modifier.cases.accessibilityLabel.make({label: `${screen.waiting.length} waiting`})
									])
							: !layout.beside && opensMark<never>(system, 'inside'),
					id,
					mark: system
						.Image<never>()
						.prop('systemName', SYMBOLS[id])
						.prop('modifiers', [
							Modifier.cases.foregroundStyle.make({style: iphonePalettes[theme.scheme].new}),
							Modifier.cases.frame.make({width: Option.some(22)})
						]),
					name: SECTION_TITLES[id]
				})
			)
		),
		selection: {
			id: shownItem({beside: layout.beside, chosen: screen.directory.selected, opensOn: Option.some(screen.section)}),
			select: screen.directory.chosen
		}
	})
}

export function detail(screen: ListedScreen, theme: Theme) {
	const id = screen.section
	const draw = {
		keys: () => keyRows(screen, theme),
		people: () => Array.map([...screen.waiting, ...screen.members], person => personEntry(screen, theme, person)),
		sessions: () => sessionRows(screen, theme)
	}
	return {
		content: () => list<never>(system, {key: id, rows: section<never>(system, id, '', draw[id]())}),
		place: `gateway:${screen.accountGeneration}:${id}`,
		read: screen.home.sectionReads[id],
		title: SECTION_TITLES[id]
	}
}
