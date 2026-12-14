import {Schema, pipe} from 'effect'

import {DateTimeUtcFromFiniteSeconds} from '@deslop/runtime/shared/time'

export type PostId = typeof PostId.Type
export const PostId = pipe(Schema.String, Schema.brand('PostId'))
export type PostAuthorId = typeof PostAuthorId.Type
export const PostAuthorId = pipe(Schema.String, Schema.brand('PostAuthorId'))

export class FxArticle extends Schema.Class<FxArticle, {readonly brand: unique symbol}>('stash/FxArticle')({
	content: Schema.Struct({
		blocks: Schema.Array(
			Schema.Struct({
				entityRanges: Schema.Array(Schema.Struct({key: Schema.Finite})),
				text: Schema.String,
				type: Schema.String
			})
		),
		entityMap: Schema.Array(
			Schema.Struct({
				key: Schema.String,
				value: Schema.Struct({
					data: Schema.Struct({
						markdown: Schema.OptionFromOptionalKey(Schema.String),
						url: Schema.OptionFromOptionalKey(Schema.String)
					}),
					type: Schema.String
				})
			})
		)
	}),
	media_entities: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({media_info: Schema.Struct({original_img_url: Schema.OptionFromOptionalKey(Schema.String)})})
		)
	),
	title: Schema.String
}) {}

export class FxPost extends Schema.Class<FxPost, {readonly brand: unique symbol}>('stash/FxPost')({
	article: Schema.OptionFromOptionalKey(FxArticle),
	author: Schema.Struct({id: PostAuthorId, name: Schema.String, screen_name: Schema.String}),
	created_timestamp: DateTimeUtcFromFiniteSeconds,
	id: PostId,
	likes: Schema.OptionFromOptionalKey(Schema.Finite),
	media: Schema.OptionFromOptionalKey(
		Schema.Struct({
			all: Schema.OptionFromOptionalKey(
				Schema.Array(
					Schema.Struct({
						thumbnail_url: Schema.OptionFromOptionalKey(Schema.String),
						type: Schema.String,
						url: Schema.String
					})
				)
			)
		})
	),
	raw_text: Schema.OptionFromOptionalKey(
		Schema.Struct({facets: Schema.Array(Schema.Struct({replacement: Schema.OptionFromOptionalKey(Schema.String)}))})
	),
	replying_to: Schema.OptionFromOptionalKey(
		Schema.OptionFromNullOr(Schema.Struct({status: Schema.OptionFromOptionalKey(Schema.OptionFromNullOr(PostId))}))
	),
	text: Schema.String
}) {}

// A post as its own status answer gives it, with the post it quotes.
export class FxQuoting extends FxPost.extend<FxQuoting>('stash/FxQuoting')({
	quote: Schema.OptionFromOptionalKey(FxPost)
}) {}

// A post as any answer gives it: within a conversation, or alone with the post it quotes.
export type FxAnyPost = FxPost | FxQuoting

export class FxStatus extends Schema.Class<FxStatus, {readonly brand: unique symbol}>('stash/FxStatus')({
	status: FxQuoting
}) {}

// `thread` holds the posts above the saved one and the saved post itself; `replies` holds the posts below it.
export class FxConversation extends Schema.Class<FxConversation, {readonly brand: unique symbol}>(
	'stash/FxConversation'
)({
	...FxStatus.fields,
	replies: Schema.OptionFromOptionalKey(Schema.Array(FxPost)),
	thread: Schema.OptionFromOptionalKey(Schema.Array(FxPost))
}) {}

export class OEmbed extends Schema.Class<OEmbed, {readonly brand: unique symbol}>('stash/OEmbed')({
	author_name: Schema.OptionFromOptionalKey(Schema.String),
	html: Schema.OptionFromOptionalKey(Schema.String),
	thumbnail_url: Schema.OptionFromOptionalKey(Schema.String),
	title: Schema.OptionFromOptionalKey(Schema.String)
}) {}

export class TikTokPage extends Schema.Class<TikTokPage, {readonly brand: unique symbol}>('stash/TikTokPage')({
	__DEFAULT_SCOPE__: Schema.Struct({
		'webapp.video-detail': Schema.Struct({
			itemInfo: Schema.Struct({
				itemStruct: Schema.Struct({
					author: Schema.Struct({nickname: Schema.String}),
					desc: Schema.String,
					imagePost: Schema.Struct({
						images: Schema.Array(Schema.Struct({imageURL: Schema.Struct({urlList: Schema.Array(Schema.String)})})),
						title: Schema.OptionFromOptionalKey(Schema.String)
					})
				})
			})
		})
	})
}) {}

export class GitHubRepo extends Schema.Class<GitHubRepo, {readonly brand: unique symbol}>('stash/GitHubRepo')({
	description: Schema.OptionFromNullOr(Schema.String),
	full_name: Schema.String,
	homepage: Schema.OptionFromOptionalKey(Schema.OptionFromNullOr(Schema.String)),
	owner: Schema.Struct({login: Schema.String}),
	topics: Schema.OptionFromOptionalKey(Schema.Array(Schema.String))
}) {}

export class GitHubComment extends Schema.Class<GitHubComment, {readonly brand: unique symbol}>('stash/GitHubComment')({
	body: Schema.OptionFromNullOr(Schema.String),
	user: Schema.Struct({login: Schema.String})
}) {}

export class GitHubIssue extends Schema.Class<GitHubIssue, {readonly brand: unique symbol}>('stash/GitHubIssue')({
	...GitHubComment.fields,
	state: Schema.String,
	title: Schema.String
}) {}

export class GitHubReadme extends Schema.Class<GitHubReadme, {readonly brand: unique symbol}>('stash/GitHubReadme')({
	download_url: Schema.URLFromString
}) {}

export class Reader extends Schema.Class<Reader, {readonly brand: unique symbol}>('stash/Reader')({
	data: Schema.Struct({content: Schema.String, title: Schema.String})
}) {}
