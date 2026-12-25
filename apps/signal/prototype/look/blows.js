// What each weapon does and when: the one table the picture (look/styles.js) and the rules (wide/fight/) both read. Numbers only, no picture.
// at: when it arrives. end: when it is over. beat: from when on the next cut is in time. reach: from the middle of him to the furthest it touches, as drawn. arc: so far to either side of where he looks
// power 2 is a heavy blow. pull: metres an enemy is drawn towards him; push: metres it is thrown away
const cut = (at, end, beat, reach, arc, power = 1, o = {}) => ({ at, end, beat, reach, arc, power, ...o })
export const BLOWS = {
  // wide and even: the one all others are measured by
  blade: { l1: cut(0.085, 0.27, 0.19, 1.85, 1.15), l2: cut(0.085, 0.27, 0.19, 1.85, 1.15), l3: cut(0.19, 0.48, 0.36, 2.0, 1.3, 2), h: cut(0.24, 0.70, 0.52, 1.75, 1.2, 2), air: cut(0.085, 0.30, 0.17, 1.9, 1.7) },
  // two stabs, far and narrow, then once all the way round
  spear: { l1: cut(0.09, 0.28, 0.20, 2.6, 0.35), l2: cut(0.09, 0.28, 0.20, 2.6, 0.35), l3: cut(0.20, 0.52, 0.39, 2.3, Math.PI, 2), h: cut(0.26, 0.72, 0.54, 3.0, 0.3, 2), air: cut(0.09, 0.30, 0.17, 2.3, 0.8) },
  // slow for him, still quick for anybody else: swung with the whole back, the third into the ground
  hammer: { l1: cut(0.13, 0.36, 0.27, 1.7, 1.3, 1, { push: 1 }), l2: cut(0.13, 0.36, 0.27, 1.7, 1.3, 1, { push: 1 }), l3: cut(0.25, 0.60, 0.46, 1.85, 1.5, 2, { push: 2 }), h: cut(0.42, 0.90, 0.70, 1.6, Math.PI, 2, { push: 3 }), air: cut(0.12, 0.36, 0.22, 1.7, 1.7, 1, { push: 1 }) },
  // it only pulls: thrown out, then torn back to him
  hook: { l1: cut(0.09, 0.29, 0.20, 1.9, 0.9, 1, { pull: 1 }), l2: cut(0.09, 0.29, 0.20, 1.95, 0.9, 1, { pull: 1 }), l3: cut(0.19, 0.50, 0.37, 2.05, 1.1, 2, { pull: 2.5 }), h: cut(0.26, 0.72, 0.54, 2.0, 1.2, 2, { pull: 4 }), air: cut(0.09, 0.30, 0.17, 1.85, 1.4, 1, { pull: 1 }) },
  // short and in your face: fist, edge, then all of him behind it
  shield: { l1: cut(0.075, 0.25, 0.17, 1.05, 1.0, 1, { push: 1 }), l2: cut(0.075, 0.25, 0.17, 1.2, 1.3, 1, { push: 1 }), l3: cut(0.17, 0.46, 0.34, 1.35, 1.0, 2, { push: 3 }), h: cut(0.22, 0.66, 0.50, 1.3, 1.0, 2, { push: 4 }), air: cut(0.085, 0.30, 0.17, 1.1, 1.5, 1, { push: 1 }) },
  // a fencer: prick, flick, and then it opens in their face
  umbrella: { l1: cut(0.07, 0.24, 0.16, 2.05, 0.35), l2: cut(0.07, 0.24, 0.16, 1.9, 0.9), l3: cut(0.17, 0.50, 0.36, 1.95, 0.8, 2, { push: 2 }), h: cut(0.24, 0.70, 0.52, 1.75, Math.PI, 2, { push: 2 }), air: cut(0.08, 0.30, 0.17, 1.7, 0.9) },
}
