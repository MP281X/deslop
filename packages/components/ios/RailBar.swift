import SwiftUI
import UIKit

struct RailRingValue {
  let symbol: String
  let fill: Double
}

// How full a resource is, as a ring with its symbol inside; no figure, the ring is the picture.
struct RailRing: View {
  let ring: RailRingValue

  var body: some View {
    ZStack {
      Circle().stroke(Color.primary.opacity(0.16), lineWidth: 3)
      Circle()
        .trim(from: 0, to: min(1, max(0, ring.fill)))
        .stroke(Color.primary, style: StrokeStyle(lineWidth: 3, lineCap: .round))
        .rotationEffect(.degrees(-90))
      Image(systemName: ring.symbol).font(.system(size: 12, weight: .semibold))
    }
    .frame(width: 32, height: 32)
    .animation(.snappy, value: ring.fill)
  }
}

// A slider like Control Center's, one stop per label, SF Symbol or logo (a glyph that is a data URL, drawn in the stop's colour), none lit when `selected` is -1: drag along it or tap a stop. The first stop sits at the top or the leading end.
struct RailSlider: View {
  let stops: [String]
  let glyphs: [String]
  let selected: Int
  let axis: Axis
  let choose: (Int) -> Void
  @State private var chosen = 0
  @State private var dragging = false

  private var vertical: Bool { axis == .vertical }
  private let stop = CGSize(width: 52, height: 34)
  private var extent: CGSize {
    vertical ? CGSize(width: stop.width, height: stop.height * CGFloat(stops.count)) : CGSize(width: stop.width * CGFloat(stops.count), height: stop.height)
  }

  var body: some View {
    let index = min(chosen, max(stops.count - 1, 0))
    ZStack(alignment: .topLeading) {
      if index >= 0 {
        Capsule().fill(Color.primary).frame(width: 48, height: 30)
          .offset(x: vertical ? 2 : CGFloat(index) * stop.width + 2, y: vertical ? CGFloat(index) * stop.height + 2 : 2)
      }
      Group {
        if vertical {
          VStack(spacing: 0) { labels(index) }
        } else {
          HStack(spacing: 0) { labels(index) }
        }
      }
    }
    .frame(width: extent.width, height: extent.height)
    .glassEffect(.regular.interactive(), in: .capsule)
    .contentShape(.capsule)
    .gesture(
      DragGesture(minimumDistance: 0)
        .onChanged { drag in
          dragging = true
          let along = vertical ? drag.location.y / stop.height : drag.location.x / stop.width
          let next = min(stops.count - 1, max(0, Int(along)))
          if next != chosen {
            withAnimation(.snappy) { chosen = next }
            choose(next)
          }
        }
        .onEnded { _ in dragging = false }
    )
    .sensoryFeedback(.selection, trigger: chosen)
    .onAppear { chosen = selected }
    .onChange(of: selected) { _, value in
      if !dragging { chosen = value }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(stops.indices.contains(index) ? stops[index] : "")
    .accessibilityAdjustableAction { direction in
      let next = direction == .increment ? index - 1 : index + 1
      guard stops.indices.contains(next) else { return }
      chosen = next
      choose(next)
    }
  }

  @ViewBuilder
  private func labels(_ index: Int) -> some View {
    ForEach(stops.indices, id: \.self) { i in
      Group {
        if glyphs.indices.contains(i), let logo = decodeToolbarArtwork(glyphs[i]) {
          Image(uiImage: logo).renderingMode(.template).resizable().aspectRatio(contentMode: .fit).frame(width: 17, height: 17)
        } else if glyphs.indices.contains(i) {
          Image(systemName: glyphs[i]).font(.system(size: 16, weight: .semibold))
        } else {
          Text(stops[i]).font(.system(size: 13, weight: .semibold, design: .rounded))
        }
      }
      .foregroundStyle(i == index ? Color(uiColor: .systemBackground) : Color.secondary)
      .frame(width: stop.width, height: stop.height)
    }
  }
}

private struct RailRings: View {
  let rings: [RailRingValue]
  let axis: Axis

  var body: some View {
    if axis == .vertical {
      VStack(spacing: 8) { content }.frame(width: 56)
    } else {
      HStack(spacing: 14) { content }
    }
  }

  @ViewBuilder
  private var content: some View {
    ForEach(rings.indices, id: \.self) { i in RailRing(ring: rings[i]) }
  }
}

private struct RailIcon: View {
  let image: UIImage
  let label: String
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      Image(uiImage: image).interpolation(.none).resizable().frame(width: 30, height: 30)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
    .accessibilityAddTraits(.isButton)
  }
}

// The app's rail: its icon under the status glyphs, then rings for what the app measures and a slider for its range, in the toolbar where the Duo's rail stands. The apps still build for iOS 26, which has no rail: there the modifier adds nothing.
struct RailBar: ViewModifier {
  let icon: UIImage?
  let iconLabel: String
  let open: () -> Void
  let rings: [RailRingValue]
  let stops: [String]
  let glyphs: [String]
  let selected: Int
  let choose: (Int) -> Void

  @ViewBuilder
  func body(content: Content) -> some View {
    if #available(iOS 27.1, *) {
      content.modifier(VerticalRail(icon: icon, iconLabel: iconLabel, open: open, rings: rings, stops: stops, glyphs: glyphs, selected: selected, choose: choose))
    } else {
      content
    }
  }
}

@available(iOS 27.1, *)
private struct VerticalRail: ViewModifier {
  let icon: UIImage?
  let iconLabel: String
  let open: () -> Void
  let rings: [RailRingValue]
  let stops: [String]
  let glyphs: [String]
  let selected: Int
  let choose: (Int) -> Void
  @Environment(\.toolbarVerticalEdge) private var edge

  func body(content: Content) -> some View {
    let axis: Axis = edge == nil ? .horizontal : .vertical
    content.toolbar {
      if let icon {
        ToolbarItem(placement: .topBarTrailing) { RailIcon(image: icon, label: iconLabel, open: open) }
          .axisBehavior(.verticalPreferred)
          .sharedBackgroundVisibility(.hidden)
          .visibilityPriority(.high)
      }
      // One item, and a high priority like the icon's, so a short rotated rail folds the app's other buttons into "More" rather than the slider or the icon.
      ToolbarItem(placement: .bottomBar) {
        let pieces = Group {
          if !rings.isEmpty { RailRings(rings: rings, axis: axis) }
          if !stops.isEmpty { RailSlider(stops: stops, glyphs: glyphs, selected: selected, axis: axis, choose: choose) }
        }
        if axis == .vertical { VStack(spacing: 8) { pieces } } else { HStack(spacing: 14) { pieces } }
      }
      .axisBehavior(.verticalPreferred)
      .sharedBackgroundVisibility(.hidden)
      .visibilityPriority(.high)
    }
  }
}
