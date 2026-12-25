import type {Shape} from './ground.ts'
import {hills} from './hills.ts'

// Several at once: each lies on top of the ones above it here.
export const LAND: readonly [Shape, ...Shape[]] = [hills]
