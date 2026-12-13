import {Array, DateTime, Function, HashSet, Match, Option, Order, Schema, String, Struct, pipe} from 'effect'

import type {UserId} from '@deslop/runtime/shared/auth'

import {commentOf} from './content.ts'
import {Note, NoteChangeResult} from './contract.ts'
import type {Capture, CaptureLocation, Failure, FileType, NoteChange} from './contract.ts'
import {captureTarget, sourceOf} from './shared.ts'

const earlier = Order.isLessThan(Order.Tuple([DateTime.Order, Order.String]))

// What a failed read waits for: nothing, its next automatic attempt, or the person once three automatic attempts have failed. A permanent failure is never exhausted, whatever its retries.
export type Outlook = typeof Outlook.Type
export const Outlook = Schema.TaggedUnion({Exhausted: {}, Permanent: {}, Scheduled: {at: Schema.DateTimeUtc}})

// The outlook a failure stores, decided from how it failed and how many automatic attempts it has had: ten minutes, doubling.
export function outlookOf(failure: Failure, retries: number, now: DateTime.Utc) {
	if (failure === 'Permanent') return Outlook.cases.Permanent.make({})
	if (retries >= 3) return Outlook.cases.Exhausted.make({})
	return Outlook.cases.Scheduled.make({at: DateTime.add(now, {minutes: 10 * 2 ** retries})})
}

// The outlook a stored failed row has: without a schedule it is exhausted, unless its failure is permanent.
export function storedOutlook(failure: Option.Option<Failure>, retryAt: Option.Option<DateTime.Utc>) {
	if (Option.contains(failure, 'Permanent')) return Outlook.cases.Permanent.make({})
	return Option.match(retryAt, {
		onNone: () => Outlook.cases.Exhausted.make({}),
		onSome: at => Outlook.cases.Scheduled.make({at})
	})
}

export function captureLocation(capture: Capture, receivedAt: DateTime.Utc) {
	return Option.map(
		Option.fromUndefinedOr(captureTarget(capture.text)),
		url => ({order: [receivedAt, capture.id], url}) satisfies CaptureLocation
	)
}

// Decide the change without writes so the caller can apply it to the latest note in its transaction.
export function changeNote(note: Note, update: NoteChange) {
	const fields = Struct.pick(note, Struct.keys(Note.fields))
	return pipe(
		Match.value(update),
		Match.tag('remove', () => NoteChangeResult.cases.Removed.make({})),
		Match.tag('share', change => {
			if (note.id === change.capture.id) return NoteChangeResult.cases.Unchanged.make({})
			// A comment is kept as it was written, once; dropping the words a note already has could turn `not final` and `do not publish` into `do publish`.
			const known = pipe(
				note.text,
				String.split('\n'),
				Array.append(note.text),
				Array.map(commentOf),
				HashSet.fromIterable
			)
			const comment = commentOf(change.capture.text)
			const words = HashSet.has(known, comment) ? '' : comment
			// The same address resent earlier, as captures racing one another do, is no new place to open.
			const location = Option.filter(
				change.location,
				candidate =>
					!Option.exists(note.openUrl, url => url === candidate.url) &&
					earlier(
						candidate.order,
						Option.getOrElse(note.openUrlOrder, () => [note.createdAt, note.id] as const)
					)
			)
			if (String.isEmpty(words) && Option.isNone(location)) return NoteChangeResult.cases.Unchanged.make({})
			return NoteChangeResult.cases.Changed.make({
				note: {
					...fields,
					...Option.match(location, {
						onNone: () => ({}),
						onSome: found => ({openUrl: Option.some(found.url), openUrlOrder: Option.some(found.order)})
					}),
					...(String.isEmpty(words)
						? {}
						: {
								// Words saved after the organization read the note stay visible under its body as the owner's own lines, without paying for another pass.
								body: Option.map(note.body, body => `${body}\n> ${words}`),
								text: `${note.text}\n${words}`
							})
				}
			})
		}),
		Match.tag('read', change =>
			NoteChangeResult.cases.Changed.make({
				note: {
					...fields,
					author: Option.orElse(change.author, () => note.author),
					body: Option.none(),
					content: '',
					document: Option.some(change.document),
					failure: Option.none(),
					issue: Option.none(),
					lessons: Option.some(change.lessons),
					readAt: Option.some(change.readAt),
					rereadIssue: Option.none(),
					screenText: Option.none(),
					status: 'ready' as const,
					summary: change.summary,
					title: change.title,
					topics: Option.none(),
					transcript: Option.none()
				}
			})
		),
		Match.tag('reread', change =>
			NoteChangeResult.cases.Changed.make({note: {...fields, rereadIssue: Option.some(change.issue)}})
		),
		Match.tag('fail', change =>
			NoteChangeResult.cases.Changed.make({
				note: {
					...fields,
					failure: Option.some(change.failure),
					issue: Option.some(change.issue),
					status: 'failed' as const
				}
			})
		),
		Match.tag('stop', () =>
			note.status === 'organizing'
				? NoteChangeResult.cases.Changed.make({
						note: {
							...fields,
							failure: Option.some('Transient' as const),
							issue: Option.some('Tagging stopped before it finished.'),
							status: 'failed' as const
						}
					})
				: NoteChangeResult.cases.Unchanged.make({})
		),
		Match.tag('retry', change =>
			NoteChangeResult.cases.Changed.make({
				note: {
					...fields,
					failure: Option.none(),
					issue: Option.none(),
					requester: change.requester,
					status: 'organizing' as const
				}
			})
		),
		Match.exhaustive
	)
}

export function newNote(
	requester: UserId,
	input: Capture,
	url: Option.Option<string>,
	file: Option.Option<FileType>,
	location: Option.Option<CaptureLocation>,
	identity: string
) {
	return {
		author: Option.none(),
		body: Option.none(),
		content: '',
		coverRevision: Option.as(file, 'original'),
		document: Option.none(),
		failure: Option.none(),
		file,
		id: input.id,
		identity,
		image: file,
		issue: Option.none(),
		lessons: Option.none(),
		openUrl: Option.map(location, found => found.url),
		openUrlOrder: Option.map(location, found => found.order),
		readAt: Option.none(),
		requester,
		rereadIssue: Option.none(),
		screenText: Option.none(),
		source: Option.match(url, {onNone: Function.constant('Note' as const), onSome: sourceOf}),
		status: 'organizing' as const,
		summary: '',
		text: String.trim(input.text),
		title: Option.match(file, {
			onNone: () =>
				pipe(
					Option.liftPredicate(commentOf(input.text), String.isNonEmpty),
					Option.orElse(() => url),
					Option.getOrElse(() => input.text),
					String.slice(0, 200)
				),
			onSome: Function.constant('photo')
		}),
		topics: Option.none(),
		transcript: Option.none(),
		url
	} satisfies Omit<typeof Note.insert.Type, 'createdAt'>
}
