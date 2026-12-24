import {Array, Option, String, Struct, pipe} from 'effect'

// A colon and a slash, also as JSON, HTML or another address writes them.
const COLON = /(?::|\\+u003a|&#x3a;|&#58;|&colon;|%(?:25)*3a)/iu
const SLASH = /(?:\\*\/|\\+u002f|&#x2f;|&#47;|&sol;|%(?:25)*2f)/iu

// What an address goes on with. Any other mark closes it: a space, a quote, a tag, bold, a bracket the address did not open, or a comma or bar without more of the address behind it.
const PART = pipe(
	[
		/[\p{L}\p{N}\p{Cf}!#$%+\-./:=?@^_`{}~]|\*(?!\*)/iu,
		// An HTML entity, unless it stands for a space, a line, a quote or a tag.
		/&(?!(?:nbsp|lt|gt|quot|apos|#160|#xa0|#34|#x22|#39|#x27|#10|#xa|#13|#xd);)(?:#?\w+;)?/iu,
		// An escaped mark, unless it stands for a space, a line, a quote or a tag.
		/\\+(?:u(?!00(?:20|22|27|3c|3e|a0))[\da-f]{4}|[^\sa-z\d"'\\<>])/iu,
		/\([^\s<>"()]*\)|\[[^\s<>"[\]]*\]/iu,
		/['([](?=[^\s<>"'()[\]|,;]*[=&?/%])/iu,
		// A list inside an address goes on to its next field or to an id in hex, unless another address starts first.
		/[,;|](?=(?:(?!https?:)[^\s<>"'()[\]]){0,300}?[=&]|(?=\d*[a-f])[\da-f]{7,}\b)/iu,
		// A long address broken over lines.
		/<wbr\s*\/?>|\r?\n(?=[&?])|(?<=&|&amp;)\r?\n/iu
	],
	Array.map(Struct.get('source')),
	Array.join('|')
)

// Every web address in a text. One in angle brackets runs up to the closing one.
const LINK = new RegExp(
	`(?<=<)https?://[^<> |]+(?=>)|(?:https?${COLON.source}${SLASH.source}{2}|www\\d?\\.)(?:${PART})+`,
	'giu'
)

// The words of a text without its links.
export function withoutLinks(text: string) {
	const event = pipe(
		text,
		String.search(/BEGIN:VCALENDAR/iu),
		Option.getOrElse(() => String.length(text))
	)
	// A calendar event folds a long line, and a link with it, into lines that start with a space.
	const lines = pipe(text, String.slice(event), String.replaceAll(/\r?\n[ \t]/gu, ''))
	return String.replaceAll(`${String.slice(text, 0, event)}${lines}`, LINK, '')
}
