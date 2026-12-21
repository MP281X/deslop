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
    // The names over the line and the times and notes under it, in one layout, so a stop that has no room drops its name and its time together.
    RouteLabels(places: places, alerts: props.stops.map(\.alert), spacing: 6) {
      ForEach(Array(props.stops.enumerated()), id: \.offset) { index, stop in
        Text(stop.name).font(.subheadline.weight(.semibold)).lineLimit(1)
      }
      ForEach(Array(props.stops.enumerated()), id: \.offset) { index, stop in
        VStack(alignment: alignment(index), spacing: 2) {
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
      line(places).frame(height: dot + 2)
    }
    .clipped()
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
}

// Lays out a strip's stops: each name over the line and each time under it, on its dot, the first from the leading edge, the last to the trailing edge and the rest centred. Labels too close to their dots' neighbours move apart along the strip; where the strip is too narrow for them all, a middle stop gives up its labels, a quiet one before one that needs attention, so no two labels ever overlap and its dot still marks it.
// Its subviews are each stop's name, then each stop's time and note, then the line.
private struct RouteLabels: Layout {
  let places: [CGFloat]
  let alerts: [Bool]
  let spacing: CGFloat
  // The room kept between two stops' labels.
  private let gap: CGFloat = 8

  private struct Rows {
    let names: [CGSize]
    let footers: [CGSize]
    let line: CGFloat
    var nameHeight: CGFloat { names.map(\.height).max() ?? 0 }
    var footerHeight: CGFloat { footers.map(\.height).max() ?? 0 }
  }

  private func rows(_ subviews: Subviews) -> Rows {
    let count = places.count
    let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
    guard subviews.count == 2 * count + 1 else { return Rows(names: [], footers: [], line: 0) }
    return Rows(names: Array(sizes[0..<count]), footers: Array(sizes[count..<(2 * count)]), line: sizes[2 * count].height)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let found = rows(subviews)
    return CGSize(width: proposal.width ?? 0, height: found.nameHeight + spacing + found.line + spacing + found.footerHeight)
  }

  // Where a stop's labels start along the strip and how wide they may run, narrower than they are only for an end cut short.
  private struct Spot {
    let start: CGFloat
    let width: CGFloat
  }

  // Where each shown stop's labels sit, or none for a stop with no room; the ends always show, cut short when even they cannot both fit.
  private func spots(widths: [CGFloat], width: CGFloat) -> [Spot?] {
    var shown = Array(widths.indices)
    while true {
      if let placed = fit(shown, widths: widths, width: width) {
        return widths.indices.map { index in placed[index].map { Spot(start: $0, width: widths[index]) } }
      }
      // The quiet middle stop most crowded by its neighbour gives way first.
      let middle = shown.dropFirst().dropLast()
      guard let drop = middle.min(by: { lhs, rhs in
        if alerts[lhs] != alerts[rhs] { return !alerts[lhs] }
        return crowding(lhs, in: shown) > crowding(rhs, in: shown)
      }) else {
        return ends(widths: widths, width: width)
      }
      shown.removeAll { $0 == drop }
    }
  }

  // The ends alone, each at its edge: where both cannot fit whole, the shorter keeps its width while it fits in half the strip and the longer is cut to the room left, or both are cut to half.
  private func ends(widths: [CGFloat], width: CGFloat) -> [Spot?] {
    guard let first = widths.first, let final = widths.last else { return [] }
    if widths.count == 1 { return [Spot(start: 0, width: min(first, width))] }
    let room = width - gap
    let (leading, trailing): (CGFloat, CGFloat)
    if first + final <= room {
      (leading, trailing) = (first, final)
    } else if first <= room / 2 {
      (leading, trailing) = (first, room - first)
    } else {
      let cut = min(final, room / 2)
      (leading, trailing) = (room - cut, cut)
    }
    return widths.indices.map { index in
      if index == 0 { return Spot(start: 0, width: leading) }
      return index == widths.count - 1 ? Spot(start: width - trailing, width: trailing) : nil
    }
  }

  private func crowding(_ index: Int, in shown: [Int]) -> CGFloat {
    guard let at = shown.firstIndex(of: index), at > 0, at < shown.count - 1 else { return 0 }
    return 1 / max(min(places[index] - places[shown[at - 1]], places[shown[at + 1]] - places[index]), 0.001)
  }

  // Each shown stop's start, nudged apart from its neighbours and kept inside the strip, or none when they cannot all fit.
  private func fit(_ shown: [Int], widths: [CGFloat], width: CGFloat) -> [Int: CGFloat]? {
    guard let last = shown.last else { return [:] }
    var starts: [CGFloat] = shown.map { index in
      if index == 0 { return 0 }
      if index == last { return width - widths[index] }
      return width * places[index] - widths[index] / 2
    }
    for at in starts.indices.dropFirst() {
      starts[at] = max(starts[at], starts[at - 1] + widths[shown[at - 1]] + gap)
    }
    if let end = starts.indices.last { starts[end] = min(starts[end], width - widths[last]) }
    for at in starts.indices.dropLast().reversed() {
      starts[at] = min(starts[at], starts[at + 1] - gap - widths[shown[at]])
    }
    guard let first = starts.first, first >= -0.5 else { return nil }
    return Dictionary(uniqueKeysWithValues: zip(shown, starts))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let count = places.count
    let found = rows(subviews)
    guard found.names.count == count else { return }
    let widths = (0..<count).map { max(found.names[$0].width, found.footers[$0].width) }
    let spots = spots(widths: widths, width: bounds.width)
    let lineTop = bounds.minY + found.nameHeight + spacing
    let footerTop = lineTop + found.line + spacing
    subviews[2 * count].place(
      at: CGPoint(x: bounds.minX, y: lineTop), proposal: ProposedViewSize(width: bounds.width, height: found.line))
    for index in 0..<count {
      // A stop with no room draws its labels outside the strip, which clips them away.
      let spot = spots[index] ?? Spot(start: bounds.width + 1000, width: widths[index])
      let start = bounds.minX + spot.start
      for (row, ideal, top) in [(index, found.names[index], bounds.minY), (count + index, found.footers[index], footerTop)] {
        // A label wider than its end's room is cut short to it.
        let size = CGSize(width: min(ideal.width, spot.width), height: ideal.height)
        let x: CGFloat
        if index == 0 {
          x = start
        } else if index == count - 1 {
          x = start + spot.width - size.width
        } else {
          x = start + (spot.width - size.width) / 2
        }
        subviews[row].place(
          at: CGPoint(x: x, y: top), proposal: ideal.width > spot.width ? ProposedViewSize(size) : .unspecified)
      }
    }
  }
}
