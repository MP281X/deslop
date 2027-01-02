import './system.css'
import './gallery.css'

import {Array, Function, Option, Record} from 'effect'

import type {Html} from 'effect/ui/html'

import {Answer} from './answer.ts'
import {TagLink, TagRail} from './article.ts'
import {failureToast} from './components.ts'
import {Button, IconButton} from './controls.ts'
import {Empty, Spinner} from './feedback.ts'
import {Markdown} from './markdown.ts'
import {Shell} from './shell.ts'
import type {AccountOptions} from './shell.ts'
import {Mark} from './status.ts'
import {TileBones, Tiles, panelLayout} from './tiles.ts'
import {WallCard} from './wall.ts'

import {Profile, SignedIn} from '#src/shared/model.ts'
import type {Press} from '#src/shared/model.ts'
import {LOADING, READY, RETRY} from '#src/shared/panes.ts'
import type {Scheme} from '#src/shared/tokens.ts'
import {HOURS, Hour, Tile, TileId, TileMark, Wall} from '#src/shared/wall.ts'

// A cover at a chapter's shape.
const COVER = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="112"><rect width="80" height="112" fill="gray"/></svg>')}`

// Each form a text by an AI takes.
const NOTE = `## Palette
![A cover](picture:0)

- Moss #5A7247
- Clay #D96C4A

## Steps
1. Copy [the skill](https://example.com/skills).
2. Run \`vp check\` **once**.

\`\`\`
cp -r skill ~/.agents/skills
\`\`\`

| Plan | Price | Memory | Regions | Cold start |
| --- | --- | --- | --- | --- |
| Boulder | $24 | 4 GB | 11 regions | 90 ms |

> Ask, wait, then ask again.`

const MARKS: Record.ReadonlyRecord<string, TileMark> = {
	anthropic: TileMark.cases.Brand.make({brand: 'anthropic'}),
	opencode: TileMark.cases.Brand.make({brand: 'opencode'}),
	phone: TileMark.cases.Symbol.make({symbol: 'iphone'})
}

// One tile failing, as a wall leads with it, beside a company's logo and a tile that holds two others.
const WALL = Array.map(['stash', 'opm', 'trips', 'anthropic', 'helpers', 'opencode', 'phone'], app => {
	const isBroken = app === 'stash'
	return Tile.make({
		facts: [{label: 'Route', value: 'GET /pictures'}],
		figure: '42',
		health: isBroken ? 'broken' : 'fine',
		hours: Array.makeBy(HOURS, at =>
			Hour.make(isBroken && at > 20 ? {health: 'broken', much: 2.5} : {health: 'fine', much: 1 + Math.sin(at / 2)})
		),
		id: TileId.make(app),
		mark: Record.get(MARKS, app),
		name: app,
		within: Option.liftPredicate(TileId.make('helpers'), () => app === 'opencode' || app === 'phone'),
		words: isBroken ? 'pictures lost' : 'runs today'
	})
})

function galleryAccount(still: Press) {
	return {
		account: Option.some(SignedIn.make({profile: Profile.make({avatar: Option.none(), name: 'Ada'}), signOut: true})),
		pending: false,
		press: still
	} satisfies AccountOptions
}

// The primitives in one scheme: `vp run --filter @deslop/components gallery` stands the light and the dark side by side. `still` is the press every control gets, going nowhere.
export function Gallery<M>(h: Html.H<M>, scheme: Scheme, still: Press) {
	return h.section
		.key(scheme)
		.class('ui-gallery')
		.attrs({'aria-label': scheme, 'data-scheme': scheme})
		.style({colorScheme: scheme})
		.children(
			Shell(h, {
				account: galleryAccount(still),
				app: 'opm',
				list: {
					content: () =>
						Tiles(h, {
							key: `tiles:${scheme}`,
							label: 'Chapters',
							layout: panelLayout(12),
							opened: Option.none(),
							rows: Array.makeBy(12, at => ({id: `${at}`})),
							tile: note => ({
								badge: {
									label: '211',
									symbol: note.id === '2' ? 'scroll' : undefined,
									tone: note.id === '5' ? 'error' : undefined
								},
								dimmed: note.id === '9',
								fresh: note.id === '2' || note.id === '3',
								href: `#${note.id}`,
								label: `Chapter ${note.id}`,
								lost: still,
								open: Function.identity,
								progress: note.id === '0' ? 0.4 : undefined,
								src: Option.liftPredicate(COVER, () => note.id !== '4'),
								title: `Chapter ${note.id}`
							}),
							words: () => ['211']
						}),
					filters: TagRail(h, 'Series').children(
						Array.map(['All', 'Manga', 'Webcomic'], (tag, index) =>
							TagLink(h, {current: index === 0, href: `#${tag}`, label: tag})
						)
					),
					read: READY,
					title: 'Chapters',
					waiting: Function.constUndefined
				},
				name: 'OPM',
				notice: {act: Option.some(RETRY), text: 'Showing the last reading from 2 min ago'},
				retry: still
			}),
			Shell(h, {
				account: {...galleryAccount(still), account: Option.none()},
				app: 'stash',
				list: {
					content: Function.constUndefined,
					read: LOADING,
					title: 'Loading',
					waiting: () => TileBones(h, panelLayout(12), {key: scheme, pictures: true})
				},
				name: 'Stash',
				retry: still
			}),
			// An answer in T3 Code, whose frame is the host's.
			h.div.class('ui-mcp').children(WallCard(h, {app: 'gateway', noun: 'apps', wall: Wall.make({tiles: WALL})})),
			h.div.class('ui-mcp').children(
				Answer(h, {
					form: 'rows',
					items: [
						{
							end: {text: '24m'},
							key: 'note',
							lead: Mark(h, {large: true, symbol: 'link'}),
							line: {text: 'example.com'},
							title: 'A note with a title long enough that it has to end in an ellipsis on a narrow screen'
						},
						{end: {text: 'Platform 9', tone: 'warning'}, key: 'ride', note: '10:54 – 12:18', title: 'FR 9737'}
					]
				})
			),
			h.div
				.class('ui-mcp')
				.children(
					Markdown(h, {
						picture: picture => h.img.attrs({alt: picture.label, src: COVER}),
						read: READY,
						retry: still,
						text: NOTE
					})
				),
			h.div.class('ui-mcp').children(WallCard(h, {app: 'trips', noun: 'trips', wall: Wall.make({tiles: []})})),
			h.div
				.class('ui-mcp')
				.children(
					Button(h, {variant: 'primary'}).children('Add item'),
					Button(h).children('Cancel'),
					Button(h, {variant: 'danger'}).children('Delete'),
					Button(h, {disabled: true}).children('Disabled'),
					IconButton(h, {label: 'Refresh', symbol: 'arrow.clockwise'}),
					IconButton(h, {danger: true, label: 'Delete', symbol: 'trash'}),
					failureToast(h, {cause: 'The machine did not answer', dismiss: still, label: 'Couldn’t delete FR 206'}).style(
						{position: 'static', transform: 'none'}
					),
					Empty(h, {symbol: 'doc.text', title: 'Nothing saved yet'}),
					Empty(h, {
						cause: 'connect ECONNREFUSED',
						symbol: 'exclamationmark.triangle',
						title: 'Deploy is unreachable',
						tone: 'error'
					}),
					Spinner(h, 'Loading')
				)
		)
}
