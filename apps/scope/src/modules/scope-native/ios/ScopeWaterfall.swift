internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI

final class ScopeWaterfall: Module {
  func definition() -> ModuleDefinition {
    ExpoUIView(WaterfallRowView.self)
    ExpoUIView(LogLineView.self)
  }
}

final class LogLineProps: UIBaseViewProps {
  @Field var message = ""
  @Field var time = ""
  @Field var level = ""
  @Field var color: Color?
}

// Only the message scrolls. Its timestamp stays aligned with the rest of the log.
struct LogLineView: ExpoSwiftUI.View {
  @ObservedObject var props: LogLineProps

  init(props: LogLineProps) {
    self.props = props
  }

  var body: some View {
    HStack(spacing: 8) {
      Text(verbatim: props.time).font(.caption).monospacedDigit().foregroundStyle(.secondary)
        .fixedSize()
      let line = Text(verbatim: props.message).font(.footnote).lineLimit(1)
        .foregroundStyle(props.color ?? .primary)
      ViewThatFits(in: .horizontal) {
        line.fixedSize()
        HStack(spacing: 4) {
          ScrollView(.horizontal) { line }
            .scrollBounceBehavior(.basedOnSize)
          Image(systemName: "arrow.left.and.right")
            .font(.caption2).foregroundStyle(.secondary)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(verbatim: "\(props.time), \(props.level), \(props.message)"))
  }
}

final class WaterfallRowProps: UIBaseViewProps {
  @Field var ticks: [String] = []
  @Field var name = ""
  @Field var value = ""
  @Field var depth = 0
  @Field var left = 0.0
  @Field var fraction = 0.0
  @Field var tint: Color?
}

// The axis and each button use identical columns. SwiftUI measures the track
// again during the fold, including when the axis has already scrolled away.
struct WaterfallRowView: ExpoSwiftUI.View {
  @ObservedObject var props: WaterfallRowProps
  @Environment(\.dynamicTypeSize) private var typeSize

  init(props: WaterfallRowProps) {
    self.props = props
  }

  private var name: some View {
    // An operation name such as `Exposures.expose` stays on one line, never hyphenated; a long one gives way in the middle, keeping its service and method ends.
    Text(verbatim: props.name)
      .font(props.ticks.isEmpty ? .footnote : .caption)
      .foregroundStyle(props.ticks.isEmpty ? (props.tint ?? Color.primary) : Color.secondary)
      .lineLimit(1)
      .truncationMode(.middle)
      .minimumScaleFactor(0.85)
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
        RoundedRectangle(cornerRadius: 2).fill(props.tint ?? .secondary)
          .frame(width: bar, height: 8)
          .position(x: min(width - bar, props.left * width) + bar / 2, y: middle)
      } else {
        ForEach(props.ticks.indices, id: \.self) { index in
          if quarters || index.isMultiple(of: 2) {
            let first = index == props.ticks.startIndex
            let last = index == props.ticks.count - 1
            let slot = width / (quarters ? 4 : 2)
            let edge = first || last
            Text(verbatim: props.ticks[index])
              .font(.caption2).monospacedDigit().foregroundStyle(.secondary)
              .lineLimit(1).minimumScaleFactor(0.7)
              .frame(width: edge ? slot / 2 : slot, alignment: first ? .leading : last ? .trailing : .center)
              .position(x: first ? slot / 4 : last ? width - slot / 4 : width * CGFloat(index) / 4, y: middle)
          }
        }
      }
    }
    .frame(height: props.ticks.isEmpty ? 20 : 16)
  }

  var body: some View {
    let value = Text(verbatim: props.value).font(.caption).monospacedDigit()
      .foregroundStyle(props.tint ?? Color.secondary).lineLimit(1).minimumScaleFactor(0.75)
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
      HStack(spacing: 8) {
        name.frame(maxWidth: .infinity, alignment: .leading)
        track.frame(maxWidth: .infinity)
        value.frame(width: 54, alignment: .trailing)
      }
      .frame(maxWidth: .infinity)
    }
  }
}
