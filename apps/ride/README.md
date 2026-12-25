# Ride

A party game for two to four friends who drop in at any moment, each with a phone in one hand. Hold to dive down the hill, let go to fly, slide the held thumb to steer. Fast enough, and you go through the giant's heart. Land on a friend and they throw you up. The computer rides the empty places.

`vp run build` in the app, then `node dist/server.js --port 24300` serves it to everyone who can reach that port. Open it at `/?still` for a page without network or clock: in the console `ride.run(6)` rides on for six seconds and `ride.draw()` shows that moment, the same one every time.

## A new way to play

Everything the menu offers is a variant. One is a file of its own and its name in the list of its axis (an import and an entry); taking the two away removes it whole.

| Axis     | List                   | What a variant is                                                                                                                                                                                                                                     | Example                             |
| -------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Steering | `src/steering/list.ts` | A `Drive`: what press, slide, lift and an idle thumb do, how the computer's riders use it, and one step of a rider                                                                                                                                    | [direct.ts](src/steering/direct.ts) |
| Giants   | `src/giants/list.ts`   | A `Giant`: where it stands or walks, how it moves, where its heart is and what it takes to break it, with a `Body` of clay                                                                                                                            | [antlers.ts](src/giants/antlers.ts) |
| Gifts    | `src/gifts/list.ts`    | What one rider is given: `body` is how it looks, `knack` changes its own ride, `give` says what happens before each step of every rider near it: change what pulls at them (`bend`), move them (`nudge`), throw them up (`toss`) or hold them (`tie`) | [hit.ts](src/gifts/hit.ts)          |
| Land     | `src/land/list.ts`     | A `Shape`: its height in numbers and the same in GLSL, laid over the shapes before it                                                                                                                                                                 | [hills.ts](src/land/hills.ts)       |
| Together | `src/together/list.ts` | `rule` starts a `Rule` between riders for one game: what happens every frame, and what a friend on another phone hears of it                                                                                                                          | [throw.ts](src/together/throw.ts)   |
| Look     | `src/looks/list.ts`    | A generator that makes its programs a little at a time, `yield`ing in between so the old look goes on, and returns a `Picture` that draws the whole world its own way                                                                                 | [painted.ts](src/looks/painted.ts)  |

The first of each list is what is played today, and what a phone falls back to when it does not know a name. The first four gifts are the ones the four riders begin with: a gift goes with the place, so everybody has one, whoever joins when.

Rules (`game`, `giants`, `gifts`, `land`, `steering`, `together`) are numbers only and get the choice as an argument: they run in the tests and on a server as they do on the phone. Drawing stays in `looks`.

What a variant has to remember it keeps to itself, in its class or in the function that starts it. A look that fails on some phone is replaced there by today's.

A new figure is sculpted in `src/sculpt/<name>.ts` and stands in `src/sculpt/list.ts`; `node src/sculpt/main.ts [name ...]` writes it to `src/figures`.

## Putting it live

`node tools/proof/ride.js` from the repository, after the build, copies it, starts the copy on another port and opens it like a phone does. Only if somebody rides there, in a game of that server, does it take the place of `~/.local/share/ride`, which the user unit `ride.service` serves on port 24191. The version before stays in `~/.local/share/ride.old`; `--back` returns to it, and so does a new one that does not answer. `--home <folder> --unit none` tries all of it elsewhere.

It listens on this machine only and lets every caller in, so never give it a public `--domain`.
