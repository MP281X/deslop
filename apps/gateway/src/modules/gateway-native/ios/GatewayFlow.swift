internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI

final class GatewayFlow: Module {
  func definition() -> ModuleDefinition {
    ExpoUIView(SpendFlowView.self)
  }
}

struct SpendNode: Record {
  @Field var id = ""
  @Field var title = ""
  @Field var value = ""
  @Field var mark = ""
  @Field var path = ""
}

struct SpendRibbon: Record {
  @Field var start = 0.0
  @Field var end = 0.0
  @Field var width = 0.0
  @Field var color: Color?
  @Field var active = true
}

final class SpendFlowProps: UIBaseViewProps {
  @Field var apps: [SpendNode] = []
  @Field var models: [SpendNode] = []
  @Field var targets: [SpendNode] = []
  @Field var left: [SpendRibbon] = []
  @Field var right: [SpendRibbon] = []
  @Field var selected = ""
  @Field var writable = false
  var onPick = EventDispatcher()
}

struct SpendFlowView: ExpoSwiftUI.View {
  @ObservedObject var props: SpendFlowProps
  @Environment(\.openURL) private var openURL

  init(props: SpendFlowProps) {
    self.props = props
  }

  private func ribbons(_ links: [SpendRibbon]) -> some View {
    Canvas { context, size in
      let w = size.width
      for link in links {
        let start = size.height * link.start
        let end = size.height * link.end
        let height = max(1, size.height * link.width)
        let ink = link.color ?? .secondary
        var band = Path()
        band.move(to: CGPoint(x: 0, y: start))
        band.addCurve(to: CGPoint(x: w, y: end), control1: CGPoint(x: w / 2, y: start), control2: CGPoint(x: w / 2, y: end))
        band.addLine(to: CGPoint(x: w, y: end + height))
        band.addCurve(to: CGPoint(x: 0, y: start + height), control1: CGPoint(x: w / 2, y: end + height), control2: CGPoint(x: w / 2, y: start + height))
        band.closeSubpath()
        context.opacity = link.active ? 1 : 0.16
        context.fill(band, with: .color(ink.opacity(0.42)))
        for (x, y) in [(0.0, start), (w - 3, end)] {
          context.fill(Path(CGRect(x: x, y: y, width: 3, height: height)), with: .color(ink))
        }
      }
    }
    .accessibilityHidden(true)
  }

  private func column(_ title: String, _ nodes: [SpendNode], key: Bool = false) -> some View {
    VStack(spacing: 0) {
      Text(verbatim: title).font(.caption).foregroundStyle(.secondary).frame(height: 22)
      ForEach(nodes, id: \.id) { node in
        let selected = !props.selected.isEmpty && node.id == props.selected && !key && node.path.isEmpty
        Button {
          if !node.path.isEmpty, let url = URL(string: "scope://" + node.path) {
            openURL(url)
          } else {
            props.onPick([key ? "provider" : "model": node.id])
          }
        } label: {
          VStack(spacing: 2) {
            if let encoded = node.mark.split(separator: ",").last,
               let data = Data(base64Encoded: String(encoded)), let icon = UIImage(data: data) {
              Image(uiImage: icon).resizable().frame(width: 16, height: 16).clipShape(RoundedRectangle(cornerRadius: 4))
            }
            Text(verbatim: node.title).font(.caption.weight(.medium)).lineLimit(2).minimumScaleFactor(0.78)
            Text(verbatim: node.value).font(.caption2).monospacedDigit().foregroundStyle(.secondary).lineLimit(1)
          }
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(selected ? Color.secondary.opacity(0.14) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(node.id.isEmpty || (key && !props.writable))
        .accessibilityHint(key ? "Manage your key" : node.path.isEmpty ? "Highlight model" : "Open traces in Scope")
        .accessibilityAddTraits(selected ? .isSelected : [])
      }
      if nodes.isEmpty { Spacer(minLength: 0) }
    }
  }

  var body: some View {
    GeometryReader { proxy in
      let w = proxy.size.width
      let wide = w >= 520
      HStack(spacing: 0) {
        column("App", props.apps).frame(width: w * (wide ? 0.17 : 0.21))
        ribbons(props.left).padding(.top, 22).frame(width: w * (wide ? 0.18 : 0.11))
        column("Model", props.models).frame(width: w * (wide ? 0.26 : 0.31))
        ribbons(props.right).padding(.top, 22).frame(width: w * (wide ? 0.18 : 0.11))
        column("Key provider", props.targets, key: true).frame(width: w * (wide ? 0.21 : 0.26))
      }
    }
    .frame(height: 22 + CGFloat(max(props.apps.count, props.models.count, props.targets.count)) * 76)
  }
}
