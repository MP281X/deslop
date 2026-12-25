# Ride

A party game for two to four friends who drop in at any moment, each with a phone in one hand. Hold to dive down the hill, let go to fly, slide the held thumb to steer. Fast enough, and you go through the giant's heart; each kind of giant hides it another way. Land on a friend and they throw you up. The second giant of every land holds its heart too high for one: dive onto a friend with raised arms and they throw you at it. The computer rides the empty places.

`vp run build` in the app, then `node dist/server.js --port 24300` serves it to everyone who can reach that port. Open it at `/?still` for a page without network or clock: in the console `ride.run(6)` rides on for six seconds and `ride.draw()` shows that moment, the same one every time.

## A new way to play

Everything the menu offers is a variant. One is a file of its own and its name in the list of its axis (an import and an entry); taking the two away removes it whole.

| Axis     | List                   | What a variant is                                                                                                                                                                                                                                     | Example                            |
| -------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Steering | `src/steering/list.ts` | A `Drive`: what press, slide, lift and an idle thumb do, and where that takes the rider sideways. The computer's riders lean the same with all of them                                                                                                | [leash.ts](src/steering/leash.ts)  |
| Giants   | `src/giants/list.ts`   | A `Giant`: where it stands or walks, how it moves, where its heart is and what it takes to break it, with a `Body` of clay. A `Beast` asks for something of its own                                                                                   | [totem.ts](src/giants/totem.ts)    |
| Gifts    | `src/gifts/list.ts`    | What one rider is given: `body` is how it looks, `knack` changes its own ride, `give` says what happens before each step of every rider near it: change what pulls at them (`bend`), move them (`nudge`), throw them up (`toss`) or hold them (`tie`) | [hit.ts](src/gifts/hit.ts)         |
| Land     | `src/land/list.ts`     | A `Land`: how it rolls between two giants, what lies there to ride with, its colours and what grows. Each alone, or `turns`: all in `LANDS`                                                                                                           | [lake.ts](src/land/lake.ts)        |
| Together | `src/together/list.ts` | A `Rule` between riders for one game: override what happens every frame, what pulls at each rider, who is tied to whom, what every phone hears of it, how the computer's riders help                                                                  | [throw.ts](src/together/throw.ts)  |
| Look     | `src/looks/list.ts`    | Words in GLSL: what colour the ground, a blade, a figure, a cloth, a stroke in the air and the haze are. Everything in the world is drawn with them                                                                                                   | [eclipse.ts](src/looks/eclipse.ts) |

The first of each list is what a phone falls back to when it does not know a name. It is also what is played today, but of the giants all are. The first four gifts are the ones the four riders begin with: a gift goes with the place, so everybody has one, whoever joins when.

Rules (`game`, `giants`, `gifts`, `land`, `steering`, `together`) are numbers only and get the choice as an argument: they run in the tests and on a server as they do on the phone. Drawing stays in `looks`.

`land/road.ts` puts the lands one after the other: four giants in each, every one bigger than the last, the second too tall for one. All lands together are always as long, so where any giant stands is worked out at once. The heights exist once: `looks/stage.ts` writes the metres around you into a texture, and the graphics chip reads the ground from there.

What a variant has to remember it keeps to itself, in its class or in the function that starts it. A look that fails on some phone is replaced there by today's.

A new figure is sculpted in `src/sculpt/<name>.ts` and stands in `src/sculpt/list.ts`; `node src/sculpt/main.ts [name ...]` writes it to `src/figures`. A giant's is fetched when it is 1,100 metres ahead, and goes to the graphics chip a little in every picture.

## Giants

All in turn, in the order of the list; `antlers` comes first because it stands there with its heart open and shows what one is for. The places too tall for one go to the kinds with `isHigh`, whose heart may hang high. What makes a new one a good one:

- **Its shape says what it wants**, from far away: where the heart is, and what is in the way.
- **A friend changes it.** `helps` says which part the computer's riders knock out for you, and `Around` who is there: the moth comes down to a friend whose cape burns, the tortoise pulls its head down for whoever comes behind somebody at its nose, a totem without a head draws you in from further.
- **It answers a miss.** `misses` says so a moment before somebody goes by the heart, for the thumb as it is: time slows down, a ring opens around the heart and the camera brings both into one picture, so one sees why, and may still get there. `meet` says `passes` when it happened: the giant looks after them.
- **It means what the thumb means.** A press right before a heart in the air goes for the heart, not under it (`grabs`), and what answers a first knock with nothing but a bounce gives way at the second, like the tortoise.
- **It breaks so that you see it.** Chunks crumble to a few metres whatever its size, and its face, the first of `whole`, flies along beside whoever broke it.
- **It works at any size**: the land says how large it is, up to three times its clay, and it stands off the middle. Its heart stays in reach.

A giant may have up to 15 parts that come off one by one (`bones` says which): `meet` answers with the number of the part. A part is broken once for everybody, like a heart.

## The first minute

It teaches by itself, so what comes later stays out of its way:

- **The first press** brings you down out of the sky a few seconds before a whole giant: the very first one alone, one ahead of everybody if you join friends, however far they are. What the computer broke on your page until then was only for show.
- **For 25 seconds of riding** (`Figure.isNew`) your gift does nothing, nobody's gift touches you, and nobody takes your hands, stands on you or carries you: only the land, the giants, a friend's throw, and the ring and the gust that a friend leaves for everybody. Then yours wakes. Putting the phone down for a while starts nothing anew. Every phone hears how long a rider has ridden, so all agree.
- **Who does not steer** for six seconds is brought back in front of the hearts, softly.

## A new look

`makeLook` takes the words of [words.ts](src/looks/words.ts), whose heads and structs say what each one is told and hands back. What a look leaves out is as usual: the grass, the shapes of a blade and a stroke, the painted tile, a sky of its own. `SHARED` there has what more than one look says, such as `burst` for a giant that breaks and `burn` for a scarf at full speed.

- A look never asks which land, giant or gift this is, only what the word is told: `tone` has the colours of a place's ground from `o` on, `air` its haze. So a new one appears in every look, and a kind a look does not know looks like the rest.
- A pattern on the ground repeats within 256 metres, because places start over there. Its cells go into 256 a whole number of times.
- A land falls and climbs by hundreds of metres: count heights from `level`, not from 0.
- Nothing is placed by the screen's own dots: strokes would swim over the things.
- Small riders have to stand out from the ground, and scarves tell them apart: `burn` keeps their own colour at the neck.

A look can give every giant a coat of single pieces, as Plumage does with feathers: `coat` is the shape of one, `grow` says where its corners are and `tuft` its colour. It grows on the clay itself, so a new giant wears it by itself, also in pieces. That works because a clay's number means the same on every giant: 0 to 8 are the names in [words.ts](src/looks/words.ts), from 9 on they are its own.

Something new in the world is a `Thing` in [things.ts](src/looks/things.ts): it lays its shape on the chip once, and `dress` makes its programs from a look's words with `skin.program`. What only one look has, like the crown of the eclipse, that look hands over in `things`. `Dome` lays strokes on the sky for it, `Ribbons` hangs the way every person came in the air. Many copies of one flat shape, like fish and bubbles, are `makeMany` of [many.ts](src/looks/many.ts).

A look is made ready while the old one goes on: `Stage.ready` builds its programs one ahead and draws each once, a step a frame, so the ride goes on.

## What it may cost

`node tools/proof/ride-speed.js look=eclipse giants=antlers` from the repository, after the build, rides with those variants, folded and open at three dots a point, and says what a frame costs. `--before <apps of another checkout>` puts that one next to it. It fails above 800,000 triangles or 160 calls in the worst frame. Its times depend on how busy the machine is: compare them only with `--before`, in one run.

- A variant may add a tenth to what today's ride takes. Measure on a Mac: graphics time of other chips says little about a phone's.
- A figure may have up to 65,535 corners. Sculpting it writes down the order in which its corners fold, and `Lists` in [far.ts](src/rig/far.ts) draws no more of them than one sees from there.
- Whatever stands in many places is drawn where `camera.holds` it, with a program that is told about each place in an instance.
- Drawing makes nothing new for each frame: no list, no object, no spread, no `Math.hypot`. What a figure or a stroke needs is written into numbers made once, as `Fours` does.
- A phone that cannot hold sixty gets fewer dots, fewer far blades and fewer triangles, a little at a time ([ease.ts](src/game/ease.ts)). What a look adds that costs much in every dot follows `camera.rough` or `eye.w`.

## Riding together

Every phone rides its own rider and works out the others by the same rules, on one clock. The server plays the same game in numbers (`src/room/hall.ts`), only when a phone asks, and is right about what counts for everybody.

- **Places.** Twenty times a second with friends, and seven times without, a phone calls `room.move` with where its rider is, and the answer says where the server has the others (`src/room/client.ts`). Between answers they ride on by the rules, and what was wrong glides away. The answers keep the clock too (`src/room/watch.ts`).
- **At once.** The server keeps the last three moves of a phone unanswered (`src/room/hall.ts`). When a friend's thumb does something nobody could work out, one of them is answered right then, so it comes one way there and back after it happened and costs no message more.
- **What happens once.** A broken giant, a word between riders and a touch in the menu are said again with every move until the server has counted them. Everybody hears them in the server's order, again with every answer until their phone has them. Never send them as a stream: that waits for a way there and back after each one.
- **The menu.** A change begins 0.6 seconds later at the same moment of the game for everybody. Other land and giants begin 300 metres ahead of the first rider.
- **Coming back.** A phone keeps its game, its seat's key and its rider, brings them along on every new line, and the page keeps them while it is away. A server that began anew goes on with what the phones bring.

A variant needs nothing of this: its rules run on every machine. A `Rule` hears `game.tell` on every machine, for the figure it is about. What it changes has to be the rider itself: a memory of its own that lasts, like whose turn it is, would differ between phones and be empty for whoever comes later. What has to last is in the game every phone gets when it comes in: `won` has the last eight hearts and whose they were. A giant that moves by itself takes its place from the game's clock that `move` hands it, never from chance. What it adds up in between, like how far the moth has come down, has to settle within a second or two, for whoever comes later.

`node tools/proof/ride-net.js` rides the app's own phones and server over bad lines, twenty-one ways, in under half a minute; with a part of a case's name, only that.

### What for

Every heart paints a band of a rainbow into the sky, in the colour of whoever broke it: that says who does well. The fourth giant is the last of its land. Break it and the rainbow opens, and everybody flies through it hand in hand, longer for every band; ride past and it falls apart. Then the next one begins ([bow.ts](src/together/bow.ts)). So a round takes most of a minute, whoever comes in the middle finds its bands in the sky, and nobody has anything to lose by leaving. Between friends, whoever broke the last heart wears a crown, and it flies to the next one ([crown.ts](src/together/crown.ts)). A gift is painted in its giver's colour: the ring that throws you up, the streaks that pull you along.

## Putting it live

`node tools/proof/ride.js` from the repository, after the build, copies it, starts the copy on another port and opens it like a phone does, then once in every look. Only if somebody rides there, in a game of that server, and every look can be put on does it take the place of `~/.local/share/ride`, which the user unit `ride.service` serves on port 24191. The version before stays in `~/.local/share/ride.old`; `--back` returns to it, and so does a new one that does not answer. `--home <folder> --unit none` tries all of it elsewhere: do so after every merge of `main` into a look, because two looks may use the same word and only a browser notices.

It listens on this machine only and lets every caller in, so never give it a public `--domain`.
