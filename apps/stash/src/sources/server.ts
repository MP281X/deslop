import {Array, Boolean, Context, Effect, Function, Layer, Option, Ref, Result, Schema, String, flow, pipe} from 'effect'

import {load} from 'cheerio'
import {Dns} from 'effect/net'

import {pageText} from './article.ts'
import {FxConversation, FxStatus, OEmbed, Reader, TikTokPage} from './contract.ts'
import type {FxPost} from './contract.ts'
import {gitHub} from './github.ts'
import {imageBytes, Exit, timeLimit, page, api, attempt, follow, decode} from './http.ts'
import {readPublicArticle} from './reader.ts'
import {conversationExtraction, conversationPhotos, conversationPlan, tikTokExtraction} from './x.ts'

import {sourceProxy} from '#media/server.ts'
import {plainText} from '#notes/content.ts'
import {Extraction, ImageType, NotesError} from '#notes/contract.ts'
import type {Image} from '#notes/contract.ts'
import {canonical, isYouTube, sourceOf} from '#notes/shared.ts'

const CHALLENGE =
	/Just a moment\.\.\.|Verify you are human|Attention Required! \| Cloudflare|Enable JavaScript and cookies to continue|Performing security verification/u

function fx<S extends Schema.Constraint>(schema: S, path: string) {
	return decode(schema, new URL(`https://api.fxtwitter.com/2/${path}`))
}

// The conversation answer sometimes drops an article's body; the post's own answer keeps it.
function whole<A extends FxPost>(post: A) {
	if (
		Option.match(post.article, {
			onNone: Function.constTrue,
			onSome: article => Array.isReadonlyArrayNonEmpty(article.content.blocks)
		})
	) {
		return Effect.succeed(post)
	}
	return pipe(
		fx(FxStatus, `status/${post.id}`),
		Effect.map(found => ({...post, ...found.status})),
		Effect.catch(error => Effect.as(Effect.logWarning('The article body was not read', error), post))
	)
}

const resolve = Effect.fnUntraced(function* (url: URL, hops: number): Effect.fn.Return<URL, NotesError, Dns.Dns> {
	if (!Array.contains(['vm.tiktok.com', 'vt.tiktok.com', 't.co'], url.hostname)) return url
	const answer = yield* attempt(url, () => Effect.void)
	if (answer.location === undefined || hops === 5) {
		return yield* NotesError.make({message: 'The short link leads to no post.'})
	}
	return yield* resolve(new URL(answer.location, url), hops + 1)
})

const fetchOEmbed = Effect.fnUntraced(function* (endpoint: string, url: URL, title: (embed: OEmbed) => string) {
	const embed = yield* decode(OEmbed, new URL(`${endpoint}${encodeURIComponent(url.href)}`))
	return Extraction.make({
		author: embed.author_name,
		image: embed.thumbnail_url,
		slides: Option.none(),
		text: plainText(Option.getOrElse(embed.title, Function.constant(''))),
		title: title(embed),
		url: canonical(url),
		video: Option.none()
	})
})

const xOEmbed = Effect.fnUntraced(function* (url: URL) {
	const embed = yield* decode(
		OEmbed,
		new URL(`https://publish.x.com/oembed?omit_script=true&dnt=true&url=${encodeURIComponent(url.href)}`)
	)
	return Extraction.make({
		author: embed.author_name,
		image: Option.none(),
		slides: Option.none(),
		text: plainText(load(Option.getOrElse(embed.html, Function.constant('')))('blockquote p').text()),
		title: `${Option.getOrElse(embed.author_name, Function.constant('A post'))} on X`,
		url: canonical(url),
		// Without the thread nothing says whether the post has a video, so yt-dlp tries.
		video: Option.some(canonical(url))
	})
})

// A photo post has no oEmbed and yt-dlp cannot read it, but its page under /video/ holds every slide.
const tikTokPhotos = Effect.fnUntraced(function* (url: URL) {
	const html = yield* follow(new URL(String.replace(url.href, '/photo/', '/video/')), api, 0)
	const item = (yield* Effect.mapError(
		Schema.decodeEffect(Schema.fromJsonString(TikTokPage))(
			load(html.body)('#__UNIVERSAL_DATA_FOR_REHYDRATION__').text()
		),
		cause => NotesError.make({cause, message: 'The TikTok photo post is unreadable.', reason: 'UnreadablePhoto'})
	)).__DEFAULT_SCOPE__['webapp.video-detail'].itemInfo.itemStruct
	return tikTokExtraction(item, url)
})

function isTikTokPhoto(url: URL) {
	return sourceOf(url.href) === 'TikTok' && String.includes('/photo/')(url.pathname)
}

// TikTok answers some exits with a login page instead of the post.
const retriedTikTokPhotos = Effect.fnUntraced(function* (url: URL) {
	return yield* Effect.retry(tikTokPhotos(url), {
		times: Boolean.match(Option.isSome(yield* Exit), {onFalse: Function.constant(0), onTrue: Function.constant(2)}),
		while: error => error.reason === 'UnreadablePhoto'
	})
})

const reader = Effect.fnUntraced(function* (url: URL, captured: URL) {
	const answer = yield* readPublicArticle(captured, url, target =>
		timeLimit('30 seconds', 'The reader took too long.')(decode(Reader, target))
	)
	if (CHALLENGE.test(answer.data.content) || String.isEmpty(String.trim(answer.data.content))) {
		return yield* NotesError.make({message: 'The site blocks automated reading.'})
	}
	return Extraction.make({
		author: Option.some(url.hostname),
		image: Option.none(),
		slides: Option.none(),
		text: answer.data.content,
		title: plainText(answer.data.title),
		url: canonical(url),
		video: Option.none()
	})
})

const readPage = Effect.fnUntraced(function* (url: URL, captured: URL = url) {
	const last = yield* Ref.make(url)
	const loaded = yield* pipe(
		follow(url, page, 0, target => Ref.set(last, target)),
		Effect.filterOrFail(
			found => !CHALLENGE.test(found.body),
			() => NotesError.make({message: 'The site answered with a bot check.'})
		),
		Effect.result
	)
	const target = yield* Ref.get(last)
	return yield* Result.match(loaded, {
		onFailure: error =>
			Effect.mapError(reader(target, captured), refused => {
				if (refused.reason === 'ReaderPrivate') return refused
				return error
			}),
		onSuccess: found => {
			if (!String.includes('text/html')(String.toLowerCase(found.type))) return reader(found.url, captured)
			return pipe(
				pageText(found.body, found.url),
				Option.liftPredicate(extraction => String.isNonEmpty(extraction.text)),
				Option.match({
					onNone: () => reader(found.url, captured),
					onSome: extraction =>
						Boolean.match(String.length(extraction.text) * 40 < String.length(found.body), {
							onFalse: () => Effect.succeed(extraction),
							onTrue: () =>
								pipe(
									reader(found.url, captured),
									Effect.tapError(error =>
										Effect.logWarning('The rendered article could not be read; keeping its extracted text', error)
									),
									Effect.option,
									Effect.map(
										Option.match({
											onNone: () => extraction,
											onSome: rendered => ({...rendered, author: extraction.author, image: extraction.image})
										})
									)
								)
						})
				})
			)
		}
	})
})

const xPlan = Effect.fnUntraced(function* (url: URL) {
	const id = yield* pipe(
		String.match(url.pathname, /\/status\/(\d+)/u),
		Option.flatMap(match => Array.get(match, 1)),
		Effect.fromOption,
		Effect.mapError(() => NotesError.make({message: 'The link names no post.'}))
	)
	const conversation = yield* fx(FxConversation, `conversation/${id}`)
	const status = yield* whole(conversation.status)
	return conversationPlan(conversation, status, yield* Effect.transposeOption(Option.map(status.quote, whole)))
})

function linkedPosts(plan: Effect.Success<ReturnType<typeof xPlan>>) {
	return Effect.forEach(
		plan.posts,
		linkedId =>
			pipe(
				Effect.map(fx(FxStatus, `status/${linkedId}`), found => found.status),
				Effect.tapError(error => Effect.logWarning('The linked post was not read', error)),
				Effect.option
			),
		{concurrency: 'unbounded'}
	)
}

const xThread = Effect.fnUntraced(function* (url: URL) {
	const plan = yield* xPlan(url)
	const linked = yield* Effect.all(
		{
			pages: Effect.forEach(
				plan.pages,
				// A linked article or repository often holds what the post only points at.
				(linkedUrl: URL) =>
					pipe(
						Boolean.match(linkedUrl.hostname === 'github.com', {
							onFalse: () => readPage(linkedUrl),
							onTrue: () => Effect.catchTag(gitHub(linkedUrl), 'NotesError', () => readPage(linkedUrl))
						}),
						Effect.map(found => `### ${found.title}\n\n${found.url}\n\n${String.slice(0, 40_000)(found.text)}`),
						timeLimit('40 seconds', 'The linked page took too long.'),
						Effect.tapError(error => Effect.logWarning('The linked page was not read', error)),
						Effect.option
					),
				{concurrency: 'unbounded'}
			),
			posts: linkedPosts(plan)
		},
		{concurrency: 'unbounded'}
	)
	return conversationExtraction(url, plan, linked)
})

// The pictures of the post and what the thread around it shows, without reading the pages it links.
const xPhotos = Effect.fnUntraced(function* (url: URL) {
	const plan = yield* xPlan(url)
	return conversationPhotos(plan, Array.getSomes(yield* linkedPosts(plan)))
})

export class Sources extends Context.Service<
	Sources,
	{
		readonly extract: (url: string, captured?: string) => Effect.Effect<Extraction, NotesError>
		readonly image: (url: string) => Effect.Effect<Image, NotesError>
		readonly photos: (url: string) => Effect.Effect<string[], NotesError>
		readonly resolve: (url: string) => Effect.Effect<string, NotesError>
	}
>()('@deslop/stash/sources/server/Sources') {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const through = flow(
				Effect.provideService(Exit, yield* sourceProxy),
				Effect.provideService(Dns.Dns, yield* Dns.Dns)
			)

			return Sources.of({
				extract: Effect.fn('Sources.extract')(
					function* (link, captured = link) {
						const url = yield* resolve(new URL(link), 0)
						const source = sourceOf(url.href)
						if (isTikTokPhoto(url)) return yield* retriedTikTokPhotos(url)
						if (source === 'TikTok') {
							return yield* fetchOEmbed(
								'https://www.tiktok.com/oembed?url=',
								url,
								embed => `${Option.getOrElse(embed.author_name, Function.constant('A video'))} on TikTok`
							)
						}
						if (source === 'X') return yield* Effect.catchTag(xThread(url), 'NotesError', () => xOEmbed(url))
						// YouTube answers a datacenter address with a bot check, but its oEmbed still answers.
						if (isYouTube(url.href)) {
							return yield* fetchOEmbed('https://www.youtube.com/oembed?format=json&url=', url, embed =>
								plainText(Option.getOrElse(embed.title, Function.constant('A YouTube video')))
							)
						}
						const chosen = new URL(captured)
						const target = Boolean.match(url.origin === chosen.origin, {onFalse: () => url, onTrue: () => chosen})
						if (url.hostname === 'github.com') {
							return yield* Effect.catchTag(gitHub(url), 'NotesError', () => readPage(target, chosen))
						}
						return yield* readPage(target, chosen)
					},
					timeLimit('2 minutes', 'Reading the link took too long.'),
					through
				),
				image: Effect.fn('Sources.image')(
					function* (link) {
						const image = yield* follow(
							yield* Effect.try({
								catch: cause => NotesError.make({cause, message: 'The preview image link is invalid.'}),
								try: () => new URL(link)
							}),
							imageBytes,
							0
						)
						const type = yield* pipe(
							image.type,
							String.split(';'),
							Array.head,
							Option.map(String.trim),
							Option.filter(Schema.is(ImageType)),
							Effect.fromOption,
							Effect.mapError(() => NotesError.make({message: 'The preview is not a JPEG, PNG, WebP or GIF image.'}))
						)
						return {bytes: image.body, type}
					},
					timeLimit('15 seconds', 'Loading the preview image took too long.'),
					through
				),
				photos: Effect.fn('Sources.photos')(
					function* (link) {
						const url = yield* resolve(new URL(link), 0)
						if (isTikTokPhoto(url)) {
							const photos = yield* retriedTikTokPhotos(url)
							return [...Option.toArray(photos.image), ...Option.getOrElse(photos.slides, Array.empty<string>)]
						}
						if (sourceOf(url.href) === 'X') return yield* xPhotos(url)
						return Array.empty<string>()
					},
					timeLimit('1 minute', 'Reading the post took too long.'),
					through
				),
				resolve: Effect.fn('Sources.resolve')(
					function* (link) {
						return canonical(yield* resolve(new URL(link), 0))
					},
					timeLimit('15 seconds', 'The short link took too long to answer.'),
					through
				)
			})
		})
	)
}
