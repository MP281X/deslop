// Browser extensions not yet in standard lib.dom.d.ts (Safari 17+ AudioSession).
// oxlint-disable-next-line @deslop/lint/type-alias -- TypeScript global interface merging requires interface.
interface Navigator {
	readonly audioSession?: {type: string}
}
