import {Array, DateTime, Duration, Option, Schema, pipe} from 'effect'

import {FOLD_GRACE_DAYS, FOLD_UNDER, SPLIT_ABOVE} from './shared.ts'

import {TagEntry} from '#notes/contract.ts'

export type TagRow = typeof TagRow.Type
export const TagRow = Schema.Struct({
	...TagEntry.fields,
	createdAt: Schema.DateTimeUtcFromMillis,
	newest: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis),
	writtenAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromMillis)
})

// What balancing does with one tag: one past its size splits; one too small that had time to grow folds into the nearest of the other tags, so a fold always has another tag to name.
export type Balance = typeof Balance.Type
export const Balance = Schema.TaggedUnion({
	Fold: {others: Schema.NonEmptyArray(TagRow), tag: TagRow},
	Split: {tag: TagRow}
})

// The tag weighed against the tags in use now, which hold no tag an earlier fold or split removed.
export function balanceOf(tag: TagRow, tags: readonly TagRow[], now: DateTime.Utc): Option.Option<Balance> {
	if (tag.count > SPLIT_ABOVE) return Option.some(Balance.cases.Split.make({tag}))
	if (
		tag.count >= FOLD_UNDER ||
		pipe(tag.createdAt, DateTime.distance(now), Duration.isLessThanOrEqualTo(Duration.days(FOLD_GRACE_DAYS)))
	) {
		return Option.none()
	}
	return pipe(
		tags,
		Array.filter(other => other.name !== tag.name),
		Array.match({onEmpty: Option.none, onNonEmpty: others => Option.some(Balance.cases.Fold.make({others, tag}))})
	)
}
