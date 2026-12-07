import {Array, Effect, Option, Schema, String, pipe} from 'effect'

import {GitHubComment, GitHubIssue, GitHubReadme, GitHubRepo} from './contract.ts'
import {replaceMatches} from './document.ts'
import {timeLimit, api, attempt, follow, decode} from './http.ts'

import {publicUrl} from '#notes/content.ts'
import {Extraction, NotesError} from '#notes/contract.ts'
import {canonical} from '#notes/shared.ts'

const issue = Effect.fnUntraced(function* (url: URL, repository: string, number: string) {
	const found = yield* decode(GitHubIssue, new URL(`https://api.github.com/repos/${repository}/issues/${number}`))
	const comments = yield* Effect.catchTag(
		timeLimit(
			'30 seconds',
			'GitHub comments took too long.',
			Option.none()
		)(
			decode(
				Schema.Array(GitHubComment),
				new URL(`https://api.github.com/repos/${repository}/issues/${number}/comments?per_page=100`)
			)
		),
		'NotesError',
		() => Effect.as(Effect.logWarning('GitHub issue comments could not be read'), Array.empty<GitHubComment>())
	)
	return Extraction.make({
		author: Option.some(found.user.login),
		image: Option.some(`https://opengraph.githubassets.com/1/${repository}/issues/${number}`),
		text: pipe(
			[found, ...comments],
			Array.map(post => Option.map(post.body, body => `**${post.user.login}**: ${body}`)),
			Array.getSomes,
			Array.prepend(`# ${found.title} (${found.state})`),
			Array.join('\n\n')
		),
		title: found.title,
		url: canonical(url),
		video: Option.none()
	})
})

// A repository without a README answers 404; the note keeps the description and topics.
const repositoryReadme = Effect.fnUntraced(function* (name: string) {
	const readmeResponse = yield* attempt(yield* publicUrl(new URL(`https://api.github.com/repos/${name}/readme`)), api)
	if (readmeResponse.status === 404) return Option.none<string>()
	const body = yield* pipe(
		readmeResponse.body,
		Effect.fromOption,
		Effect.mapError(() =>
			NotesError.make({
				cause: Option.none(),
				message: `The README answered with status ${readmeResponse.status}.`,
				reason: Option.none()
			})
		)
	)

	const source = (yield* Effect.mapError(Schema.decodeEffect(Schema.fromJsonString(GitHubReadme))(body), cause =>
		NotesError.make({
			cause: Option.some(cause),
			message: 'The README metadata could not be read.',
			reason: Option.none()
		})
	)).download_url
	// Its pictures and links name files beside it in the repository.
	return Option.some(
		replaceMatches((yield* follow(source, api, 0)).body, /(?<opening>!?\[[^\]]*\]\()(?<target>[^)\s]+)/gu, groups =>
			pipe(
				Option.liftThrowable(() => new URL(groups['target'] ?? '', source))(),
				Option.filter(() => !String.startsWith(groups['target'] ?? '', '#')),
				Option.match({
					onNone: () => `${groups['opening'] ?? ''}${groups['target'] ?? ''}`,
					onSome: link => `${groups['opening'] ?? ''}${link.href}`
				})
			)
		)
	)
})

const repository = Effect.fnUntraced(function* (url: URL, name: string) {
	const found = yield* decode(GitHubRepo, new URL(`https://api.github.com/repos/${name}`))
	const readme = yield* pipe(
		repositoryReadme(name),
		timeLimit('30 seconds', 'The GitHub README took too long.', Option.none()),
		Effect.catchTag('NotesError', () =>
			Effect.as(Effect.logWarning('GitHub repository README could not be read'), Option.none<string>())
		)
	)
	return Extraction.make({
		author: Option.some(found.owner.login),
		image: Option.some(`https://opengraph.githubassets.com/1/${name}`),
		text: pipe(
			[
				found.description,
				pipe(
					found.topics,
					Option.filter(Array.isReadonlyArrayNonEmpty),
					Option.map(topics => `Topics: ${Array.join(topics, ', ')}`)
				),
				Option.flatten(found.homepage),
				readme
			],
			Array.getSomes,
			Array.filter(String.isNonEmpty),
			Array.join('\n\n')
		),
		title: found.full_name,
		url: canonical(url),
		video: Option.none()
	})
})

export const gitHub = Effect.fn('Github.gitHub')(function* (url: URL) {
	const path = pipe(url.pathname, String.split('/'), Array.filter(String.isNonEmpty))
	const name = pipe(path, Array.take(2), Array.join('/'))
	if (path.length === 2) return yield* repository(url, name)
	return yield* pipe(
		Option.all([Array.get(path, 2), Array.get(path, 3)]),
		Option.filter(parts => parts[0] === 'issues' || parts[0] === 'pull'),
		Option.match({
			onNone: () =>
				Effect.fail(
					NotesError.make({
						cause: Option.none(),
						message: 'The GitHub page is neither a repository nor an issue.',
						reason: Option.none()
					})
				),
			onSome: parts => issue(url, name, parts[1])
		})
	)
})
