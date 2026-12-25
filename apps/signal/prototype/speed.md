# What was measured

Historical comparisons, **not** benchmarks of this checkout. Headless Chromium, integrated two-unit RDNA2 graphics, not a phone. Aim: first picture in 3 s, steady 16.7 ms, p95 below 20 ms, no post-start frame over 50 ms, at least 700 physical pixels across on a phone.

## Running at 382×678, scale 2

Three alternating baseline/experiment rounds, 22 running frames after 2.6 s warm-up each, inactive tab paused. Frame times in ms. No active boss fight.

| Path | Mean before → after | p95 before → after | Worst before → after |
|---|---:|---:|---:|
| Gardens | 23.3 → 10.6 | 63.3 → 22.3 | 76.4 → 36.0 |
| Roofs | 20.9 → 12.7 | 42.9 → 25.8 | 61.6 → 36.4 |
| Street | 19.2 → 12.1 | 31.7 → 18.8 | 52.2 → 19.2 |
| Station | 15.6 → 9.8 | 32.3 → 17.0 | 47.0 → 20.0 |
| Stacked | 16.2 → 11.2 | 30.9 → 17.3 | 66.8 → 22.3 |
| Peak | 16.1 → 11.5 | 30.7 → 18.8 | 37.1 → 22.5 |
| Folded | 16.5 → 12.3 | 28.6 → 19.8 | 30.1 → 23.5 |

The colour pass consumed 60–83% of GPU time. The experiment drew depth first and near surfaces first, trimmed shaders, replaced four samples with edge filtering, reduced shadows and ambient shading, warmed shaders and alternated upload buffers. First-use compilation had taken 89–572 ms; synchronous updates 45–91 ms. Test image quality and cost again on tile-based phone hardware before choosing those tradeoffs.

Standing GPU time, **not frame time**, for gardens / street / stacked: at scale 3 on phone dimensions, 28.29 / 22.49 / 18.44 → 14.08 / 15.03 / 12.81 ms. At 1512×982 scale 1, 36.46 / 27.04 / 20.04 → 16.90 / 17.18 / 13.75 ms.

## Later observations

Desktop draw counts fell from 542 to 428 on the street and 327 to 223 in gardens. Timing was not repeated after that change. Earlier desktop p95 reached 33 ms and gardens peaked at 83 ms. Two distant bosses still cost about 90 draws. Try sharing a bone table across rigid parts, cutting distant cape work and limiting reflections before lowering resolution.

On a busy machine the start took 7–14 s and a 200–300 ms hitch was seen within 24 s. A separate folded-city pass reduced estimated startup script memory from 491 to about 283 MB, then 235–271 MB in play. Graphics context recovery took 0.5–1 s alone, up to 6 s under load. Loss during startup, sustained phone use, snow, region crossings and final combat with small bosses remain unmeasured.
