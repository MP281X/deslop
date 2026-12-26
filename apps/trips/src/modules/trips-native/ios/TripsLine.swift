import DeslopComponents
import SwiftUI

// A travel day as the screen sends it: one line, its rides in the order they are travelled.
struct TripLine: Decodable, Equatable, Identifiable {
  var date: String?
  var id: String
  var rides: [LineRide]
}

struct LineRide: Decodable, Equatable, Identifiable {
  struct Said: Decodable, Equatable {
    var text: String
    var tone: String?
  }

  struct Stop: Decodable, Equatable {
    var name: String
    var time: String
    // The booked time it is later than.
    var was: String?
  }

  struct Fact: Decodable, Equatable {
    var label: String
    // Not known, or only last seen there, so it stands back.
    var quiet: Bool
    // When it was last seen there.
    var seenAt: String?
    var tone: String?
    var value: String
  }

  struct Act: Decodable, Equatable, Identifiable {
    var destructive: Bool
    var href: String?
    var id: String
    var label: String
    var symbol: String
  }

  struct Opens: Decodable, Equatable {
    var id: String
    var label: String
  }

  struct Open: Decodable, Equatable {
    var actions: [Act]
    var booking: String?
    // The pictures of the codes it is boarded with, in base64.
    var codes: [String]
    var opens: Opens?
    // Where to sit.
    var place: String?
    var reading: Bool

    // It has nothing to be boarded with.
    var bare: Bool { !reading && codes.isEmpty && opens == nil }
    // Its codes, or their place while its ticket is read.
    var shows: Bool { reading || !codes.isEmpty }
  }

  var aboard: Bool
  var change: Said?
  // The ride before it ends at another station.
  var elsewhere: Bool
  var facts: [Fact]
  var from: Stop
  var id: String
  var label: String
  var left: Said?
  var note: Said?
  var number: String
  var open: Open?
  var over: Bool
  var to: Stop
}

// The line's own colours: the ride that stands open in ink, every other one in grey.
private enum Ink {
  static let ground = Color(light: "#ffffff", dark: "#000000")
  static let rest = Color(light: "#6c6c70", dark: "#aeaeb2")
  static let track = Color(light: "#aeaeb2", dark: "#6c6c70")

  // The one set of colours for the time left, on every screen of Trips.
  static func of(_ tone: String?, else ink: Color = .primary) -> Color {
    switch tone {
    case "error": .broken
    case "warning": .odd
    case "healthy": .healthy
    default: ink
    }
  }
}

// Where the line runs: one lane further at every change, over to the third and back again, so any number of changes fits.
struct LineLanes {
  static let thick: CGFloat = 20
  static let edge: CGFloat = 16
  private static let start: CGFloat = 44

  let step: CGFloat

  init(changes: Int, width: CGFloat, large: Bool, tight: Bool = false) {
    step = large ? 24 : tight ? 40 : min(changes == 1 ? 94 : 84, width * (changes == 1 ? 0.24 : 0.15))
  }

  func x(_ leg: Int) -> CGFloat { Self.start + step * CGFloat([0, 1, 2, 1][leg % 4]) }
  // Where the words beside it start.
  func words(_ leg: Int) -> CGFloat { x(leg) + 34 }
}

private enum Track: Equatable {
  case none
  case solid(Color)
  // Waiting, not riding.
  case dashed(Color)

  // Straight down its lane, as tall as it is given.
  @ViewBuilder
  func line(_ x: CGFloat) -> some View {
    let lane = Bend(from: x, to: x, tail: 0)
    switch self {
    case .none: Color.clear
    case .solid(let color): lane.stroke(color, lineWidth: LineLanes.thick)
    case .dashed(let color):
      // On ground of its own, over the line it stands in for.
      lane.stroke(color, style: StrokeStyle(lineWidth: LineLanes.thick, dash: [3, 9]))
        .background(lane.stroke(Ink.ground, lineWidth: LineLanes.thick + 1))
    }
  }
}

// A stretch from one lane to the next, straight down but for one slant in the middle of its tail.
private struct Bend: Shape {
  let from: CGFloat
  let to: CGFloat
  var tail: CGFloat
  // How far it runs on under the next ride, which covers it, so the line holds while rides open and close at their own pace.
  var on: CGFloat = 1
  var animatableData: CGFloat {
    get { tail }
    set { tail = newValue }
  }

  func path(in rect: CGRect) -> Path {
    let slant = abs(to - from)
    let top = max(0, rect.height - (min(tail, rect.height) + slant) / 2)
    var path = Path()
    // A hair over each end, so no gap shows between two pieces.
    path.move(to: CGPoint(x: from, y: -1.5))
    if slant > 0 {
      let radius = min(30, slant * 0.7)
      path.addArc(tangent1End: CGPoint(x: from, y: top), tangent2End: CGPoint(x: to, y: top + slant), radius: radius)
      path.addArc(tangent1End: CGPoint(x: to, y: top + slant), tangent2End: CGPoint(x: to, y: rect.height), radius: radius)
    }
    path.addLine(to: CGPoint(x: to, y: rect.height + on))
    return path
  }
}

// One ride's part of its day's line, from the station it leaves to the one before the next ride, or to its end.
struct RideStretch: View {
  let ride: LineRide
  let before: LineRide?
  let last: Bool
  let leg: Int
  let lanes: LineLanes
  // The ride that stands beside the line, where there is room: here it is only lit, and no ride opens in its place.
  var beside: String?
  // Under a finger, and until what it opens is here, it is lit already.
  var pressed = false
  @ScaledMetric(relativeTo: .title) private var station: CGFloat = 28
  @ScaledMetric(relativeTo: .title2) private var next: CGFloat = 21

  // How far its line runs on under the next ride, as much as a ride can shrink while the next is still on its way up.
  private static let reach: CGFloat = 400

  private var open: Bool { beside == nil && ride.open != nil }
  private var bright: Bool { pressed || lit(ride) }
  private var own: Track { .solid(bright ? .primary : Ink.track) }
  // On the way there the platform is still ahead, so the time left stands before the station; once on board, after it.
  private var waits: Bool { open && !ride.aboard && ride.left != nil }
  // Its own station stands on the line where it opens the day, where it is open, and where the ride before it ends at another one.
  private var stands: Bool { before == nil || open || ride.elsewhere }
  // Once it is reached, the station where the open ride leaves says it alone.
  private var reached: Bool { open && before?.over == true && !ride.elsewhere }
  private var waiting: Track { .dashed(Ink.of(ride.left?.tone)) }
  private func lit(_ ride: LineRide) -> Bool { beside.map { $0 == ride.id } ?? (ride.open != nil) }
  // The height its bend takes at the foot of the ride.
  private var tail: CGFloat { lanes.step + (open ? 64 : 44) }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      // The line stays whole under what comes and goes on the way to the ride.
      VStack(alignment: .leading, spacing: 0) { arriving }
        .background { Track.solid(Ink.track).line(lanes.x(leg)).padding(.top, before == nil ? 20 : 0) }
      // And while the words on it change, at once: faded, they left the ride empty on the way.
      VStack(spacing: 0) {
        if open { opened.padding(.bottom, last ? 28 : tail).transition(.identity) } else { closed.transition(.identity) }
      }
      .background {
        let bend = Bend(from: lanes.x(leg), to: last ? lanes.x(leg) : lanes.x(leg + 1), tail: tail, on: last ? 1 : Self.reach)
        bend.stroke(Ink.track, lineWidth: LineLanes.thick)
        // Its light goes out while the next one comes into sight, so the page never goes dark between two.
        // It starts a little higher, or the grey under it would show as a hair across the line.
        bend.stroke(Color.primary, lineWidth: LineLanes.thick).padding(.top, -1).animation(Motion.swap) { $0.opacity(bright ? 1 : 0) }
      }
      if last { stop(ride.to, change: nil, lit: bright, above: own, below: .none) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    // Its words shrink to fit the width, never the height it still has while it opens.
    .fixedSize(horizontal: false, vertical: true)
    // Its ground covers what the ride above runs on, however short it is itself, but never the strip at the side, where it would lie over the code's button for VoiceOver.
    .background { Ink.ground.padding(.bottom, -Self.reach) }
    // It moves as one, and what comes and goes on it does so at once: on their own way its words would cross each other.
    .transaction { $0.animation = nil }
    .geometryGroup()
  }

  // From the station before to the one it leaves, with the time left.
  @ViewBuilder
  private var arriving: some View {
    if let before, !reached {
      stop(before.to, change: before.change, lit: lit(before) || bright && !stands, above: .solid(lit(before) ? .primary : Ink.track),
        below: waits ? waiting : stands ? .dashed(Ink.track) : own)
    }
    if waits, let left = ride.left { timeLeft(left).padding(.bottom, 2).background { waiting.line(lanes.x(leg)) }.transition(.identity) }
    if stands {
      stop(ride.from, change: nil, lit: bright && !(open && ride.aboard), leaves: open, above: waits ? waiting : before == nil ? .none : reached ? .solid(Ink.track) : .dashed(Ink.track), below: ride.aboard && open ? .solid(Ink.track) : own)
        .transition(.identity)
    }
    if open, ride.aboard, let left = ride.left { timeLeft(left).padding(.top, 14).background { here }.transition(.identity) }
  }

  // Where the ride under way is: what it travelled is grey behind it.
  private var here: some View {
    VStack(spacing: 0) {
      Track.solid(Ink.track).line(lanes.x(leg))
      own.line(lanes.x(leg))
    }
    .overlay(alignment: .leading) { node(Circle().fill(Ink.of(ride.left?.tone)).stroke(Ink.ground, lineWidth: 4)) }
  }

  private func node(_ circle: some View) -> some View {
    circle.frame(width: 34, height: 34).padding(.leading, lanes.x(leg) - 17)
  }

  private func timeLeft(_ left: LineRide.Said) -> some View {
    TimeLeft(left: left)
      .padding(.leading, lanes.words(leg))
      .padding(.trailing, LineLanes.edge)
      .frame(maxWidth: .infinity, alignment: .leading)
  }

  // A name with its time at the end of the row, or under it where both do not fit.
  private func timed(_ name: String, _ clock: some View) -> some View {
    ViewThatFits(in: .horizontal) {
      HStack(alignment: .firstTextBaseline, spacing: 0) {
        Text(name).lineLimit(1).fixedSize()
        Spacer(minLength: 10)
        clock
      }
      VStack(alignment: .leading, spacing: 0) {
        Text(name).lineLimit(3).minimumScaleFactor(0.7)
        clock
      }
    }
  }

  // A station on the line, with its time and the minutes there are to change.
  private func stop(_ stop: LineRide.Stop, change: LineRide.Said?, lit: Bool, leaves: Bool = false, above: Track, below: Track) -> some View {
    // Only where the open ride leaves is it larger: any other keeps its size and its rows as rides open and close.
    let size = leaves ? station : station * 0.86
    let ink = lit ? Color.primary : Ink.rest
    let clock = HStack(alignment: .firstTextBaseline, spacing: 6) {
      if let was = stop.was { Text(was).font(.beside(size * 0.6)).strikethrough().foregroundStyle(Ink.rest) }
      Text(stop.time).foregroundStyle(stop.was == nil ? ink : Ink.of("error"))
    }
    .monospacedDigit()
    .fixedSize()
    return VStack(alignment: .leading, spacing: 0) {
      timed(stop.name, clock)
      .font(.figure(size))
      .foregroundStyle(ink)
      .contentTransition(.identity)
      if let change { Text(change.text).font(.subheadline.weight(.medium)).foregroundStyle(Ink.of(change.tone, else: Ink.rest)) }
    }
    .padding(.top, 4)
    // The way to another station takes some room.
    .padding(.bottom, below == .dashed(Ink.track) ? 28 : 4)
    .padding(.leading, lanes.words(leg))
    .padding(.trailing, LineLanes.edge)
    .frame(maxWidth: .infinity, minHeight: 42, alignment: .topLeading)
    .background {
      let y = max(4 + size * 0.6, 20)
      VStack(spacing: 0) {
        above.line(lanes.x(leg)).frame(height: y)
        below.line(lanes.x(leg))
      }
      .overlay(alignment: .topLeading) { node(Circle().fill(Ink.ground).stroke(lit ? Color.primary : Ink.track, lineWidth: 7)).padding(.top, y - 17) }
    }
  }

  private var opened: some View {
    RideFacts(ride: ride)
      .padding(.top, 20)
      .padding(.leading, lanes.words(leg))
      .padding(.trailing, LineLanes.edge)
      .frame(maxWidth: .infinity, alignment: .leading)
  }

  // Any other ride: its number, when it leaves and what needs a look.
  private var closed: some View {
    let ink = bright ? Color.primary : Ink.rest
    return VStack(alignment: .leading, spacing: 0) {
      timed(ride.number, Group {
        // Its own station already says it.
        if !stands { Text(ride.from.time).monospacedDigit().foregroundStyle(ride.from.was == nil ? ink : Ink.of("error")).fixedSize() }
      })
      .font(.figure(next))
      if let note = ride.note { Text(note.text).font(.subheadline.weight(.medium)).foregroundStyle(Ink.of(note.tone, else: Ink.rest)) }
    }
    .foregroundStyle(ink)
    .padding(.vertical, 14)
    .padding(.leading, last ? lanes.words(leg) : max(lanes.words(leg), lanes.words(leg + 1)))
    .padding(.trailing, LineLanes.edge)
    .frame(maxWidth: .infinity, minHeight: last ? 64 : tail, alignment: .leading)
  }
}

// A ride under a finger lights up: greyed as the system would, it went dark on its way to being lit.
struct RidePress: ButtonStyle {
  let drawn: RideStretch

  func makeBody(configuration: Configuration) -> some View {
    var drawn = drawn
    if configuration.isPressed { drawn.pressed = true }
    return drawn.contentShape(.rect)
  }
}

// The time left, as large as the page has it.
struct TimeLeft: View {
  let left: LineRide.Said
  @ScaledMetric(relativeTo: .largeTitle) private var size: CGFloat = 50

  var body: some View {
    Text(left.text).font(.figure(size)).monospacedDigit().foregroundStyle(Ink.of(left.tone)).lineLimit(1).minimumScaleFactor(0.5)
  }
}

// The open ride itself: its number, where to board it and where to sit.
struct RideFacts: View {
  let ride: LineRide
  @ScaledMetric(relativeTo: .largeTitle) private var number: CGFloat = 44
  @ScaledMetric(relativeTo: .title) private var figure: CGFloat = 32
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(ride.number).font(.figure(number)).lineLimit(1).minimumScaleFactor(0.5)
      if !ride.facts.isEmpty {
        let row = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        row {
          ForEach(ride.facts, id: \.label) { fact in
            let seen = fact.seenAt.map { Text("at \($0)").font(.subheadline.weight(.medium)).foregroundStyle(Ink.rest).fixedSize() }
            VStack(alignment: .leading, spacing: 0) {
              Text(fact.label).font(.subheadline.weight(.medium)).foregroundStyle(Ink.rest).lineLimit(1).minimumScaleFactor(0.6)
                // All in one size, however far the lane.
                .fixedSize(horizontal: type <= .large, vertical: false)
              Text(fact.value).font(.figure(figure)).lineLimit(2).minimumScaleFactor(0.5)
                .foregroundStyle(fact.quiet ? Ink.rest : Ink.of(fact.tone))
            }
            .frame(maxWidth: type.isAccessibilitySize ? .infinity : 104, alignment: .leading)
            // It hangs in the room its bend leaves, or beside its label where each has a row of its own, so it moves nothing.
            .overlay(alignment: type.isAccessibilitySize ? .topTrailing : .bottomLeading) {
              seen.alignmentGuide(.bottom) { $0[.top] }
            }
          }
        }
      }
    }
  }
}

// What the open ride offers beyond what it shows, under its booking reference: its ticket first, its delete last.
struct RideMenu: View {
  let open: LineRide.Open
  let act: (String) -> Void
  @Environment(\.openURL) private var openURL

  var body: some View {
    Section(open.booking ?? "") {
      ForEach(open.actions.filter { !$0.destructive }) { action in
        Button(action.label, systemImage: action.symbol) {
          if let link = action.href.flatMap(URL.init(string:)) { openURL(link) } else { act(action.id) }
        }
      }
    }
    ForEach(open.actions.filter(\.destructive)) { action in
      Button(action.label, systemImage: action.symbol, role: .destructive) { act(action.id) }.tint(.red)
    }
  }
}

// The pictures of the codes on show, each decoded once however often it is drawn.
@MainActor
enum CodePictures {
  private static let cache = NSCache<NSString, UIImage>()

  static func picture(_ code: String) -> UIImage? {
    if let known = cache.object(forKey: code as NSString) { return known }
    guard let data = Data(base64Encoded: code), let image = UIImage(data: data) else { return nil }
    cache.setObject(image, forKey: code as NSString)
    return image
  }
}
