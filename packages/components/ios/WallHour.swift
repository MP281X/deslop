import SwiftUI
import UIKit

// Only the readouts and cursors observe movement, not the wall layout or its charts.
@MainActor @Observable
final class WallHour {
  struct Pick: Equatable {
    let id: String
    let at: Int
    let above: Bool
  }

  @ObservationIgnored var boxes: [String: CGRect] = [:]
  @ObservationIgnored var tracks: [String: CGRect] = [:]
  var pick: Pick?
  var holding = false

  func end() {
    pick = nil
    holding = false
  }

  func move(_ point: CGPoint, in id: String) {
    guard let box = boxes[id] else { return end() }
    let track = tracks[id] ?? box
    let at = Int((point.x - track.minX) * 24 / max(1, track.width))
    let next = Pick(id: id, at: min(23, max(0, at)), above: point.y > box.midY)
    if pick != next { pick = next }
  }
}

// One recognizer across the wall so even a second touch on a different tile ends the hold.
struct WallHold: UIGestureRecognizerRepresentable {
  let hour: WallHour

  final class Hold: UILongPressGestureRecognizer {
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
      if (event.allTouches?.count ?? 0) > 1 {
        state = state == .possible ? .failed : .cancelled
      } else {
        super.touchesBegan(touches, with: event)
      }
    }
  }

  final class Coordinator: NSObject, UIGestureRecognizerDelegate {
    let converter: CoordinateSpaceConverter
    let hour: WallHour
    var source: String?

    init(_ converter: CoordinateSpaceConverter, _ hour: WallHour) {
      self.converter = converter
      self.hour = hour
    }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
      let point = converter.location(in: .global)
      source = hour.boxes.first { $0.value.contains(point) }?.key
      return source != nil
    }
  }

  func makeCoordinator(converter: CoordinateSpaceConverter) -> Coordinator { Coordinator(converter, hour) }

  func makeUIGestureRecognizer(context: Context) -> Hold {
    let hold = Hold()
    hold.minimumPressDuration = 0.22
    hold.delegate = context.coordinator
    return hold
  }

  func handleUIGestureRecognizerAction(_ hold: Hold, context: Context) {
    if hold.state == .began {
      hour.holding = true
      UISelectionFeedbackGenerator().selectionChanged()
    }
    guard hold.state == .began || hold.state == .changed else { return hour.end() }
    if hour.holding, let id = context.coordinator.source {
      hour.move(context.converter.location(in: .global), in: id)
    }
  }
}

private struct HourSource: ViewModifier {
  @Environment(WallHour.self) private var hour
  @AccessibilityFocusState private var focused: Bool
  let tile: WallTile

  func body(content: Content) -> some View {
    let pick = hour.pick
    let value = pick.map { tile.hours[$0.at] }
    content
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { hour.boxes[tile.id] = $0 }
      .onDisappear {
        hour.boxes[tile.id] = nil
        if hour.pick?.id == tile.id { hour.end() }
      }
      .overlay {
        if let pick, pick.id == tile.id, let time = value?.time {
          Text(time).font(.caption2.weight(.semibold)).monospacedDigit()
            .padding(.horizontal, 6).padding(.vertical, 2).background(.regularMaterial, in: .capsule)
            .frame(maxHeight: .infinity, alignment: pick.above ? .top : .bottom).padding(.vertical, 2)
            .allowsHitTesting(false).accessibilityHidden(true)
        }
      }
      .accessibilityFocused($focused)
      .accessibilityValue(value.map { "\($0.time ?? ""), \($0.value ?? "No reading")" } ?? "")
      .accessibilityAdjustableAction { direction in
        let at = (pick?.at ?? 23) + (direction == .increment ? 1 : -1)
        hour.pick = .init(id: tile.id, at: pick == nil ? 23 : min(23, max(0, at)), above: true)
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
            .frame(width: room.size.width * 1.65, height: room.size.height)
            .position(x: room.size.width / 2, y: room.size.height / 2)
        }
      }
    }
  }
}

private struct HourTrack: ViewModifier {
  @Environment(WallHour.self) private var hour
  let id: String

  func body(content: Content) -> some View {
    content
      .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { hour.tracks[id] = $0 }
      .onDisappear { hour.tracks[id] = nil }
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
