internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI

final class ScopeWaterfall: Module {
  func definition() -> ModuleDefinition {
    ExpoUIView(WaterfallRowView.self)
  }
}

final class WaterfallRowProps: UIBaseViewProps {
  @Field var ticks: [String] = []
  @Field var name = ""
  @Field var value = ""
  @Field var depth = 0
  @Field var left = 0.0
  @Field var fraction = 0.0
  @Field var state = ""
}

// The axis and each button use identical columns. SwiftUI measures the track
// again during the fold, including when the axis has already scrolled away.
struct WaterfallRowView: ExpoSwiftUI.View {
  @ObservedObject var props: WaterfallRowProps
  @Environment(\.dynamicTypeSize) private var typeSize

  init(props: WaterfallRowProps) {
    self.props = props
  }

  private var tint: Color {
    switch props.state {
    case "failed": .red
    case "denied": .orange
    default:
      // A healthy span is drawn in the label inks: colour belongs to the failed and denied ones.
      props.depth == 0 ? Color.primary : Color.secondary
    }
  }

  private var name: some View {
    HStack(spacing: 6) {
      if props.ticks.isEmpty {
        RoundedRectangle(cornerRadius: 2).fill(tint).frame(width: 7, height: 7)
      }
      // An operation name such as `Exposures.expose` stays on one line, never hyphenated; a long one gives way in the middle, keeping its service and method ends.
      Text(verbatim: props.name)
        .font(props.ticks.isEmpty ? .footnote : .caption)
        .foregroundStyle(props.ticks.isEmpty ? Color.primary : Color.secondary)
        .lineLimit(1)
        .truncationMode(.middle)
        .minimumScaleFactor(0.85)
    }
    .padding(.leading, CGFloat(props.depth) * 8)
  }

  private var track: some View {
    GeometryReader { proxy in
      let width = proxy.size.width
      let middle = proxy.size.height / 2
      let quarters = width >= 176
      if props.ticks.isEmpty {
        let bar = min(width, max(2, width * props.fraction))
        ForEach(0..<5, id: \.self) { index in
          if quarters || index.isMultiple(of: 2) {
            Rectangle().fill(.secondary.opacity(0.18)).frame(width: 1)
              .position(x: width * CGFloat(index) / 4, y: middle)
          }
        }
        RoundedRectangle(cornerRadius: 2).fill(tint)
          .frame(width: bar, height: 8)
          .position(x: min(width - bar, props.left * width) + bar / 2, y: middle)
      } else {
        ForEach(props.ticks.indices, id: \.self) { index in
          if quarters || index.isMultiple(of: 2) {
            Text(verbatim: props.ticks[index])
              .font(.caption2).monospacedDigit().foregroundStyle(.secondary)
              .lineLimit(1).minimumScaleFactor(0.7)
              .frame(width: width / (quarters ? 4 : 2))
              .position(x: width * CGFloat(index) / 4, y: middle)
          }
        }
      }
    }
    .frame(height: props.ticks.isEmpty ? 44 : 24)
  }

  var body: some View {
    let value = Text(verbatim: props.value).font(.caption).monospacedDigit()
      .foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.75)
    if typeSize >= .xxLarge {
      VStack(spacing: 2) {
        HStack {
          name
          Spacer()
          value
        }
        track.padding(.horizontal, 20)
      }
    } else {
      HStack(spacing: 12) {
        name.frame(width: 122, alignment: .leading)
        track
        value.frame(width: 54, alignment: .trailing)
      }
      .frame(maxWidth: .infinity)
    }
  }
}
