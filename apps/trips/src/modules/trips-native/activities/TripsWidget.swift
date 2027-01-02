import SwiftUI
import WidgetKit

@main struct TripsWidgets: WidgetBundle {
  var body: some Widget {
    JourneyActivity()
    TripsWidget()
  }
}

// When and where, the two numbers the Island has, over where that leads. A larger size says where to sit, and goes on through the rides after it.
private struct TripsWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("The next rides.") { (scene: RideScene, _) in
      if let ride = scene.rides.first {
        // Any larger and a long station's name is cut.
        Journey(ride: ride, later: Array(scene.rides.dropFirst())).dynamicTypeSize(...DynamicTypeSize.xLarge)
      } else {
        WidgetNotice(text: "No trips")
      }
    }
  }
}

private struct RideScene: WidgetScene {
  struct Stop: Codable { let late: Bool; let place: String; let time: String }
  struct Fact: Codable { let label: String; let value: String; var tone: String? = nil }
  struct Change: Codable {
    // The station it leaves from, when that is another one.
    var place: String?
    var post: Fact?
    var postUntil: Double?
    let text: String
    var tone: String?
  }
  struct Ride: Codable {
    var aboard: Bool?
    // Where it gets in, once known.
    var alights: Fact?
    // In milliseconds. From then on nobody can say it still holds.
    var alightsUntil: Double?
    // In milliseconds. Offline, the widget advances past a non-held ride once it arrives.
    var arrivesAt: Double
    var change: Change?
    var day: String?
    // In milliseconds. Offline, the widget switches from platform/seat to the coming change at departure.
    var departsAt: Double
    var failed: String?
    let from: Stop
    var held: Bool?
    let link: String
    var post: Fact?
    // In milliseconds. From then on nobody can say it still holds.
    var postUntil: Double?
    let seat: [Fact]
    let symbol: String
    let to: Stop
  }
  let rides: [Ride]

  var glance: WidgetGlance {
    guard let ride = rides.first else { return WidgetGlance(briefs: ["0"], title: "No trips") }
    let spoken = { (fact: Fact) in "\(fact.label) \(fact.value)" }
    // On board, when it gets in and what follows. Never the next train's platform beside a train that has not been boarded yet.
    if ride.aboard == true, ride.failed == nil {
      let change = ride.change.map { [$0.text, $0.place, $0.post.map(spoken)].compactMap(\.self).joined(separator: " · ") }
      return WidgetGlance(briefs: [ride.to.time], title: "\(ride.to.time) \(ride.to.place)", detail: change ?? ride.alights.map(spoken))
    }
    let when = [ride.day, ride.from.time].compactMap(\.self).joined(separator: " ")
    return WidgetGlance(
      briefs: [ride.failed ?? ride.day ?? ride.from.time],
      title: ride.failed.map { "\(ride.from.place) \($0.lowercased())" } ?? "\(when) \(ride.from.place)",
      detail: ride.failed == nil ? ride.post.map(spoken) ?? "to \(ride.to.place)" : when)
  }

  var turns: [Date] {
    rides.flatMap { ride in
      [
        ride.postUntil,
        ride.alightsUntil,
        ride.change?.postUntil,
        ride.held == true || ride.failed != nil ? nil : ride.departsAt,
        ride.held == true ? nil : ride.arrivesAt
      ].compactMap { $0.map { Date(timeIntervalSince1970: $0 / 1000) } }
    }
  }

  func at(_ date: Date) -> Self {
    let now = date.timeIntervalSince1970 * 1000
    let remaining = rides.drop(while: { $0.held != true && now >= $0.arrivesAt })
    return Self(
      rides: remaining.map { ride in
        var ride = ride
        if ride.failed == nil && ride.held != true && now >= ride.departsAt {
          ride.aboard = true
        }
        if let post = ride.post, let until = ride.postUntil, now >= until {
          ride.post = Fact(label: "Last \(post.label.lowercased())", value: post.value)
        }
        if let post = ride.alights, let until = ride.alightsUntil, now >= until {
          ride.alights = Fact(label: "Last \(post.label.lowercased())", value: post.value)
        }
        if var change = ride.change, let post = change.post, let until = change.postUntil, now >= until {
          change.post = Fact(label: "Last \(post.label.lowercased())", value: post.value)
          ride.change = change
        }
        return ride
      })
  }

  // Beside the line from one stop to the other.
  func free(_ family: WidgetFamily, in size: CGSize) -> CGRect {
    if rides.isEmpty { return CGRect(origin: .zero, size: size) }
    let unit = Journey.unit(family, in: size)
    return CGRect(x: 40, y: unit * 0.5, width: size.width - 56, height: unit * 0.2)
  }

  static let sample: RideScene = {
    let ride = Ride(
      arrivesAt: 4_102_444_800_000,
      departsAt: 4_102_434_000_000,
      from: Stop(late: false, place: "London", time: "09:00"), link: "/", post: Fact(label: "Platform", value: "4"), seat: [], symbol: "tram.fill",
      to: Stop(late: false, place: "Paris", time: "12:00"))
    return RideScene(rides: Array(repeating: ride, count: 7))
  }()
}

private struct Journey: View {
  let ride: RideScene.Ride
  let later: [RideScene.Ride]
  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var mode
  @ScaledMetric(relativeTo: .title) private var number = 27
  @ScaledMetric(relativeTo: .headline) private var large = 16
  @ScaledMetric(relativeTo: .caption2) private var small = 11

  // The height the next ride takes, which is a whole small or wide one.
  nonisolated static func unit(_ family: WidgetFamily, in size: CGSize) -> CGFloat {
    family == .systemSmall || family == .systemMedium ? size.height : min(size.height, 158)
  }

  private static let rail: CGFloat = 23

  // Half as wide, so its words stand closer instead of smaller.
  private var isSmall: Bool { family == .systemSmall }
  private var face: Font.Width { isSmall ? .condensed : .standard }

  // What is next on this ride: to leave, or on board the change it makes, or its arrival.
  private var isAboard: Bool { ride.aboard == true && ride.failed == nil }
  private var post: RideScene.Fact? { isAboard ? ride.change.map(\.post) ?? ride.alights : ride.failed == nil ? ride.post : nil }
  private var here: RideScene.Stop { isAboard ? ride.to : ride.from }

  var body: some View {
    GeometryReader { space in
      let unit = Self.unit(family, in: space.size)
      let row = 24 + large + small * 1.6
      let shown = Array(later.prefix(max(0, Int((space.size.height - unit) / row))))
      let each = shown.isEmpty ? 0 : (space.size.height - unit) / CGFloat(shown.count)
      Path { path in path.addLines([CGPoint(x: Self.rail, y: unit * 0.52), CGPoint(x: Self.rail, y: shown.isEmpty ? unit - 24 : space.size.height + 10)]) }
        .stroke(ride.failed == nil ? WidgetApp.tint : .broken, style: StrokeStyle(lineWidth: 4, lineCap: .round))
        .widgetAccentable()
      WidgetLink(path: ride.link, spoken: "\(ride.from.place) \(ride.from.time), \(ride.to.place) \(ride.to.time)") {
        VStack(spacing: 0) {
          numbers
          Spacer(minLength: 0)
          onward
        }
        .padding(.top, 14)
        .padding(.bottom, 14)
        .padding(.horizontal, 16)
        .frame(width: space.size.width, height: unit)
      }
      ForEach(Array(shown.enumerated()), id: \.offset) { at, ride in
        WidgetLink(path: ride.link, spoken: "\(ride.day ?? ""), \(ride.from.place) \(ride.from.time), \(ride.to.place) \(ride.to.time)") {
          next(ride).frame(width: space.size.width, height: each)
        }
        .offset(y: unit + each * CGFloat(at))
      }
    }
  }

  // When at one end and the platform at the other, each over its sign.
  private var numbers: some View {
    HStack(alignment: .top, spacing: 4) {
      VStack(alignment: .leading, spacing: 1) {
        Text(ride.failed ?? here.time).font(.system(size: number, weight: .bold)).monospacedDigit()
          .foregroundStyle(here.late || ride.failed != nil ? Color.broken : .primary)
        HStack(spacing: 4) {
          Image(systemName: isAboard ? "flag.fill" : ride.symbol).accessibilityHidden(true)
          Text([ride.day, here.place].compactMap(\.self).joined(separator: " · "))
        }
        .font(.system(size: small, weight: .semibold)).foregroundStyle(.secondary)
      }
      .layoutPriority(1)
      Spacer(minLength: 0)
      if let post {
        VStack(alignment: .trailing, spacing: 1) {
          Text(isSmall ? post.value.closedUp : post.value)
            .font(.system(size: number, weight: .bold).width(isSmall && post.value.count > 2 ? .condensed : .standard)).monospacedDigit()
            .foregroundStyle(post.label.hasPrefix("Last") ? Color.secondary : .primary)
          Text(post.label).font(.system(size: small, weight: .semibold)).foregroundStyle(.secondary).lineLimit(2)
        }
        .multilineTextAlignment(.trailing)
      }
    }
    .lineLimit(1)
    .minimumScaleFactor(0.6)
  }

  // Where it leads: its last stop, or on board the time there is to change.
  private var onward: some View {
    HStack(alignment: .firstTextBaseline, spacing: 6) {
      dot.alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1 }
      Group {
        if let change = ride.change, isAboard || change.tone == "error" && ride.failed == nil {
          Image(systemName: "arrow.left.arrow.right").font(.system(size: small, weight: .bold)).accessibilityLabel("Change")
          Text([change.text, isAboard ? change.place : nil].compactMap(\.self).joined(separator: " · ")).lineLimit(isSmall ? 2 : 1)
        } else if !isAboard {
          Text(ride.to.place).strikethrough(ride.failed != nil && mode != .fullColor)
          Text(ride.to.time).monospacedDigit().foregroundStyle(ride.to.late ? Color.broken : .secondary).layoutPriority(1)
        }
      }
      .foregroundStyle(ink(ride.change?.tone))
      // On the last ride nothing follows, so its seat has the room.
      let last = isAboard && ride.change == nil
      if !last { Spacer(minLength: 0) }
      if !isSmall || last {
        ForEach(ride.seat, id: \.label) { fact in
          Text("\(Text(fact.label).foregroundStyle(.secondary)) \(fact.value)")
        }
      }
      if last { Spacer(minLength: 0) }
    }
    .font(.system(size: large, weight: .semibold).width(face))
    .lineLimit(1)
    .minimumScaleFactor(0.6)
  }

  private var dot: some View { Circle().fill(.black).stroke(.white, lineWidth: 3).frame(width: 11, height: 11).frame(width: 14) }

  private func ink(_ tone: String?) -> Color {
    guard isAboard || tone == "error" else { return .primary }
    return switch tone {
    case "error": .broken
    case "warning": .odd
    default: .primary
    }
  }

  // A ride after the next one: one stop on the line, with its day.
  private func next(_ ride: RideScene.Ride) -> some View {
    HStack(spacing: 8) {
      dot
      VStack(alignment: .leading, spacing: 1) {
        Text("\(ride.from.time) \(ride.from.place)").font(.system(size: large - 1, weight: .semibold))
          .foregroundStyle(ride.failed != nil || ride.from.late ? Color.broken : .primary)
        Text(ride.failed ?? "\(ride.to.time) \(ride.to.place)").font(.system(size: small, weight: .medium))
          .foregroundStyle(ride.failed == nil ? AnyShapeStyle(.secondary) : AnyShapeStyle(Color.broken))
      }
      Spacer(minLength: 0)
      VStack(alignment: .trailing, spacing: 1) {
        Image(systemName: ride.symbol).font(.system(size: large - 3, weight: .medium))
        if let day = ride.day { Text(day).font(.system(size: small, weight: .medium)) }
      }
      .foregroundStyle(.secondary)
    }
    .lineLimit(1)
    .minimumScaleFactor(0.5)
    .padding(.horizontal, 16)
  }
}
