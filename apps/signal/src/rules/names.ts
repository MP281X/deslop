// Player names: generated two-word world names, user-typed 2-12 alphanumeric cleaning,
// profanity filtering, and uniqueness among active seats. Never stored on the server.
import {Array, HashSet, Number, Option, String, pipe} from 'effect'

const FIRST = [
	'ASH',
	'CLAY',
	'COLD',
	'DARK',
	'DEEP',
	'DUSK',
	'FAST',
	'GRAY',
	'IRON',
	'LATE',
	'LOW',
	'MIST',
	'MOSS',
	'PALE',
	'RAIN',
	'RED',
	'SALT',
	'SLOW',
	'TALL',
	'WET'
] as const

const SECOND = [
	'ARCH',
	'COVE',
	'CRAG',
	'FLINT',
	'GALE',
	'KILN',
	'LOCH',
	'LOOM',
	'MOTH',
	'PIER',
	'PINE',
	'QUAY',
	'REED',
	'RIFT',
	'SHALE',
	'SLATE',
	'TARN',
	'TIDE',
	'VANE',
	'WREN'
] as const

const BANNED_SUBSTRINGS = [
	'anus',
	'arse',
	'asshole',
	'bastard',
	'bitch',
	'bollock',
	'chink',
	'cock',
	'coon',
	'cumshot',
	'cunt',
	'dick',
	'dildo',
	'dumbass',
	'dyke',
	'fag',
	'faggot',
	'fuck',
	'fuk',
	'fvck',
	'gook',
	'hitler',
	'jizz',
	'kike',
	'nazi',
	'niga',
	'nigga',
	'nigger',
	'paki',
	'penis',
	'piss',
	'porn',
	'prick',
	'pussy',
	'rape',
	'retard',
	'shit',
	'skank',
	'slut',
	'spic',
	'tranny',
	'twat',
	'vagina',
	'wank',
	'wetback',
	'whore'
] as const

const SAFE_WORDS = [
	'dickens',
	'drape',
	'grape',
	'hancock',
	'janus',
	'pakistan',
	'parse',
	'peacock',
	'raccoon',
	'scrape',
	'spice',
	'spicy'
] as const

const LEET_MAP: Readonly<Record<string, string>> = {
	'0': 'o',
	'1': 'i',
	'3': 'e',
	'4': 'a',
	'5': 's',
	'6': 'g',
	'7': 't',
	'8': 'b',
	'9': 'g'
}
const REPEAT_RE = /(?<ch>.)\k<ch>+/gu
const SPACE_RE = /\s+/gu
const NON_ALNUM_RE = /[^A-Z0-9]/gu
const TRAIL_DIGITS_RE = /\d+$/gu

export const NAME_MIN = 2
export const NAME_MAX = 12
export const WORLD_PAIR_COUNT = FIRST.length * SECOND.length

const FIRST_SET = HashSet.fromIterable(FIRST)
const SECOND_SET = HashSet.fromIterable(SECOND)
const BANNED_EXACT = HashSet.fromIterable([
	'ass',
	'boob',
	'boobs',
	'cnt',
	'crap',
	'cum',
	'damn',
	'fck',
	'fuk',
	'hell',
	'ho',
	'hoe',
	'kkk',
	'kys',
	'milf',
	'piss',
	'poop',
	'sex',
	'sht',
	'stfu',
	'tit',
	'tits',
	'wtf',
	'xxx'
])

function normalizeLeet(text: string) {
	return pipe(
		text,
		String.toLowerCase,
		String.split(''),
		Array.map(ch => LEET_MAP[ch] ?? ch),
		Array.filter(ch => ch >= 'a' && ch <= 'z'),
		Array.join('')
	)
}

export function isCleanName(name: string) {
	const bare = normalizeLeet(pipe(name, String.toLowerCase, String.replaceAll(TRAIL_DIGITS_RE, '')))
	const bareCollapsed = String.replace(bare, REPEAT_RE, '$1')
	const mapped = normalizeLeet(name)
	const collapsed = String.replace(mapped, REPEAT_RE, '$1')
	if (
		HashSet.has(BANNED_EXACT, bare) ||
		HashSet.has(BANNED_EXACT, bareCollapsed) ||
		HashSet.has(BANNED_EXACT, mapped) ||
		HashSet.has(BANNED_EXACT, collapsed)
	) {
		return false
	}
	const scrubbed = Array.reduce(SAFE_WORDS, mapped, (cur, safe) => String.replaceAll(cur, safe, ''))
	const scrubbedCollapsed = String.replace(scrubbed, REPEAT_RE, '$1')
	return !Array.some(
		BANNED_SUBSTRINGS,
		word => String.includes(scrubbed, word) || String.includes(scrubbedCollapsed, word)
	)
}

export function isWorldName(name: string) {
	const parts = String.split(name, ' ')
	if (parts.length !== 2) return false
	return HashSet.has(FIRST_SET, parts[0]) && HashSet.has(SECOND_SET, parts[1] ?? '')
}

// Key used for case- and space-insensitive uniqueness checks.
export function nameKey(name: string) {
	return pipe(name, String.replaceAll(SPACE_RE, ''), String.toUpperCase)
}

// Clean a user-typed or saved name. Accepts either an existing generated two-word
// world name or 2 to 12 ASCII letters/digits, rejecting profanity.
export function cleanName(raw: string) {
	const upper = pipe(raw, String.trim, String.replaceAll(SPACE_RE, ' '), String.toUpperCase)
	if (isWorldName(upper)) return Option.some(upper)
	const stripped = pipe(upper, String.replaceAll(NON_ALNUM_RE, ''), String.slice(0, NAME_MAX))
	if (stripped.length < NAME_MIN || !isCleanName(stripped)) return Option.none<string>()
	return Option.some(stripped)
}

// Sanitize live text typed in SETTINGS: uppercase ASCII letters/digits, up to 12 chars.
export function scrubTypedName(raw: string) {
	return pipe(raw, String.toUpperCase, String.replaceAll(NON_ALNUM_RE, ''), String.slice(0, NAME_MAX))
}

export function worldNameAt(index: number) {
	const n = ((Math.trunc(index) % WORLD_PAIR_COUNT) + WORLD_PAIR_COUNT) % WORLD_PAIR_COUNT
	const a = FIRST[n % FIRST.length] ?? FIRST[0]
	const b = SECOND[Math.floor(n / FIRST.length) % SECOND.length] ?? SECOND[0]
	return `${a} ${b}`
}

// Choose a clean, unique name among currently active seats. While the requested one is taken, a name that already stood in
// for it stays.
export function pickName(requested: string, taken: readonly string[], seed: number, standIn = '') {
	const used = HashSet.fromIterable(Array.map(taken, nameKey))
	const chosen = Option.flatMap(cleanName(requested), base => {
		if (!HashSet.has(used, nameKey(base))) return Option.some(base)
		if (String.isNonEmpty(standIn) && !HashSet.has(used, nameKey(standIn))) return Option.some(standIn)
		if (isWorldName(base)) return Option.none<string>()
		return pipe(
			Array.range(2, 99),
			Array.map(n => {
				const tag = `${n}`
				return `${String.slice(base, 0, NAME_MAX - tag.length)}${tag}`
			}),
			Array.findFirst(candidate => isCleanName(candidate) && !HashSet.has(used, nameKey(candidate)))
		)
	})
	const start = ((Math.trunc(seed) % WORLD_PAIR_COUNT) + WORLD_PAIR_COUNT) % WORLD_PAIR_COUNT
	return Option.getOrElse(chosen, () =>
		pipe(
			Array.range(0, Number.decrement(WORLD_PAIR_COUNT)),
			Array.map(step => worldNameAt(start + step * 37)),
			Array.findFirst(candidate => !HashSet.has(used, nameKey(candidate))),
			Option.getOrElse(() => worldNameAt(start))
		)
	)
}
