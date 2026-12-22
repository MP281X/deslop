import ExpoModulesCore
import SwiftUI

// A short list fits its rows. Until it has measured them, the sheet stands at medium.
struct FittedSheet: ViewModifier, Record {
  @State private var height: CGFloat = 0

  func body(content: Content) -> some View {
    content
      .onScrollGeometryChange(for: CGFloat.self) { geometry in
        geometry.contentSize.height + geometry.contentInsets.top + geometry.contentInsets.bottom
      } action: { _, next in
        height = next.rounded(.up)
      }
      .presentationDetents([height > 0 ? .height(height) : .medium])
  }
}

internal enum WriteFeedback: String, Enumerable {
  case success
  case error
}

// One haptic as a write completes: the system's success or error, played each time `count` changes.
struct WriteHaptic: ViewModifier, Record {
  @Field var count: Int = 0
  @Field var feedback: WriteFeedback = .success

  func body(content: Content) -> some View {
    content.sensoryFeedback(trigger: count) { _, _ in
      feedback == .success ? .success : .error
    }
  }
}

// A list plain and edge to edge, or Apple's inset groups, close together.
struct PaneList: ViewModifier, Record {
  @Field var grouped = false

  @ViewBuilder
  func body(content: Content) -> some View {
    if grouped {
      content.listStyle(.insetGrouped).listSectionSpacing(.compact)
    } else {
      content.listStyle(.plain)
    }
  }
}
