import SwiftUI
import WidgetKit

@main struct TripsWidgets: WidgetBundle {
  var body: some Widget {
    JourneyActivity()
    TripsWidget()
  }
}

// The next ride as a line on the map, from one stop to the other. A larger size says where to stand and sit, and goes on through the rides after it.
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
    var post: Fact?
    var postUntil: Double?
    let text: String
    var tone: String?
  }
  struct Ride: Codable {
    var aboard: Bool?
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
    let when = [ride.day, ride.from.time].compactMap(\.self).joined(separator: " ")
    // Never put the next train's platform beside a train that has not been boarded yet.
    let changeDetail = ride.aboard == true ? ride.change.map { change in
      [change.text, change.post.map { "\($0.label) \($0.value)" }].compactMap(\.self).joined(separator: " · ")
    } : nil
    return WidgetGlance(
      briefs: [ride.failed ?? ride.day ?? ride.from.time],
      title: ride.failed.map { "\(ride.from.place) \($0.lowercased())" } ?? "\(when) \(ride.from.place)",
      detail: ride.failed == nil ? changeDetail ?? ride.post.map { "\($0.label) \($0.value)" } ?? "to \(ride.to.place)" : when)
  }

  var turns: [Date] {
    rides.flatMap { ride in
      [
        ride.postUntil,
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
        if var change = ride.change, let post = change.post, let until = change.postUntil, now >= until {
          change.post = Fact(label: "Last \(post.label.lowercased())", value: post.value)
          ride.change = change
        }
        return ride
      })
  }

  // Between the two stops, right of the line.
  func free(_ family: WidgetFamily, in size: CGSize) -> CGRect {
    if rides.isEmpty { return CGRect(origin: .zero, size: size) }
    let unit = Journey.unit(family, in: size)
    return CGRect(x: unit * 0.345, y: unit * 0.325, width: size.width - unit * 0.345, height: unit * 0.35)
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
  @ScaledMetric(relativeTo: .headline) private var large = 18
  @ScaledMetric(relativeTo: .caption2) private var small = 11

  // The height the next ride takes, which is a whole small or wide one.
  nonisolated static func unit(_ family: WidgetFamily, in size: CGSize) -> CGFloat {
    family == .systemSmall || family == .systemMedium ? size.height : min(size.height, 158)
  }

  private var arrivalFacts: [RideScene.Fact] {
    guard ride.failed == nil else { return [] }
    // Keep Coach/Seat visible before boarding unless the connection is already broken; once aboard show the coming change and next platform.
    if let change = ride.change, ride.aboard == true || change.tone == "error" {
      return [RideScene.Fact(label: "Change", value: change.text, tone: change.tone)] + [change.post].compactMap(\.self)
    }
    return ride.seat
  }

  private var smallArrivalNote: (text: String, tone: String?)? {
    guard family == .systemSmall, ride.failed == nil, let change = ride.change, ride.aboard == true || change.tone != nil else { return nil }
    return (text: "\(ride.to.place) · \(change.text)", tone: change.tone)
  }

  var body: some View {
    GeometryReader { space in
      let unit = Self.unit(family, in: space.size)
      let row = 24 + large + small * 1.6
      let shown = Array(later.prefix(max(0, Int((space.size.height - unit) / row))))
      let each = shown.isEmpty ? 0 : (space.size.height - unit) / CGFloat(shown.count)
      // Alone, it goes from the top to the bottom.
      let end = shown.isEmpty ? space.size.height : unit
      let from = CGPoint(x: unit * 0.17, y: unit * 0.23)
      let bend = CGPoint(x: unit * 0.42, y: unit * 0.76 - 30)
      let to = CGPoint(x: bend.x, y: end - unit * 0.24)
      // What comes after the next ride, and what is before it, the later one under it.
      Path { path in path.addLines([to, CGPoint(x: to.x, y: space.size.height + 10)]) }
        .stroke(shown.isEmpty ? line : .secondary.opacity(0.5), style: StrokeStyle(lineWidth: 13))
      Path { path in
        path.addLines([CGPoint(x: from.x, y: -10), CGPoint(x: from.x, y: from.y + 8), bend, to])
      }
      .stroke(line, style: StrokeStyle(lineWidth: 13, lineJoin: .round))
      .widgetAccentable()
      WidgetLink(path: ride.link, spoken: "\(ride.from.place) \(ride.from.time), \(ride.to.place) \(ride.to.time)") {
        ZStack(alignment: .topLeading) {
          stop(ride.from, day: ride.day, facts: [ride.failed.map { RideScene.Fact(label: "", value: $0, tone: "error") } ?? ride.post].compactMap(\.self), at: from, in: space.size)
          stop(ride.to, day: nil, subtitle: smallArrivalNote, facts: arrivalFacts, at: to, in: space.size)
        }
        .frame(height: end)
      }
      ForEach(Array(shown.enumerated()), id: \.offset) { at, ride in
        WidgetLink(path: ride.link, spoken: "\(ride.day ?? ""), \(ride.from.place) \(ride.from.time), \(ride.to.place) \(ride.to.time)") {
          next(ride, at: to.x).frame(width: space.size.width, height: each)
        }
        .offset(y: unit + each * CGFloat(at))
      }
    }
  }

  // Where a tint takes the red away.
  private var isStruck: Bool { ride.failed != nil && mode != .fullColor }

  private var line: Color { ride.failed == nil ? WidgetApp.tint : .broken }

  private var dot: some View { Circle().fill(.white).stroke(.black, lineWidth: 3).frame(width: 15, height: 15) }

  private func factInk(_ tone: String?) -> Color {
    switch tone {
    case "error": .broken
    case "warning": .odd
    case "healthy": .healthy
    default: .primary
    }
  }

  // Where to stand and sit stands on the right where there is room, the first by the stop it leaves from.
  @ViewBuilder private func stop(
    _ stop: RideScene.Stop, day: String?, subtitle: (text: String, tone: String?)? = nil, facts: [RideScene.Fact], at point: CGPoint, in size: CGSize
  ) -> some View {
    dot.position(point)
    HStack(spacing: 14) {
      VStack(alignment: .leading, spacing: 0) {
        Text(stop.time).font(.system(size: large, weight: .semibold)).foregroundStyle(stop.late || ride.failed != nil ? Color.broken : .primary)
          .strikethrough(isStruck)
        // A long name goes on under itself.
        Text(subtitle?.text ?? day.map { "\(stop.place), \($0)" } ?? stop.place)
          .font(.system(size: small, weight: .medium))
          .foregroundStyle(subtitle?.tone == nil ? Color.secondary : factInk(subtitle?.tone))
          .lineLimit(2)
      }
      Spacer(minLength: 0)
      ForEach(family == .systemSmall ? [] : facts, id: \.label) { fact in
        VStack(alignment: .trailing, spacing: 0) {
          Text(fact.value).font(.system(size: large, weight: .semibold)).foregroundStyle(factInk(fact.tone))
          Text(fact.label).font(.system(size: small, weight: .medium)).foregroundStyle(.secondary)
        }
      }
    }
    .lineLimit(1)
    .minimumScaleFactor(0.5)
    .padding(.trailing, family == .systemSmall ? 0 : 8)
    .frame(width: size.width - point.x - 26, height: 48, alignment: .leading)
    .position(x: point.x + 16 + (size.width - point.x - 26) / 2, y: point.y)
  }

  // A ride after the next one: one stop on the line, with its day.
  private func next(_ ride: RideScene.Ride, at x: CGFloat) -> some View {
    HStack(spacing: 8) {
      dot
      VStack(alignment: .leading, spacing: 1) {
        Text("\(ride.from.time) \(ride.from.place)").font(.system(size: large - 3, weight: .semibold))
          .foregroundStyle(ride.failed != nil || ride.from.late ? Color.broken : .primary)
        Text(ride.failed ?? "\(ride.to.time) \(ride.to.place)").font(.system(size: small, weight: .medium))
          .foregroundStyle(ride.failed == nil ? AnyShapeStyle(.secondary) : AnyShapeStyle(Color.broken))
      }
      Spacer(minLength: 0)
      VStack(alignment: .trailing, spacing: 1) {
        Image(systemName: ride.symbol).font(.system(size: large - 5, weight: .medium))
        if let day = ride.day { Text(day).font(.system(size: small, weight: .medium)) }
      }
      .foregroundStyle(.secondary)
    }
    .lineLimit(1)
    .minimumScaleFactor(0.5)
    .padding(.leading, x - 7.5)
    .padding(.trailing, 16)
  }
}
