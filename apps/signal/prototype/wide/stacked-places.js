// What a run needs to know of the stacked city, as gardens-places.js has it for the gardens: numbers only. Every point was walked (40 s from the gate to the slab)
export const STACKED = {
  start: { x: 194, z: -286, yaw: Math.PI, to: [194, -306] },
  way: [[194, 35, -292], [194, 35, -306], [183, 35, -328], [181, 35, -331.1], [193.3, 41.6, -331.1], [194, 41.6, -340], [193, 41.6, -352], [193.5, 41.6, -364], [196, 43.4, -372], [195.5, 43.4, -386], [203, 45.2, -397], [212, 45.2, -411], [226, 45.2, -430], [228.6, 45.2, -435.7], [224.5, 67, -436.8], [219, 67, -442], [218.9, 67, -450], [218.6, 68, -463], [212, 68, -470], [198, 68, -484]],
  // open floor, at least 5 m free all round, or as wide as the street is (the third)
  stations: [[196, 35, -307], [198, 35, -314], [192.7, 41.6, -350], [218, 45.2, -412], [213, 45.2, -429], [210, 68, -474]],
}
// where the porters with the six crates go: clear of scale, seesaws and steps, nothing hangs lower than 4 m
export const PORTERS = [
  { who: 'crate', x: 196, z: -297, y: 35, walk: [[196, -297], [196.5, -307], [198, -314], [192.5, -304]] },
  { who: 'crate', x: 192.7, z: -344, y: 41.6, walk: [[192.7, -344], [192.7, -362]] },
  { who: 'crate', x: 218, z: -400, y: 45.2, walk: [[218, -400], [218, -412], [219, -426], [225, -414]] }]
// a cat beside the children's model of the giants, birds in the court and on the gallery before the plank
export const BEASTS = [{ who: 'cat', x: 204.2, y: 45.2, z: -405.6, yaw: 2.2 }, { who: 'birds', x: 206, y: 45.2, z: -430, n: 8, r: 3 }, { who: 'birds', x: 219, y: 67, z: -443.5, n: 5, r: 1.6 }]
