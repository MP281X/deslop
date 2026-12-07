import './base.css'
import './header.css'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

// A screen of panes under a header, which stays put while the panes scroll on their own.
export function HardFrame<M>(h: Html.H<M>, header: View.Input<M>, body: View.Input<M>) {
	return h.div.class('design-hard-frame').children(header, h.div.class('design-hard-frame-body').children(body))
}
