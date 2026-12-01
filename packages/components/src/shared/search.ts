import type {Absent, ListOptions, Press} from './model.ts'

export type SearchOptions = {clear: Press; input: Press; label: string; value: string}

export type SearchableListOptions<C> = ListOptions<C> & {search?: SearchOptions | Absent}
