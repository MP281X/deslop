import type {Html} from 'effect/ui/html'

import {visuallyHidden} from '#src/web/styles/primitives.ts'

// Said to a screen reader, never drawn.
export const authHidden = {...visuallyHidden} satisfies Html.Style
