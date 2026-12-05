import SwiftUI

// A flight as a dashed arc from one airport to the other, a plane in glass sitting `progress` of the way along it and `label` under its feet, where the plane never flies.
struct FlightArc: View {
  let progress: Double
  let label: String

  var body: some View {
    GeometryReader { geo in
      let width = geo.size.width
      // The arc fills all but the label's line at the bottom.
      let sky = geo.size.height - 20
      let start = CGPoint(x: 24, y: sky - 6)
      let end = CGPoint(x: width - 24, y: sky - 6)
      let peak = CGPoint(x: width / 2, y: -sky * 0.55)
      // The quadratic Bézier's point and tangent at t, its weights typed once so Swift checks each sum quickly.
      let t = CGFloat(min(1, max(0, progress)))
      let u: CGFloat = 1 - t
      let a: CGFloat = u * u
      let b: CGFloat = 2 * u * t
      let c: CGFloat = t * t
      let point = CGPoint(x: a * start.x + b * peak.x + c * end.x, y: a * start.y + b * peak.y + c * end.y)
      let dy: CGFloat = 2 * u * (peak.y - start.y) + 2 * t * (end.y - peak.y)
      let dx: CGFloat = 2 * u * (peak.x - start.x) + 2 * t * (end.x - peak.x)
      let heading = atan2(dy, dx)
      Path { path in
        path.move(to: start)
        path.addQuadCurve(to: end, control: peak)
      }
      .stroke(Color.secondary.opacity(0.7), style: StrokeStyle(lineWidth: 1.5, dash: [3, 4]))
      Image(systemName: "airplane")
        .font(.system(size: 15, weight: .semibold))
        .rotationEffect(.radians(heading))
        .padding(10)
        .glassEffect(.regular, in: .circle)
        .position(point)
      Text(label)
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(.secondary)
        .lineLimit(1)
        // Between the plane's widest reach at either foot, so a long label gives way rather than run under it.
        .frame(maxWidth: width - 96)
        .position(x: width / 2, y: sky + 8)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label)
  }
}
