import ExpoModulesCore
import ExpoUI
import SwiftUI

final class PaneRowProps: UIBaseViewProps {
  @Field var gap: Double = 12
  @Field var marked = false
}

extension EnvironmentValues {
  // The column is narrower than the folded screen, such as the list beside
  // a detail, so a row's value would cut its name short.
  @Entry var paneNarrow = false
}

// A row's mark, its name over its line, and its value. In a narrow column the
// value moves under the text so a name keeps the width it has folded; every
// row of that list moves alike, so comparable rows keep one height.
struct PaneRowView: ExpoSwiftUI.View {
  @ObservedObject var props: PaneRowProps
  @Environment(\.paneNarrow) private var narrow

  init(props: PaneRowProps) {
    self.props = props
  }

  var body: some View {
    let parts = (props.children ?? []).map { child -> AnyView in
      let view: any View = child.childView
      return AnyView(view)
    }
    let mark = props.marked ? parts.first : nil
    let rest = Array(parts.dropFirst(props.marked ? 1 : 0))
    if narrow {
      HStack(spacing: props.gap) {
        mark
        VStack(alignment: .leading, spacing: 4) {
          rest.first
          if rest.count > 1 { rest[1] }
        }
        Spacer(minLength: 0)
      }
    } else {
      LabeledContent {
        if rest.count > 1 { rest[1] }
      } label: {
        HStack(spacing: props.gap) {
          mark
          rest.first
        }
      }
    }
  }
}
