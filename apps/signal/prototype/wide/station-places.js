// What a run needs to know of the station, as gardens-places.js has it for the gardens: numbers only. Every point was walked by stairs (62 s from the road to the stage)
export const STATION = {
  start: { x: 391, z: 126, yaw: 2.6, to: [397, 116] },
  way: [[397, 82.75, 116], [430, 82.75, 60], [435, 85, 33], [445, 86, 22], [459.4, 86.8, 8.6], [467, 87, -14], [461, 90.4, -40], [476, 95.8, -63], [508, 96, -112], [511, 96, -126], [514, 96, -129], [514, 85.5, -147], [514, 85.5, -150], [514, 75.15, -168], [520, 75.15, -171], [520, 75.15, -186], [530.9, 75.15, -187], [530.9, 67.4, -203], [535.5, 67.4, -203.4], [535.5, 59.7, -187.5], [530.9, 59.7, -186.5], [530.9, 52, -203], [510, 52, -221]],
  // the free room at each: 8.4, 6.1, 8.4, 7.5, 6.2, 5.0 m. The bridge's trains pass between the last two, at z -177
  stations: [[433, 84.8, 38], [463, 88, -28], [476, 96, -66.5], [508, 96, -118], [500, 75.15, -164.5], [520.5, 75.15, -184.5]],
}
// What may be shut in a run, only named so far. at: the middle of it; w: how wide; how: what shuts it; else: the way that is left. Never 1 and 2 together (then nobody comes down on foot), and 4 only while the drop beside it stays open
export const SHUT = [
  { n: 1, at: [514, 90.8, -138], w: 4.6, how: 'the upper stairs have fallen: the flight from the gate to the signal box is gone', else: 'the belt at 505, -130' },
  { n: 2, at: [505, 96, -131.5], w: 11, how: 'the yellow gate over the belt is down', else: 'the stairs at 514, -130' },
  { n: 3, at: [510, 75.15, -177.3], w: 56, how: 'a train stands across the hall (the event "station")', else: 'over its flat wagon, always one in the hall' },
  { n: 4, at: [530.9, 71.3, -195], w: 4, how: 'the first of the three flights to the floor has fallen', else: 'a glide from the south edge of platform two, 23 m down to the stage' },
]
