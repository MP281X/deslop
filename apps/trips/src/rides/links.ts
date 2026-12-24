import {String} from 'effect'

// Every web address in a text, up to the mark that closes it in prose, Markdown, HTML, JSON or a table. A bracket, comma or semicolon inside an address stays part of it.
const LINK =
	/(?:https?:(?:\\?\/){2}|\bwww\d?\.)(?:&amp;|[^\s<>"'()[\]\\|,;]|\\\/|\\u[\da-f]{4}|\([^\s<>"()]*\)|\[[^\s<>"[\]]*\]|['()[\]](?=[\w?&#=/%+~-])|[,;](?=[^\s,;]*[=&]))+/giu

// A calendar event folds a long line, and a link with it, into lines that start with a space.
const FOLD = /\r?\n[ \t]/gu

// The words of a text without its links.
export function withoutLinks(text: string) {
	return String.replaceAll(
		String.startsWith(text, 'BEGIN:VCALENDAR') ? String.replaceAll(text, FOLD, '') : text,
		LINK,
		''
	)
}
