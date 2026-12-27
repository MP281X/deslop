import './system.css'

import {Schema} from 'effect'

import type {Html} from 'effect/ui/html'

const HeadingSize = Schema.Literals(['section', 'title'])
export function Heading<M>(h: Html.H<M>, size: typeof HeadingSize.Type) {
	return h.h2.attr('data-heading', size)
}

// Keep the semantics of a term, description, caption or inline run while sharing a type role.
const TextRole = Schema.Literals([
	'caption',
	'compact',
	'counter',
	'display',
	'highlight',
	'label',
	'large',
	'row',
	'secondary',
	'status',
	'title',
	'value'
])
export function textStyle(role: typeof TextRole.Type) {
	return {'data-type': role}
}
