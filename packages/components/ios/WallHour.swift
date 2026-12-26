import SwiftUI
import UIKit

// Only the readouts and cursors observe movement, not the wall layout or its charts.
@MainActor @Observable
final class WallHour {
  struct Pick: Equatable {
    let id: String
    let at: Int
  }

  // A sibling fading out after a fold must not unregister its replacement.
  typealias Region = (owner: UUID, frame: CGRect)
  @ObservationIgnored var boxes: [String: Region] = [:]
  @ObservationIgnored var tracks: [String: Region] = [:]
  var fingerY: CGFloat = 0
  var pick: Pick?
  var holding = false

  func end() {
    pick = nil
    holding = false
  }

  func move(_ point: CGPoint, in id: String) {
    guard let box = boxes[id]?.frame else { return end() }
    fingerY = point.y
    let track = tracks[id]?.frame ?? box
    let at = Int((point.x - track.minX) * 24 / max(1, track.width))
    let next = Pick(id: id, at: min(23, max(0, at)))
    if pick != next { pick = next }
  }
}

// A single surface for closed tiles. A recognizer on the SwiftUI parent loses to the
// buttons' own press; here a tap and hold compete on the same view.
struct WallHold: UIViewRepresentable {
  let hour: WallHour
  let origin: CGPoint
  let open: (String) -> Void

  final class Surface: UIView {
    var wall: WallHold
    private var source: String?

    init(_ wall: WallHold) {
      self.wall = wall
      super.init(frame: .zero)
      isMultipleTouchEnabled = true
      let hold = Hold(target: self, action: #selector(held))
      hold.minimumPressDuration = 0.22
      let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
      tap.require(toFail: hold)
      addGestureRecognizer(hold)
      addGestureRecognizer(tap)
    }

    required init?(coder: NSCoder) { nil }

    private func global(_ point: CGPoint) -> CGPoint {
      CGPoint(x: point.x + wall.origin.x, y: point.y + wall.origin.y)
    }

    private func tile(_ point: CGPoint) -> String? {
      wall.hour.boxes.first { $0.value.frame.contains(global(point)) }?.key
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
      wall.hour.holding || tile(point) != nil
    }

    @objc private func tapped(_ tap: UITapGestureRecognizer) {
      if let id = tile(tap.location(in: self)) { wall.open(id) }
    }

    @objc private func held(_ hold: Hold) {
      let hour = wall.hour
      let point = hold.location(in: self)
      if hold.state == .began, let id = tile(point) {
        source = id
        hour.holding = true
        UISelectionFeedbackGenerator().selectionChanged()
      }
      guard hold.state == .began || hold.state == .changed else { return hour.end() }
      if hour.holding, let source { hour.move(global(point), in: source) }
    }
  }

  final class Hold: UILongPressGestureRecognizer {
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
      if (event.allTouches?.count ?? 0) > 1 {
        state = state == .possible ? .failed : .cancelled
      } else {
        super.touchesBegan(touches, with: event)
      }
    }
  }

  func makeUIView(context: Context) -> Surface { Surface(self) }
  func updateUIView(_ view: Surface, context: Context) { view.wall = self }
}

// Outside the tiles' clips, including when a helper is barely taller than a fingertip.
struct HourClock: View {
  @Environment(WallHour.self) private var hour
  let tiles: [WallTile]

  var body: some View {
    if let pick = hour.pick, let box = hour.boxes[pick.id]?.frame,
      let tile = tiles.first(where: { $0.id == pick.id }), tile.hours.indices.contains(pick.at),
      let time = tile.hours[pick.at].time {
      GeometryReader { room in
        let wall = room.frame(in: .global)
        let y = hour.holding ? hour.fingerY : box.midY
        let above = min(box.minY + 16, y - 50)
        let below = max(box.maxY - 16, y + 50)
        Text(time).font(.caption.weight(.semibold)).monospacedDigit().lineLimit(1)
          .padding(.horizontal, 8).padding(.vertical, 4).background(.regularMaterial, in: .capsule)
          .position(x: min(max(44, box.midX - wall.minX), wall.width - 44),
                    y: (above >= wall.minY + 16 ? above : min(below, wall.maxY - 16)) - wall.minY)
      }
      .allowsHitTesting(false).accessibilityHidden(true)
    }
  }
}

private struct HourSource: ViewModifier {
  @State private var owner = UUID()
  @Environment(WallHour.self) private var hour
  @AccessibilityFocusState private var focused: Bool
  let tile: WallTile

  func body(content: Content) -> some View {
    let pick = hour.pick
    let value = pick.map { tile.hours[$0.at] }
    content
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { hour.boxes[tile.id] = (owner, $0) }
      .onDisappear {
        guard hour.boxes[tile.id]?.owner == owner else { return }
        hour.boxes[tile.id] = nil
        if hour.pick?.id == tile.id { hour.end() }
      }
      .accessibilityFocused($focused)
      .accessibilityValue(value.map { "\($0.time ?? ""), \($0.value ?? "No reading")" } ?? "")
      .accessibilityAdjustableAction { direction in
        let at = (pick?.at ?? 23) + (direction == .increment ? 1 : -1)
        hour.pick = .init(id: tile.id, at: pick == nil ? 23 : min(23, max(0, at)))
      }
      .onChange(of: focused) {
        if !focused, !hour.holding, hour.pick?.id == tile.id { hour.end() }
      }
  }
}

private struct HourValue: ViewModifier {
  @Environment(WallHour.self) private var hour
  let tile: WallTile

  func body(content: Content) -> some View {
    let at = hour.pick?.at
    content.opacity(at == nil ? 1 : 0).overlay {
      if let at {
        let value = tile.hours[at].short
        GeometryReader { room in
          Text(value ?? "—").font(.figure(min(32, room.size.width * 0.62)))
            .monospacedDigit().lineLimit(1).minimumScaleFactor(0.35).opacity(value == nil ? 0.45 : 1)
            .frame(width: room.size.width + min(16, room.size.width * 0.6), height: room.size.height)
            .position(x: room.size.width / 2, y: room.size.height / 2)
        }
      }
    }
  }
}

private struct HourTrack: ViewModifier {
  @State private var owner = UUID()
  @Environment(WallHour.self) private var hour
  let id: String

  func body(content: Content) -> some View {
    content
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { hour.tracks[id] = (owner, $0) }
      .onDisappear { if hour.tracks[id]?.owner == owner { hour.tracks[id] = nil } }
      .overlay {
        if let pick = hour.pick {
          GeometryReader { room in
            Capsule().fill(.primary).frame(width: 3)
              .position(x: room.size.width * (CGFloat(pick.at) + 0.5) / 24, y: room.size.height / 2)
          }
        }
      }
  }
}

extension View {
  @ViewBuilder func hourSource(_ tile: WallTile) -> some View {
    if tile.hours.count == 24 { modifier(HourSource(tile: tile)) } else { self }
  }
  @ViewBuilder func hourValue(_ tile: WallTile) -> some View {
    if tile.hours.count == 24 { modifier(HourValue(tile: tile)) } else { self }
  }
  @ViewBuilder func hourTrack(_ tile: WallTile) -> some View {
    if tile.hours.count == 24 { modifier(HourTrack(id: tile.id)) } else { self }
  }
}
