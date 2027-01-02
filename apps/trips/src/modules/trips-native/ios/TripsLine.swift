internal import DeslopComponents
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

  // The sign its train carries, and the number beside it.
  struct Mark: Decodable, Equatable {
    var number: String
    var sign: String
  }

  // One platform of a change, and the time there.
  struct Side: Decodable, Equatable {
    var post: Fact?
    var time: String
    var was: String?
  }

  // What comes next: how long, where, and from which platform to which.
  struct Step: Decodable, Equatable {
    var from: Side?
    var place: String
    var to: Side?
    var wait: Said?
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
  var mark: Mark?
  var note: Said?
  var number: String
  var open: Open?
  var over: Bool
  // Where to sit.
  var place: String?
  // How far along it is, in hundredths, while on board.
  var ridden: Int?
  var step: Step?
  var symbol: String
  var to: Stop
}

// The line's own colours: the ride that stands open in ink, every other one in grey.
enum Ink {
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

// The one thin line down the stations of a day, and where the words beside it start.
enum Rail {
  static let thick: CGFloat = 4
  static let edge: CGFloat = 16
  static let x: CGFloat = 24
  static let words: CGFloat = 48
}

enum Track: Equatable {
  case none
  case solid(Color)
  // Waiting, not riding.
  case dashed(Color)

  // As tall as it is given.
  @ViewBuilder
  var line: some View {
    switch self {
    case .none: Color.clear.frame(width: Rail.thick)
    case .solid(let color): color.frame(width: Rail.thick)
    case .dashed(let color):
      Straight().stroke(color, style: StrokeStyle(lineWidth: Rail.thick, lineCap: .round, dash: [0.1, 9], dashPhase: -4)).frame(width: Rail.thick)
    }
  }

  private struct Straight: Shape {
    func path(in rect: CGRect) -> Path {
      Path { $0.addLines([CGPoint(x: rect.midX, y: rect.minY), CGPoint(x: rect.midX, y: rect.maxY)]) }
    }
  }
}

// The signs trains carry, as their operators draw them: given once, each path read once.
@MainActor
enum Signs {
  struct Sign: Decodable {
    struct Tint: Decodable {
      let d: String
      let fill: String
    }
    let ink: String
    let tint: Tint?
    let width: CGFloat
  }
  struct Drawn {
    let ink: Path
    let tint: (path: Path, color: Color)?
    let width: CGFloat
  }

  private static var drawn: [String: Drawn] = [:]

  static func read(_ signs: String) {
    guard drawn.isEmpty, let all = try? JSONDecoder().decode([String: Sign].self, from: Data(signs.utf8)) else { return }
    drawn = all.mapValues { sign in
      Drawn(ink: path(sign.ink), tint: sign.tint.flatMap { tint in Color(token: tint.fill).map { (path(tint.d), $0) } }, width: sign.width)
    }
  }

  static func of(_ ride: LineRide) -> Drawn? { ride.mark.flatMap { drawn[$0.sign] } }

  // Only absolute moves, lines, curves and closes, as the signs are kept.
  private static func path(_ d: String) -> Path {
    Path { path in
      var numbers: [CGFloat] = []
      var command: Character?
      func draw() {
        func point(_ at: Int) -> CGPoint { CGPoint(x: numbers[at], y: numbers[at + 1]) }
        switch command {
        case "M" where numbers.count == 2: path.move(to: point(0))
        case "L" where numbers.count == 2: path.addLine(to: point(0))
        case "C" where numbers.count == 6: path.addCurve(to: point(4), control1: point(0), control2: point(2))
        case "Z": path.closeSubpath()
        default: break
        }
        numbers = []
      }
      var digits = ""
      func end() {
        if let number = Double(digits) { numbers.append(number) }
        digits = ""
      }
      for letter in d {
        if letter.isLetter {
          end()
          draw()
          command = letter
        } else if letter == " " {
          end()
        } else {
          digits.append(letter)
        }
      }
      end()
      draw()
    }
  }
}

// A ride by the sign on its train and its number, or by its name where it has none.
struct RideName: View {
  let ride: LineRide
  let size: CGFloat

  var body: some View {
    if let mark = ride.mark, let sign = Signs.of(ride) {
      HStack(alignment: .firstTextBaseline, spacing: size * 0.4) {
        let scale = size * 0.9 / 40
        Canvas { context, _ in
          context.scaleBy(x: scale, y: scale)
          context.fill(sign.ink, with: .foreground)
          if let tint = sign.tint { context.fill(tint.path, with: .color(tint.color)) }
        }
        .frame(width: sign.width * scale, height: 40 * scale)
        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - size * 0.1 }
        .accessibilityLabel(mark.sign)
        Text(mark.number).font(.figure(size)).monospacedDigit().lineLimit(1)
      }
    } else {
      Text(ride.number).font(.figure(size)).lineLimit(2).minimumScaleFactor(0.7)
    }
  }
}

// One ride's part of its day's line, from the station it leaves to the one before the next ride, or to its end.
struct RideStretch: View {
  let ride: LineRide
  let before: LineRide?
  var next: LineRide?
  let last: Bool
  // Alone over the hinge, without the line that leads to it.
  var staged = false
  // The ride that stands beside the line, where there is room: here it is only lit, and no ride opens in its place.
  var beside: String?
  // Under a finger, and until what it opens is here, it is lit already.
  var pressed = false
  @ScaledMetric(relativeTo: .title2) private var size: CGFloat = 20

  private var open: Bool { beside == nil && ride.open != nil }
  private var bright: Bool { pressed || lit(ride) }
  private var own: Track { .solid(bright ? .primary : Ink.track) }
  private func lit(_ ride: LineRide) -> Bool { beside.map { $0 == ride.id } ?? (ride.open != nil) }
  // The open ride under way already said this change, its platforms and its time.
  private var told: Bool { beside == nil && before?.open != nil && before?.aboard == true }
  // What comes next names the station it changes at, and when the ride before gets in.
  private var reached: Bool { open && ride.step != nil && !ride.elsewhere }
  // Its own station stands on the line where it opens the day, and where the ride before it ends at another one.
  private var stands: Bool { !told && (before == nil || ride.elsewhere) || open && ride.step == nil }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let before, !told, !reached, !staged {
        stop(before.to, change: before.change, lit: lit(before), above: .solid(lit(before) ? .primary : Ink.track), below: .dashed(Ink.track))
      }
      if open, let step = ride.step {
        StepBlock(ride: ride, step: step, before: before, next: next)
          .padding(.horizontal, Rail.edge)
          .padding(.top, before == nil || staged ? 0 : 16)
          .padding(.bottom, 24)
          .transition(.identity)
        if !ride.aboard { named.transition(.identity) }
      } else {
        if stands { stop(ride.from, change: nil, lit: bright, above: before == nil ? .none : .dashed(Ink.track), below: own) }
        named.transition(.identity)
      }
      if last, !(open && ride.aboard) { stop(ride.to, change: nil, lit: bright, above: own, below: .none) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    // Its words shrink to fit the width, never the height it still has while it opens.
    .fixedSize(horizontal: false, vertical: true)
    // It moves as one, and what comes and goes on it does so at once: on their own way its words would cross each other.
    .transaction { $0.animation = nil }
    .geometryGroup()
  }

  // A name with its time at the end of the row, or under it where both do not fit.
  private func timed(_ name: some View, _ clock: some View) -> some View {
    ViewThatFits(in: .horizontal) {
      HStack(alignment: .firstTextBaseline, spacing: 0) {
        name.lineLimit(1).fixedSize()
        Spacer(minLength: 10)
        clock
      }
      VStack(alignment: .leading, spacing: 0) {
        name
        clock
      }
    }
  }

  // A station on the line, with its time and the minutes there are to change.
  private func stop(_ stop: LineRide.Stop, change: LineRide.Said?, lit: Bool, above: Track, below: Track) -> some View {
    let ink = lit ? Color.primary : Ink.rest
    return VStack(alignment: .leading, spacing: 2) {
      timed(Text(stop.name).lineLimit(3).minimumScaleFactor(0.7), Clock(time: stop.time, was: stop.was, size: size, ink: ink))
        .font(.figure(size))
        .foregroundStyle(ink)
      if let change { Text(change.text).font(.subheadline.weight(.medium)).foregroundStyle(Ink.of(change.tone, else: Ink.rest)) }
    }
    .padding(.bottom, below == .none ? 0 : 10)
    .row {
      VStack(spacing: 0) {
        above.line.frame(height: size * 0.6 - 8)
        Circle().strokeBorder(lit ? Color.primary : Ink.track, lineWidth: Rail.thick).frame(width: 16, height: 16)
        below.line.padding(.top, below == .dashed(Ink.track) ? 3 : 0)
      }
    }
  }

  // The ride between its stations: what it is, when it leaves, and what needs a look, or where to sit once it stands open.
  private var named: some View {
    let ink = bright ? Color.primary : Ink.rest
    return VStack(alignment: .leading, spacing: 4) {
      // Its own station, or what stands over the line, already says when it leaves.
      if stands || told || open {
        RideName(ride: ride, size: size)
      } else {
        timed(RideName(ride: ride, size: size), Clock(time: ride.from.time, was: nil, size: size, ink: ride.from.was == nil ? ink : Ink.of("error")))
      }
      if open {
        if ride.step == nil, let left = ride.left { Text(left.text).font(.subheadline.weight(.medium)).foregroundStyle(Ink.of(left.tone)) }
        RideFacts(facts: ride.facts)
      } else if !told, let note = ride.note {
        Text(note.text).font(.subheadline.weight(.medium)).foregroundStyle(Ink.of(note.tone, else: Ink.rest))
      }
    }
    .foregroundStyle(ink)
    .padding(.vertical, 14)
    .row { own.line }
  }
}

private extension View {
  // The words of a row, beside its part of the line.
  func row(_ line: () -> some View) -> some View {
    padding(.leading, Rail.words)
      .padding(.trailing, Rail.edge)
      .frame(maxWidth: .infinity, alignment: .topLeading)
      .background(alignment: .topLeading) { line().frame(width: 16).padding(.leading, Rail.x - 8) }
  }
}

// A time, with the booked one it is later than struck before it.
private struct Clock: View {
  let time: String
  let was: String?
  let size: CGFloat
  let ink: Color

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 6) {
      if let was { Text(was).font(.beside(size * 0.7)).strikethrough().foregroundStyle(Ink.rest) }
      Text(time).font(.figure(size)).foregroundStyle(was == nil ? ink : Ink.of("error"))
    }
    .monospacedDigit()
    .lineLimit(1)
    .fixedSize()
  }
}

// A ride under a finger lights up: greyed as the system would, it went dark on its way to being lit.
struct RidePress: ButtonStyle {
  let drawn: RideStretch

  func makeBody(configuration: Configuration) -> some View {
    var drawn = drawn
    if configuration.isPressed { drawn.pressed = true }
    // Lifted by its menu, it covers what it rises over.
    return drawn.background(Ink.ground).contentShape(.rect)
  }
}

// What comes next on the open ride, first on the page: the ride under way as a thin line, then where the change is, how long there is for it, and from which platform to which.
struct StepBlock: View {
  let ride: LineRide
  let step: LineRide.Step
  var before: LineRide?
  var next: LineRide?
  @ScaledMetric(relativeTo: .title2) private var size: CGFloat = 20
  @ScaledMetric(relativeTo: .title) private var station: CGFloat = 26
  @ScaledMetric(relativeTo: .largeTitle) private var wait: CGFloat = 64
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let ridden = ride.ridden { aboard(ridden).padding(.bottom, 24) }
      Text(step.place).font(.figure(station)).lineLimit(2).minimumScaleFactor(0.7)
      if let left = step.wait {
        Text(left.text).font(.figure(wait)).monospacedDigit().foregroundStyle(Ink.of(left.tone)).lineLimit(1).minimumScaleFactor(0.4)
      }
      sides.padding(.top, 8)
      if step.from?.post != nil || step.to?.post != nil { platforms.padding(.top, 22) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func aboard(_ ridden: Int) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        RideName(ride: ride, size: size * 0.85)
        Spacer(minLength: 0)
        // Once nothing follows, the time left to arrive is what stands large.
        if step.to != nil, let left = ride.left {
          Text(left.text).font(.figure(size * 0.85)).monospacedDigit().foregroundStyle(Ink.of(left.tone)).lineLimit(1).minimumScaleFactor(0.6)
        }
      }
      ProgressView(value: Double(ridden), total: 100).tint(Color.healthy).accessibilityHidden(true)
      if let place = ride.place { Text(place).font(.subheadline.weight(.medium)).foregroundStyle(Ink.rest) }
    }
  }

  // The platforms at the two ends, their times towards the middle, or under them where not all fit; the largest text gives each end a row.
  private var sides: some View {
    ViewThatFits(in: .horizontal) {
      ends(stacked: false)
      ends(stacked: true)
    }
  }

  private func ends(stacked: Bool) -> some View {
    let tall = type.isAccessibilitySize
    let row = tall ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(alignment: .lastTextBaseline, spacing: 12))
    return row {
      if let from = step.from { side(from, leaves: false, stacked: stacked) }
      if !tall, step.from != nil || step.to?.post != nil { Spacer(minLength: 0) }
      if let to = step.to { side(to, leaves: !tall, stacked: stacked) }
    }
  }

  private func side(_ side: LineRide.Side, leaves: Bool, stacked: Bool) -> some View {
    let row = stacked ? AnyLayout(VStackLayout(alignment: leaves ? .trailing : .leading, spacing: 0)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 10))
    let clock = Clock(time: side.time, was: side.was, size: size, ink: .primary)
    return row {
      if leaves, !stacked { clock }
      if let post = side.post {
        Text(post.value).font(.figure(size * 2)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.4)
          .foregroundStyle(post.quiet ? Ink.rest : Ink.of(post.tone))
          // It hangs in the room the platforms leave, so it moves nothing.
          .overlay(alignment: leaves ? .bottomTrailing : .bottomLeading) {
            if let at = post.seenAt, !stacked { seen(at).fixedSize().alignmentGuide(.bottom) { $0[.top] - 4 } }
          }
      }
      if !leaves || stacked { clock }
      if stacked, let at = side.post?.seenAt { seen(at) }
    }
  }

  private func seen(_ at: String) -> some View { Text("at \(at)").font(.footnote.weight(.medium)).foregroundStyle(Ink.rest) }

  // The two platforms that are known and the way between them, never a map of the station.
  private var platforms: some View {
    GeometryReader { bounds in
      let third = max(0, (bounds.size.width - 12) / 3)
      HStack(alignment: .top, spacing: 6) {
        if step.from != nil { train(ride.aboard ? ride : before).scaleEffect(x: -1).frame(width: third) }
        if step.to != nil {
          // The way to the first train takes the place of the one before it, so each train keeps its side.
          walk.frame(width: step.from == nil ? third * 2 + 6 : third)
          train(ride.aboard ? next : ride).frame(width: third)
        }
      }
    }
    .frame(height: 46)
    .accessibilityHidden(true)
  }

  // Its nose away from whoever walks; a plane or a bus by its symbol.
  private func train(_ ride: LineRide?) -> some View {
    let color = ride.flatMap(Signs.of)?.tint?.color ?? .primary
    return VStack(spacing: 4) {
      if let symbol = ride?.symbol, symbol != "tram.fill" {
        Image(systemName: symbol).font(.system(size: 20, weight: .semibold)).frame(height: 22)
      } else {
        Coach()
          .fill(color)
          .frame(height: 22)
          .overlay(alignment: .top) {
            HStack(spacing: 4) {
              ForEach(0..<7, id: \.self) { _ in Capsule().fill(Ink.ground) }
            }
            .frame(height: 5)
            .padding(.top, 5)
            .padding(.leading, 7)
            .padding(.trailing, 20)
          }
      }
      Capsule().fill(Ink.track).frame(height: 2)
    }
    .frame(maxWidth: .infinity)
  }

  private var walk: some View {
    let ink = Ink.of(step.wait?.tone, else: Ink.rest)
    return HStack(alignment: .top, spacing: 2) {
      Circle().strokeBorder(ink, lineWidth: 3).frame(width: 12, height: 12).padding(.top, 5)
      Way(under: step.from != nil).stroke(ink, style: StrokeStyle(lineWidth: 3.5, lineCap: .round, lineJoin: .round, dash: [0.1, 8]))
        .padding(.horizontal, 4)
      Image(systemName: "chevron.right").font(.system(size: 14, weight: .heavy)).foregroundStyle(ink).frame(height: 22)
    }
  }

  // Square at the back, its front sloping down to the rails.
  private struct Coach: Shape {
    func path(in rect: CGRect) -> Path {
      Path { path in
        path.move(to: CGPoint(x: rect.minX, y: rect.maxY))
        path.addArc(tangent1End: CGPoint(x: rect.minX, y: rect.minY), tangent2End: CGPoint(x: rect.maxX, y: rect.minY), radius: 4)
        path.addLine(to: CGPoint(x: rect.maxX - 22, y: rect.minY))
        path.addCurve(
          to: CGPoint(x: rect.maxX, y: rect.maxY), control1: CGPoint(x: rect.maxX - 10, y: rect.minY), control2: CGPoint(x: rect.maxX, y: rect.midY))
        path.closeSubpath()
      }
    }
  }

  // Under the tracks from one platform to the other, and straight to the first.
  private struct Way: Shape {
    let under: Bool

    func path(in rect: CGRect) -> Path {
      Path { path in
        path.move(to: CGPoint(x: rect.minX, y: 11))
        if under {
          let (bottom, radius) = (rect.maxY - 2, CGFloat(8))
          let (down, up) = (rect.minX + rect.width * 0.2, rect.maxX - rect.width * 0.2)
          path.addArc(tangent1End: CGPoint(x: down, y: 11), tangent2End: CGPoint(x: down, y: bottom), radius: radius)
          path.addArc(tangent1End: CGPoint(x: down, y: bottom), tangent2End: CGPoint(x: up, y: bottom), radius: radius)
          path.addArc(tangent1End: CGPoint(x: up, y: bottom), tangent2End: CGPoint(x: up, y: 11), radius: radius)
          path.addArc(tangent1End: CGPoint(x: up, y: 11), tangent2End: CGPoint(x: rect.maxX, y: 11), radius: radius)
        }
        path.addLine(to: CGPoint(x: rect.maxX, y: 11))
      }
    }
  }
}

// When it boards, and where to sit.
struct RideFacts: View {
  let facts: [LineRide.Fact]
  @Environment(\.dynamicTypeSize) private var type

  var body: some View {
    if !facts.isEmpty {
      let row = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 20))
      row {
        ForEach(facts, id: \.label) { fact in
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(fact.label).foregroundStyle(Ink.rest)
            Text(fact.value).fontWeight(.semibold)
          }
          .lineLimit(1)
          .minimumScaleFactor(0.7)
        }
      }
      .font(.subheadline.weight(.medium))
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
