# Signal

A greatsword game for 1–8 friends in one browser, with thumbs, mouse and keyboard, or a controller.

```bash
npm install --global @deslop/signal && signal
```

## Assets

Everything seen and heard is made for this game and **CC0 1.0 (Public Domain)**, except the knight's moves: they are cut from motion recordings, listed below. `src/sculpt` makes the worlds and the knight: every `.bin` there and what the rules stand on. The painted sheets and the brush's drawings are kept as finished files.

## Where the knight's moves come from

**The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.**

The [CMU Graphics Lab](https://mocap.cs.cmu.edu/) lets its recordings be used in a free personal game; the movement data itself, even converted, must not be sold on. `src/sculpt/knight.ts` fetches the 16 takes as [Bruce Hahn's BVH files, mirrored by Shriinivas](https://github.com/Shriinivas/cmubvh#cmu-bvh-animation), which add no restriction, and poses the swordplay over them. The recordings are not kept here. Frames count from zero, at 120 a second.

| Play                                                    | Take                                                    |
| ------------------------------------------------------- | ------------------------------------------------------- |
| Idle                                                    | 40_10, 2472–2928, wait for bus                          |
| Walk / approach                                         | 104_02, 136–282, exact footfalls                        |
| Start                                                   | 143_03, 128–186                                         |
| Run                                                     | 127_07, 40–121                                          |
| Turn                                                    | 127_15, 26–136                                          |
| Stop                                                    | 127_05, 72–248                                          |
| Jump, flight / forward dash                             | 127_25, 57–134 / 53–134                                 |
| Landing                                                 | 75_02, 95–128                                           |
| Long fall, hard landing                                 | 82_04, 241–299 / 299–359                                |
| Back step / retreat                                     | 76_11, 138–288 / 140–228                                |
| Side steps                                              | 83_33, 115–303                                          |
| Side dashes                                             | 83_05, 131–311                                          |
| Guard, rising cut, return cut, parry, immediate counter | 02_07, 12–60, 1794–1954, 1385–1568, 981–1057, 1545–1677 |
| Third light, charge, great blow                         | 79_01, 72–195 / 71–162, chopping wood                   |
| Light and hard hit                                      | 22_12, 93–9, stumble                                    |
| Death and rise                                          | 23_03, 20–231, kneel                                    |
