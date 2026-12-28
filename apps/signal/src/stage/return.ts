// Written only when leaving: opening a second tab during play must give it its own seat.
import {Option, Predicate} from 'effect'

export const RETURN_SEAT = 'signal-seat'

export const returning = Option.liftThrowable(() => Predicate.isNotNull(sessionStorage.getItem(RETURN_SEAT)))
