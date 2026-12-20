import ExpoModulesCore
import ExpoUI
import SwiftUI

// One stop on a journey's strip: its name over its dot, its time under it, and under that what happens there, such as a change of trains.
struct RouteStop: Record {
  @Field var name: String = ""
  @Field var time: String = ""
  @Field var note: String = ""
  // The stop needs attention, such as a change too tight to make safely: its dot and note take the warning ink.
  @Field var alert: Bool = false
}

final class RouteStripProps: UIBaseViewProps {
  @Field var stops: [RouteStop] = []
  // How long each ride between two stops lasts, so each line is as long as its ride.
  @Field var weights: [Double] = []
  @Field var warning: Color?
  @Field var label = ""
}

// A journey as one proportional strip, as a departure board draws it: a line per ride as long as the ride, a dot per stop, the stations over it and their times under it.
struct RouteStripView: ExpoSwiftUI.View {
  @ObservedObject var props: RouteStripProps
  @ScaledMetric(relativeTo: .footnote) private var dot: CGFloat = 9

  init(props: RouteStripProps) {
    self.props = props
  }

  // Where each stop sits along the strip, from 0 to 1.
  private var positions: [CGFloat] {
    let rides = props.weights.prefix(max(props.stops.count - 1, 0)).map { max($0, 0) }
    let total = rides.reduce(0, +)
    guard props.stops.count > 1 else { return props.stops.map { _ in 0 } }
    guard total > 0 else {
      return props.stops.indices.map { CGFloat($0) / CGFloat(props.stops.count - 1) }
    }
    var running = 0.0
    return [0] + rides.map { ride in
      running += ride
      return CGFloat(running / total)
    }
  }

  private func alignment(_ index: Int) -> HorizontalAlignment {
    if index == 0 { return .leading }
    if index == props.stops.count - 1 { return .trailing }
    return .center
  }

  private func ink(_ stop: RouteStop) -> Color {
    stop.alert ? (props.warning ?? .orange) : Color(uiColor: .label)
  }

  var body: some View {
    let places = positions
    VStack(alignment: .leading, spacing: 6) {
      labels(places, top: true)
      line(places).frame(height: dot + 2)
      labels(places, top: false)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(props.label))
  }

  private func line(_ places: [CGFloat]) -> some View {
    GeometryReader { bounds in
      let inset = dot / 2 + 1
      let span = max(bounds.size.width - 2 * inset, 1)
      let middle = bounds.size.height / 2
      ZStack(alignment: .topLeading) {
        Path { path in
          path.move(to: CGPoint(x: inset, y: middle))
          path.addLine(to: CGPoint(x: inset + span, y: middle))
        }
        .stroke(Color(uiColor: .tertiaryLabel), style: StrokeStyle(lineWidth: 2, lineCap: .round))
        ForEach(Array(props.stops.enumerated()), id: \.offset) { index, stop in
          let end = index == 0 || index == props.stops.count - 1
          Circle()
            .strokeBorder(ink(stop), lineWidth: 2)
            .background(Circle().fill(end ? ink(stop) : Color(uiColor: .secondarySystemGroupedBackground)))
            .frame(width: dot, height: dot)
            .position(x: inset + span * places[index], y: middle)
        }
      }
    }
  }

  // The names over the line, or the times and notes under it, each anchored on its dot and kept inside the strip.
  private func labels(_ places: [CGFloat], top: Bool) -> some View {
    RouteLabels(places: places) {
      ForEach(Array(props.stops.enumerated()), id: \.offset) { index, stop in
        VStack(alignment: alignment(index), spacing: 2) {
          if top {
            Text(stop.name).font(.subheadline.weight(.semibold)).lineLimit(1)
          } else {
            Text(stop.time).font(.footnote).monospacedDigit().foregroundStyle(.secondary).lineLimit(1)
            if !stop.note.isEmpty {
              Label(stop.note, systemImage: stop.alert ? "exclamationmark.triangle.fill" : "arrow.triangle.swap")
                .labelStyle(.titleAndIcon)
                .font(.footnote.weight(stop.alert ? .semibold : .regular))
                .monospacedDigit()
                .foregroundStyle(stop.alert ? ink(stop) : .secondary)
                .lineLimit(1)
            }
          }
        }
        .fixedSize()
      }
    }
  }
}

// Lays each stop's label out on its dot: the first from the leading edge, the last to the trailing edge, the rest centred, each kept inside the strip.
private struct RouteLabels: Layout {
  let places: [CGFloat]

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let height = subviews.map { $0.sizeThatFits(.unspecified).height }.max() ?? 0
    return CGSize(width: proposal.width ?? 0, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (index, subview) in subviews.enumerated() {
      let size = subview.sizeThatFits(.unspecified)
      let place = index < places.count ? places[index] : 0
      let anchor = bounds.minX + bounds.width * place
      var x: CGFloat
      if index == 0 {
        x = bounds.minX
      } else if index == subviews.count - 1 {
        x = bounds.maxX - size.width
      } else {
        x = anchor - size.width / 2
      }
      x = min(max(x, bounds.minX), bounds.maxX - size.width)
      subview.place(at: CGPoint(x: x, y: bounds.minY), proposal: .unspecified)
    }
  }
}
