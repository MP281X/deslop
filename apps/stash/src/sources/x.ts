import {
	Number,
	Array,
	DateTime,
	Duration,
	Function,
	HashMap,
	HashSet,
	Match,
	Option,
	Order,
	Result,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {PostId} from './contract.ts'
import type {FxConversation, FxAnyPost, TikTokPage} from './contract.ts'

import type {MediaMetadata} from '#media/contract.ts'
import {Extraction} from '#notes/contract.ts'
import {X_MEDIA_LINK, canonical, plainText} from '#notes/shared.ts'

const X_LINK = /^https?:\/\/(?:[\w-]+\.)?(?:x|twitter)\.com\//u

const byTime = Order.mapInput(DateTime.Order, (post: FxAnyPost) => post.created_timestamp)

const byLikes = Order.mapInput(Order.flip(Order.Number), (post: FxAnyPost) =>
	Option.getOrElse(post.likes, Function.constant(0))
)

export function tikTokExtraction(
	item: TikTokPage['__DEFAULT_SCOPE__']['webapp.video-detail']['itemInfo']['itemStruct'],
	url: URL
) {
	const images = Array.filterMap(item.imagePost.images, image =>
		Result.fromOption(Array.head(image.imageURL.urlList), Function.constUndefined)
	)
	const words = pipe(
		[...Option.toArray(item.imagePost.title), item.desc],
		Array.map(plainText),
		Array.filter(String.isNonEmpty)
	)
	return Extraction.make({
		author: Option.some(item.author.nickname),
		image: Array.head(images),
		opening: Array.head(words),
		// Every slide at full size, in order, so the words on them are read where they stand.
		text: Array.join(
			[
				...words,
				...Array.map(images, (image, index) => `![Slide ${Number.increment(index)} of ${images.length}](${image})`)
			],
			'\n\n'
		),
		title: `${item.author.nickname} on TikTok`,
		url: canonical(url),
		video: Option.none()
	})
}

// A TikTok video as its own page describes it.
export function tikTokVideo(media: MediaMetadata, url: URL) {
	const author = Option.orElse(media.channel, () => media.uploader)
	const words = Option.map(media.description, plainText)
	return Extraction.make({
		author,
		image: media.thumbnail,
		opening: words,
		text: Option.getOrElse(words, Function.constant('')),
		title: `${Option.getOrElse(author, Function.constant('A video'))} on TikTok`,
		url: canonical(url),
		video: Option.none()
	})
}

// Whether a link is one of the post's own photos or videos, which the post shows already; another post's stays a link to read.
function ownMedia(post: FxAnyPost, link: string) {
	return pipe(
		link,
		String.match(X_MEDIA_LINK),
		Option.exists(found => found.groups?.['id'] === post.id)
	)
}

// A post's words, without the addresses of its own photos and videos.
function wordsOf(post: FxAnyPost) {
	return pipe(
		plainText(post.text),
		String.split(' '),
		Array.filter(word => !ownMedia(post, word)),
		Array.join(' ')
	)
}

function photosOf(post: FxAnyPost) {
	return [
		...post.media.pipe(
			Option.flatMap(Struct.get('all')),
			Option.toArray,
			Array.flatten,
			Array.filter(item => item.type === 'photo'),
			Array.map(Struct.get('url'))
		),
		...Array.getSomes(
			pipe(
				post.article,
				Option.flatMap(Struct.get('media_entities')),
				Option.getOrElse(Array.empty),
				Array.map(entity => entity.media_info.original_img_url)
			)
		)
	]
}

// A post's text replaces what it shows with these addresses.
function facetLinks(post: FxAnyPost) {
	return pipe(
		post.raw_text,
		Option.map(Struct.get('facets')),
		Option.getOrElse(Array.empty),
		Array.map(Struct.get('replacement')),
		Array.getSomes
	)
}

// Whether a link a post names is one to read: not its own photo or video, which it shows already, nor an X page other than a post.
function followed(post: FxAnyPost, link: string) {
	return !ownMedia(post, link) && (!X_LINK.test(link) || String.includes(link, '/status/'))
}

// A post's photos where the post shows them, and the links it names.
function pictured(post: FxAnyPost) {
	return Array.join(
		[
			...Array.map(
				photosOf(post),
				(photo, index) => `![Photo ${Number.increment(index)} by @${post.author.screen_name}](${photo})`
			),
			...pipe(
				facetLinks(post),
				Array.filter(link => followed(post, link)),
				// Written as Markdown, its own parentheses escaped so the address reads whole.
				Array.map(link => `[${link}](${pipe(link, String.replaceAll('(', '%28'), String.replaceAll(')', '%29'))})`)
			)
		],
		'\n'
	)
}

// A post's words, then what it shows.
function written(post: FxAnyPost) {
	return pipe([wordsOf(post), pictured(post)], Array.filter(String.isNonEmpty), Array.join('\n\n'))
}

// A block's entity ranges name entityMap entries by their key; links and code blocks live there.
function said(post: FxAnyPost) {
	return pipe(
		[
			`**${post.author.name} (@${post.author.screen_name})**: ${wordsOf(post)}`,
			pictured(post),
			Option.match(post.article, {
				onNone: Function.constant(''),
				onSome: article => {
					// findFirst used the first entry when a source repeated a key.
					const entities = HashMap.fromIterable(
						Array.map(Array.reverse(article.content.entityMap), entity =>
							Tuple.make(entity.key, Option.firstSomeOf([entity.value.data.markdown, entity.value.data.url]))
						)
					)
					const lines = Array.filterMap(article.content.blocks, block => {
						const attached = Array.filterMap(block.entityRanges, range =>
							pipe(entities, HashMap.get(`${range.key}`), Option.flatten, Result.fromOption(Function.constUndefined))
						)
						const text = pipe([String.trim(block.text), ...attached], Array.filter(String.isNonEmpty), Array.join(' '))
						if (String.isEmpty(text)) return Result.failVoid
						return Result.succeed(
							pipe(
								Match.value(block.type),
								Match.when('header-one', () => `# ${text}`),
								Match.when('header-two', () => `## ${text}`),
								Match.when('header-three', () => `### ${text}`),
								Match.when('unordered-list-item', () => `- ${text}`),
								Match.when('ordered-list-item', () => `1. ${text}`),
								Match.when('blockquote', () => `> ${text}`),
								Match.orElse(() => text)
							)
						)
					})
					return `# ${article.title}\n\n${Array.join(lines, '\n\n')}`
				}
			})
		],
		Array.filter(String.isNonEmpty),
		Array.join('\n\n')
	)
}

function section(title: string, entries: string[]) {
	if (Array.isReadonlyArrayEmpty(entries)) return ''
	return `## ${title}\n\n${Array.join(entries, '\n\n')}`
}

export function conversationPlan(conversation: FxConversation, status: FxAnyPost, quote: Option.Option<FxAnyPost>) {
	const replies: readonly FxAnyPost[] = Option.getOrElse(conversation.replies, () => [])
	const byId = HashMap.fromIterable(Array.map(Array.reverse(replies), post => Tuple.make(post.id, post)))
	// The author's follow-ups answer the saved post or an earlier follow-up; the author's answers to readers stay replies.
	const followUps = pipe(
		replies,
		Array.filter(post => post.author.id === status.author.id),
		Array.sort(byTime),
		Array.mapAccum(HashSet.make(status.id), (chain, post) => {
			if (
				!Option.exists(
					pipe(
						post.replying_to,
						Option.flatten,
						Option.flatMap(parent => Option.flatten(parent.status))
					),
					id => HashSet.has(chain, id)
				)
			) {
				return Tuple.make(chain, Option.none<FxAnyPost>())
			}
			return Tuple.make(HashSet.add(chain, post.id), Option.some(post))
		}),
		result => Array.getSomes(result[1])
	)
	const earlier = pipe(
		Array.flatten(Option.toArray(conversation.thread)),
		Array.filter(post => post.id !== status.id),
		Array.sort(byTime)
	)
	const shown = [status, ...followUps, ...Option.toArray(quote)]
	// The posts above the saved one come after it, so its own links and photos lead.
	const context = [...shown, ...earlier]
	const contextIds = HashSet.fromIterable(Array.map(context, Struct.get('id')))
	return {
		byId,
		context,
		earlier,
		followUpIds: HashSet.fromIterable(Array.map(followUps, Struct.get('id'))),
		followUps,
		posts: pipe(
			Array.dedupe(Array.flatMap(context, facetLinks)),
			Array.filterMap(link =>
				pipe(
					String.match(link, /(?:x|twitter)\.com\/[^/]+\/status\/(?<id>\d+)/u),
					Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['id'])),
					Option.map(id => PostId.make(id)),
					Result.fromOption(Function.constUndefined)
				)
			),
			Array.filter(linkedId => !HashSet.has(contextIds, linkedId)),
			Array.dedupe,
			Array.take(5)
		),
		quote,
		replies,
		shown,
		status
	}
}

export function conversationExtraction(
	url: URL,
	plan: ReturnType<typeof conversationPlan>,
	linked: readonly Option.Option<FxAnyPost>[]
) {
	const posts = Array.getSomes(linked)
	const media = Array.flatMap(plan.shown, post =>
		pipe(post.media, Option.flatMap(Struct.get('all')), Option.getOrElse(Array.empty))
	)
	const photos = Array.flatMap([...plan.context, ...posts], photosOf)
	const own = Array.head(photosOf(plan.status))
	// A video stands before the pictures of the posts around it, unless its post has a photo.
	const cover = pipe(
		Array.head(media),
		Option.filter(item => item.type !== 'photo' && Option.isNone(own)),
		Option.flatMap(Struct.get('thumbnail_url'))
	)
	return Extraction.make({
		author: Option.some(plan.status.author.name),
		image: Option.firstSomeOf([own, cover, Array.head(photos)]),
		opening: pipe(
			plan.status.article,
			Option.map(Struct.get('title')),
			Option.orElseSome(() => wordsOf(plan.status))
		),
		text: pipe(
			[
				Option.match(cover, {onNone: Function.constant(''), onSome: src => `![Cover](${src})`}),
				said(plan.status),
				...Array.map(plan.followUps, written),
				Option.match(plan.quote, {onNone: Function.constant(''), onSome: post => `Quoting ${said(post)}`}),
				section('Earlier in the conversation', Array.map(plan.earlier, said)),
				section('Linked posts', Array.map(posts, said)),
				section(
					"The author's answers to readers",
					pipe(
						plan.replies,
						Array.filter(post => post.author.id === plan.status.author.id && !HashSet.has(plan.followUpIds, post.id)),
						Array.sort(byTime),
						Array.map(answer =>
							pipe(
								answer.replying_to,
								Option.flatten,
								Option.flatMap(parent => Option.flatten(parent.status)),
								Option.flatMap(parentId => HashMap.get(plan.byId, parentId)),
								Option.match({
									onNone: () => written(answer),
									onSome: question =>
										`**${question.author.name} (@${question.author.screen_name})** wrote: ${wordsOf(question)}\nThe author answered: ${written(answer)}`
								})
							)
						)
					)
				),
				section(
					'Replies',
					pipe(
						plan.replies,
						Array.filter(post => post.author.id !== plan.status.author.id),
						Array.sort(byLikes),
						// Likes tell which replies readers agreed with.
						Array.map(
							post =>
								`**${post.author.name} (@${post.author.screen_name})**${Option.match(post.likes, {
									onNone: Function.constant(''),
									onSome: likes => `, ${likes} likes`
								})}: ${written(post)}`
						)
					)
				)
			],
			Array.filter(String.isNonEmpty),
			Array.join('\n\n')
		),
		title: `${plan.status.author.name} on X`,
		url: canonical(url),
		video: pipe(
			// A clip with speech says more than a looping GIF beside it.
			Array.findFirst(media, item => item.type === 'video'),
			Option.orElse(() => Array.findFirst(media, item => item.type === 'gif')),
			// In the best size that stays under 3 Mbit/s and 100 MB, enough to see and hear it by; its own address is the largest, a gigabyte for a long one.
			Option.map(item => {
				const seconds = Option.match(item.duration, {onNone: Function.constant(0), onSome: Duration.toSeconds})
				const sizes = pipe(
					Option.toArray(item.formats),
					Array.flatten,
					Array.filterMap(format =>
						pipe(
							format.bitrate,
							Option.map((bitrate: number) => ({bitrate, url: format.url})),
							Result.fromOption(Function.constUndefined)
						)
					),
					Array.sortWith(Struct.get('bitrate'), Order.Number)
				)
				return pipe(
					Array.findLast(sizes, size => size.bitrate <= 3_000_000 && size.bitrate * seconds <= 800_000_000),
					Option.orElse(() => Array.head(sizes)),
					Option.match({onNone: () => item.url, onSome: Struct.get('url')})
				)
			})
		)
	})
}
