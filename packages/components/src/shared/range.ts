import {Duration, Schema} from 'effect'

// The spans a page may be asked for, shortest first.
export type Range = typeof Range.Type
export const Range = Schema.Literals(['10m', '1h', '24h', '7d', '30d'])

// Those a page of tiles offers.
export type WallRange = typeof WallRange.Type
export const WallRange = Range.pick(['1h', '24h', '7d', '30d'])

// The one it opens over, which its address leaves out.
export const WALL_RANGE: WallRange = '1h'

export const RANGE_DURATIONS: Record<Range, Duration.Duration> = {
	'1h': Duration.hours(1),
	'7d': Duration.days(7),
	'10m': Duration.minutes(10),
	'24h': Duration.days(1),
	'30d': Duration.days(30)
}
