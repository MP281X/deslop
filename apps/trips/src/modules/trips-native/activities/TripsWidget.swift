import SwiftUI
import WidgetKit

@main struct TripsWidgets: WidgetBundle {
  var body: some Widget {
    JourneyActivity()
    TripsWidget()
  }
}

// The next ride as a line on the map, from one stop to the other.
private struct TripsWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("The next ride.") { (scene: RideScene, _) in
      if let ride = scene.ride { Line(ride: ride) } else { WidgetNotice(text: "No trips") }
    }
  }
}

private struct RideScene: WidgetScene {
  struct Stop: Codable { let late: Bool; let place: String; let time: String }
  struct Ride: Codable { let day: String?; let failed: Bool; let from: Stop; let to: Stop }
  let ride: Ride?

  // Between the two stops, right of the line.
  var free: CGRect { ride == nil ? CGRect(x: 0, y: 0, width: 1, height: 1) : CGRect(x: 0.345, y: 0.325, width: 0.655, height: 0.35) }
  static let sample = RideScene(
    ride: Ride(day: nil, failed: false, from: Stop(late: false, place: "London", time: "09:00"), to: Stop(late: false, place: "Paris", time: "12:00")))
}

private struct Line: View {
  let ride: RideScene.Ride
  @ScaledMetric(relativeTo: .headline) private var large = 18
  @ScaledMetric(relativeTo: .caption2) private var small = 11

  var body: some View {
    GeometryReader { space in
      let from = CGPoint(x: space.size.width * 0.17, y: space.size.height * 0.23)
      let to = CGPoint(x: space.size.width * 0.42, y: space.size.height * 0.76)
      Path { path in
        path.addLines([
          CGPoint(x: from.x, y: -10), CGPoint(x: from.x, y: from.y + 8), CGPoint(x: to.x, y: to.y - 30), CGPoint(x: to.x, y: space.size.height + 10),
        ])
      }
      .stroke(ride.failed ? .broken : WidgetApp.tint, style: StrokeStyle(lineWidth: 13, lineJoin: .round))
      .widgetAccentable()
      stop(ride.from, day: ride.day, at: from, in: space.size)
      stop(ride.to, day: nil, at: to, in: space.size)
    }
  }

  @ViewBuilder private func stop(_ stop: RideScene.Stop, day: String?, at point: CGPoint, in size: CGSize) -> some View {
    Circle().fill(.white).stroke(.black, lineWidth: 3).frame(width: 15, height: 15).position(point)
    VStack(alignment: .leading, spacing: 0) {
      Text(stop.time).font(.system(size: large, weight: .semibold)).foregroundStyle(stop.late || ride.failed ? Color.broken : .primary)
      Text(day.map { "\(stop.place), \($0)" } ?? stop.place).font(.system(size: small, weight: .medium)).foregroundStyle(.secondary)
    }
    .lineLimit(1)
    .minimumScaleFactor(0.6)
    .frame(width: size.width - point.x - 26, height: 48, alignment: .leading)
    .position(x: point.x + 16 + (size.width - point.x - 26) / 2, y: point.y)
  }
}
