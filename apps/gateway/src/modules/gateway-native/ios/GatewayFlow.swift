import Charts
internal import DeslopComponents
internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI

final class GatewayFlow: Module {
  func definition() -> ModuleDefinition {
    ExpoUIView(SpendView.self)
  }
}

// Everything the spend shows, decoded from the one value the screen sends.
struct SpendPage: Decodable, Equatable {
  // One app's spend, slot by slot.
  struct Bar: Decodable, Equatable, Identifiable {
    let color: String
    let id: String
    let slots: [Double]
  }

  struct Tick: Decodable, Equatable, Identifiable {
    let at: Int
    let label: String
    var id: Int { at }
  }

  struct Node: Decodable, Equatable, Identifiable {
    let id: String
    let mark: ItemMark?
    let path: String
    // Its part of the whole spend, from 0 to 1.
    let share: Double
    let title: String
    let tone: String?
    let value: String
  }

  struct Link: Decodable, Equatable {
    let active: Bool
    // Whose spend it is, in that app's ink all the way.
    let app: String
    let color: String
    let from: String
    let share: Double
    let to: String
  }

  let apps: [Node]
  let bars: [Bar]
  let keys: [Node]
  let left: [Link]
  let models: [Node]
  // Another person's spend, or another span's, is on its way.
  let pending: Bool
  // What each slot holds, such as `9 Dec` and `$3.28`.
  let readouts: [Tick]
  let right: [Link]
  let selected: String
  let spoken: String
  let ticks: [Tick]
  // Whether the keys are the reader's own to manage; on another person's page they only name what was charged.
  let writable: Bool
}

final class SpendProps: UIBaseViewProps {
  @Field var page = ""
  @Field var error = ""
  var onPick = EventDispatcher()
}

// What was spent over the span, a bar for each slot in its apps' inks, over how it went from the apps through the models to the keys that paid.
struct SpendView: ExpoSwiftUI.View {
  @ObservedObject var props: SpendProps
  @State private var page: SpendPage?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  init(props: SpendProps) {
    self.props = props
  }

  var body: some View {
    VStack(spacing: 20) {
      if let page {
        if !page.bars.isEmpty { SpendBars(page: page) }
        SpendFlow(page: page, inks: AppInks(accent: .primary, error: Color(token: props.error) ?? .red)) { field, id in
          props.onPick([field: id])
        }
      }
    }
    .padding(.top, 8)
    // Three columns of names share the width, so past this size words would only break or cover one another; the total above grows on.
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    .opacity(page?.pending == true ? 0.5 : 1)
    .onChange(of: props.page, initial: true) { _, source in
      guard let next = try? JSONDecoder().decode(SpendPage.self, from: Data(source.utf8)) else { return }
      withAnimation(page == nil || reduceMotion ? nil : .snappy) { page = next }
    }
  }
}

private struct SpendBars: View {
  let page: SpendPage
  @State private var held: Double?
  @Environment(\.horizontalSizeClass) private var width

  private struct Piece: Identifiable {
    let color: Color
    let from: Double
    let id: String
    let slot: Int
    let to: Double
  }

  private var slots: Int { page.bars.map(\.slots.count).max() ?? 0 }

  // Each slot's apps stand on one another, the costliest app at the foot.
  private var pieces: [Piece] {
    var tops = [Double](repeating: 0, count: slots)
    var pieces: [Piece] = []
    for bar in page.bars {
      let color = Color(token: bar.color) ?? .gray
      for (slot, value) in bar.slots.enumerated() where value > 0 {
        pieces.append(Piece(color: color, from: tops[slot], id: "\(bar.id) \(slot)", slot: slot, to: tops[slot] + value))
        tops[slot] += value
      }
    }
    return pieces
  }

  private var readout: SpendPage.Tick? {
    guard let held else { return nil }
    return page.readouts.first { $0.at == Int(held.rounded(.down)) }
  }

  var body: some View {
    Chart {
      ForEach(pieces) { piece in
        RectangleMark(
          xStart: .value("Slot", Double(piece.slot) + 0.15), xEnd: .value("Slot", Double(piece.slot) + 0.85),
          yStart: .value("Dollars", piece.from), yEnd: .value("Dollars", piece.to)
        )
        .foregroundStyle(piece.color)
        .cornerRadius(1)
        // The chart is read as one sentence, not bar by bar.
        .accessibilityHidden(true)
      }
      if let readout {
        RuleMark(x: .value("Slot", Double(readout.at) + 0.5))
          .foregroundStyle(.secondary)
          .accessibilityHidden(true)
          .annotation(position: .top, spacing: 2, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
            Text(verbatim: readout.label).font(.caption.weight(.medium)).monospacedDigit()
          }
      }
    }
    .chartXScale(domain: 0...Double(max(slots, 1)))
    .chartXSelection(value: $held)
    .chartXAxis {
      AxisMarks(values: page.ticks.map { Double($0.at) }) { value in
        AxisValueLabel(anchor: .topLeading) { Text(verbatim: page.ticks[value.index].label) }
      }
    }
    .chartYAxis {
      AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { value in
        AxisGridLine()
        AxisValueLabel { Text(verbatim: Self.dollars(value.as(Double.self) ?? 0)) }
      }
    }
    .frame(height: width == .regular ? 120 : 92)
    .sensoryFeedback(.selection, trigger: readout?.at) { $1 != nil }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(page.spoken)
  }

  // A tick is a round number, so it is written whole: `$4`, `$0.05`.
  private static func dollars(_ value: Double) -> String {
    "$" + value.formatted(.number.locale(Locale(identifier: "en_US")).precision(.fractionLength(0...4)))
  }
}

private struct SpendFlow: View {
  let page: SpendPage
  let inks: AppInks
  let pick: (String, String) -> Void
  @Environment(\.horizontalSizeClass) private var width
  @Environment(\.openURL) private var openURL

  // How tall a name of two lines with its mark and figure stands.
  @ScaledMetric(relativeTo: .caption) private var label: CGFloat = 80
  // Half the width a column's names take.
  private static let half: CGFloat = 40

  private var rows: Int { max(page.apps.count, page.models.count, page.keys.count) }
  private var isEmpty: Bool { page.apps.isEmpty && page.models.isEmpty }

  var body: some View {
    if isEmpty {
      // With nothing spent there is no flow to draw, only the keys.
      HStack(spacing: 0) {
        ForEach(page.keys) { node in button(node, key: true).frame(maxWidth: .infinity) }
      }
      .padding(.vertical, 8)
    } else {
      GeometryReader { bounds in drawing(bounds.size) }
        .frame(height: max(width == .regular ? 320 : 268, CGFloat(rows) * (label + 8)))
    }
  }

  private func drawing(_ size: CGSize) -> some View {
    let columns = [page.apps, page.models, page.keys]
    let scale = columns.map { self.scale($0, height: size.height) }.min() ?? 0
    let centers = columns.map { self.centers($0, height: size.height, scale: scale) }
    let xs = [size.width * 0.1, size.width * 0.5, size.width * 0.89]
    return ZStack {
      ribbons(page.left, from: page.apps, to: page.models, starts: centers[0], ends: centers[1], scale: scale, x: (xs[0] + Self.half - 6, xs[1] - Self.half))
      ribbons(page.right, from: page.models, to: page.keys, starts: centers[1], ends: centers[2], scale: scale, x: (xs[1] + Self.half, xs[2] - Self.half + 4))
      ForEach(Array(columns.enumerated()), id: \.offset) { at, nodes in
        ForEach(nodes) { node in
          button(node, key: at == 2).frame(width: Self.half * 2).position(x: xs[at], y: centers[at][node.id] ?? 0)
        }
      }
    }
  }

  // The most points a whole spend can take in a column that also keeps every name whole.
  private func scale(_ nodes: [SpendPage.Node], height: CGFloat) -> CGFloat {
    var large = nodes.map { CGFloat($0.share) }.filter { $0 > 0 }.sorted()
    var room = height * 0.98 - CGFloat(nodes.count - large.count) * label
    var scale = height * 0.56
    while let least = large.first {
      scale = min(height * 0.56, room / large.reduce(0, +))
      if least * scale >= label { break }
      large.removeFirst()
      room -= label
    }
    return max(scale, 0)
  }

  private func centers(_ nodes: [SpendPage.Node], height: CGFloat, scale: CGFloat) -> [String: CGFloat] {
    let heights = nodes.map { max(CGFloat($0.share) * scale, label) }
    let gap = max(height - heights.reduce(0, +), 0) / CGFloat(max(nodes.count, 1))
    var top = gap / 2
    return Dictionary(
      zip(nodes, heights).map { node, tall in
        defer { top += tall + gap }
        return (node.id, top + tall / 2)
      }, uniquingKeysWith: { first, _ in first })
  }

  // Each ribbon leaves and arrives in the order of the column it goes to, so none cross at a name.
  private func ribbons(
    _ links: [SpendPage.Link], from: [SpendPage.Node], to: [SpendPage.Node], starts: [String: CGFloat], ends: [String: CGFloat],
    scale: CGFloat, x: (CGFloat, CGFloat)
  ) -> some View {
    func tops(_ nodes: [SpendPage.Node], _ centers: [String: CGFloat]) -> [String: CGFloat] {
      Dictionary(nodes.map { ($0.id, (centers[$0.id] ?? 0) - CGFloat($0.share) * scale / 2) }, uniquingKeysWith: { first, _ in first })
    }
    var leaving = tops(from, starts)
    var arriving = tops(to, ends)
    let bands = links.map { link in
      let tall = CGFloat(link.share) * scale
      defer {
        leaving[link.from, default: 0] += tall
        arriving[link.to, default: 0] += tall
      }
      return (link: link, band: Ribbon(start: leaving[link.from] ?? 0, end: arriving[link.to] ?? 0, tall: max(tall, 1.5), x: x))
    }
    return ForEach(Array(bands.enumerated()), id: \.element.link.id) { _, item in
      item.band.fill((Color(token: item.link.color) ?? .gray).opacity(item.link.active ? 0.6 : 0.16))
    }
    .accessibilityHidden(true)
  }

  // A name with nothing behind it is words alone, never a faded button.
  @ViewBuilder
  private func button(_ node: SpendPage.Node, key: Bool) -> some View {
    let selected = !key && node.path.isEmpty && !page.selected.isEmpty && node.id == page.selected
    if node.id.isEmpty {
      name(node).accessibilityElement(children: .combine)
    } else {
      Button {
        if let url = URL(string: "scope://" + node.path), !node.path.isEmpty { openURL(url) } else { pick(key ? "provider" : "model", node.id) }
      } label: {
        name(node)
          .background(selected ? AnyShapeStyle(.quaternary) : AnyShapeStyle(.clear), in: .rect(cornerRadius: 10))
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .disabled(key && !page.writable)
      .accessibilityHint(key ? "Manage your key" : node.path.isEmpty ? "Highlight model" : "Open traces in Scope")
      .accessibilityAddTraits(selected ? .isSelected : [])
    }
  }

  private func name(_ node: SpendPage.Node) -> some View {
    VStack(spacing: 2) {
      if let mark = node.mark { ItemMarkView(mark: mark, size: 26) }
      // One word shrinks a little before it would break.
      Text(verbatim: node.title).font(.caption.weight(.medium)).lineLimit(node.title.contains { $0 == " " || $0 == "-" } ? 2 : 1).minimumScaleFactor(0.75).multilineTextAlignment(.center)
      Text(verbatim: node.value).font(.caption2).monospacedDigit().foregroundStyle(inks.style(node.tone, else: .secondary)).lineLimit(1)
        .contentTransition(.numericText())
    }
    .padding(.vertical, 2)
    .frame(minWidth: 44, maxWidth: .infinity, minHeight: 44)
  }
}

extension SpendPage.Link: Identifiable {
  var id: String { "\(from)\t\(to)\t\(app)" }
}

// A band from one name to the next, moving with its figures.
private struct Ribbon: Shape {
  var start: CGFloat
  var end: CGFloat
  var tall: CGFloat
  let x: (CGFloat, CGFloat)

  var animatableData: AnimatablePair<AnimatablePair<CGFloat, CGFloat>, CGFloat> {
    get { AnimatablePair(AnimatablePair(start, end), tall) }
    set {
      start = newValue.first.first
      end = newValue.first.second
      tall = newValue.second
    }
  }

  func path(in _: CGRect) -> Path {
    let middle = (x.0 + x.1) / 2
    var band = Path()
    band.move(to: CGPoint(x: x.0, y: start))
    band.addCurve(to: CGPoint(x: x.1, y: end), control1: CGPoint(x: middle, y: start), control2: CGPoint(x: middle, y: end))
    band.addLine(to: CGPoint(x: x.1, y: end + tall))
    band.addCurve(to: CGPoint(x: x.0, y: start + tall), control1: CGPoint(x: middle, y: end + tall), control2: CGPoint(x: middle, y: start + tall))
    band.closeSubpath()
    return band
  }
}
