import ExpoModulesCore
import ExpoUI
import SwiftUI

// Set the minimum on the list. SwiftUI ignores it on the meter alone.
struct MeterRows: ViewModifier {
  func body(content: Content) -> some View {
    content.environment(\.defaultMinListRowHeight, 32)
  }
}

// ProgressView's minimum fill hides the difference between small readings in a narrow column.
struct MeterTrack: ViewModifier {
  private struct Track: ProgressViewStyle {
    @Environment(\.displayScale) private var scale

    func makeBody(configuration: Configuration) -> some View {
      let fraction = configuration.fractionCompleted ?? 0
      Capsule().fill(.quaternary)
        .frame(height: 4)
        .overlay(alignment: .leading) {
          if fraction > 0 {
            GeometryReader { bounds in
              Capsule().fill(.tint)
                .frame(width: max(1 / scale, bounds.size.width * fraction))
            }
          }
        }
    }
  }

  func body(content: Content) -> some View {
    content.progressViewStyle(Track())
  }
}
