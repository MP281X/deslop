import ExpoModulesCore
import ExpoUI
import SwiftUI

// One tile of a wall, as `native/wall.ts` sends it.
struct WallTile: Decodable, Equatable, Identifiable {
  enum Health: String, Decodable {
    case broken, fine, odd

    // Nothing of its own while all is fine.
    var tone: Color? {
      switch self {
      case .broken: Color(light: "#e5252a", dark: "#ff453a")
      case .odd: Color(light: "#b45f00", dark: "#ffb52e")
      case .fine: nil
      }
    }
  }

  struct Hour: Decodable, Equatable {
    let health: Health
    // Nothing happened in it.
    let none: Bool
    // From a dot, at 0, to the whole height, at 1.
    let reach: Double
  }

  struct Action: Decodable, Equatable {
    let id: String
    let label: String
  }

  struct Fact: Decodable, Equatable {
    let label: String
    let value: String
  }

  // Its picture, whose own pixels show when it is an app's, or a symbol in its ink.
  struct Icon: Decodable, Equatable {
    let pixel: Bool?
    let source: String?
    let symbol: String?
    let tint: String?
  }

  let action: Action?
  let cause: String?
  let color: String?
  let facts: [Fact]
  let figure: String
  let health: Health
  let hours: [Hour]
  let icon: Icon
  let id: String
  let name: String
  let spoken: String
  let words: String

  var tone: Color { health.tone ?? .primary }
}

// Where the tiles lie, worked out by the shared description: how many columns, the piece the first one takes and how many columns the last one runs over.
struct WallPlan: Decodable, Equatable {
  struct Lead: Decodable, Equatable {
    let across: Int
    let down: Int
  }

  let columns: Int
  let last: Int
  let lead: Lead

  static let none = WallPlan(columns: 2, last: 1, lead: Lead(across: 1, down: 1))
}

final class WallProps: UIBaseViewProps {
  @Field var accent = ""
  @Field var ink = ""
  @Field var narrow = ""
  @Field var notice = ""
  @Field var opened = ""
  @Field var running = false
  @Field var tiles = ""
  @Field var wide = ""
  var onAct = EventDispatcher()
  var onChoose = EventDispatcher()
  var onRetry = EventDispatcher()
}

// A screen's wall of tiles, each an icon over its last 24 hours. What needs a look leads at the size its trouble asks for. A tile opens in the system's half sheet, or in place where the open Duo has room for both.
struct WallView: ExpoSwiftUI.View {
  @ObservedObject var props: WallProps
  @Environment(\.pagePose) private var pose
  @Environment(\.accessibilityReduceMotion) private var still
  @State private var tiles: [WallTile] = []
  @State private var plans = (narrow: WallPlan.none, wide: WallPlan.none)
  @State private var opened = ""
  @State private var unfolded = false
  // The tile last tapped, which keeps its view to grow from its place and shrink back to it.
  @State private var tapped = ""

  init(props: WallProps) {
    self.props = props
  }

  private var wide: Bool { pose?.wide == true }
  private var plan: WallPlan { wide ? plans.wide : plans.narrow }
  private var beside: String { wide ? opened : "" }

  // The opened tile stands first where it opens in place.
  private var drawn: [WallTile] {
    guard let first = tiles.first(where: { $0.id == beside }) else { return tiles }
    return [first] + tiles.filter { $0.id != beside }
  }

  // The leading and the tapped tile keep their view, and so does one that keeps its size and place; any other dissolves to its new place, so none ever slides over another.
  private let dissolve = AnyTransition.opacity.animation(.easeInOut(duration: 0.2))

  // Unfolding takes the sheet away but keeps its tile open, now in place. The sheet says it is gone half a second later, through the binding it was shown with, so only state knows the pose by then.
  private var sheet: Binding<WallTile?> {
    Binding(get: { wide ? nil : tiles.first { $0.id == opened } }, set: { if $0 == nil, !unfolded { close() } })
  }

  private var tileList: some View {
    let place = "\(plan.columns) \(plan.lead.across)x\(plan.lead.down)"
    return WallLayout(plan: plan) {
      ForEach(Array(drawn.enumerated()), id: \.element.id) { at, tile in
        let leads = at == 0 && plan.lead != WallPlan.none.lead
        let stays = leads || tile.id == tapped
        tileView(tile, leads: leads)
          .id(stays ? tile.id : "\(tile.id) \(place) \(at)")
          .zIndex(tile.id == tapped ? 2 : leads ? 1 : 0)
          .transition(dissolve)
      }
    }
    .padding(.horizontal, 10)
    .padding(.vertical, 12)
  }

  // What the hand feels as the wall turns to trouble or comes back from it.
  private func feel(_ before: WallTile.Health?, _ now: WallTile.Health?) -> SensoryFeedback? {
    guard let before, let now, before != now else { return nil }
    switch now {
    case .broken: return .error
    case .odd: return .warning
    case .fine: return .success
    }
  }

  private var page: some View {
    VStack(spacing: 0) {
      if !props.notice.isEmpty {
        Button { props.onRetry([:]) } label: {
          Label(props.notice, systemImage: "arrow.clockwise").font(.footnote.weight(.medium)).frame(maxWidth: .infinity, minHeight: 44)
        }
        .tint(.secondary)
      }
      tileList
    }
    // The camera and the clock stand beside the wall, so it takes the whole height.
    .ignoresSafeArea(edges: .vertical)
    .background(Color(uiColor: .systemGroupedBackground))
  }

  var body: some View {
    page.sheet(item: sheet) { tile in
      OpenedTile(tile: tile, props: props, close: nil)
        // Half a screen never reaches the clock's side strip.
        .ignoresSafeArea(.container, edges: .horizontal)
        .presentationDetents([.medium])
        // Solid, or red would stand on the red tile behind the glass.
        .presentationBackground(Color(uiColor: .secondarySystemGroupedBackground))
        .presentationDragIndicator(.visible)
    }
    .sensoryFeedback(.impact, trigger: opened) { _, now in !now.isEmpty }
    .sensoryFeedback(trigger: tiles.first?.health, feel)
    .onChange(of: wide, initial: true) { unfolded = wide }
    .onChange(of: props.tiles, initial: true) { read() }
    .onChange(of: props.narrow) { read() }
    .onChange(of: props.wide) { read() }
    .onChange(of: props.opened) { read() }
  }

  // One ground under both, so it grows and changes colour while what stands on it goes and comes.
  private func tileView(_ tile: WallTile, leads: Bool) -> some View {
    let open = tile.id == beside
    return ZStack {
      if open {
        OpenedTile(tile: tile, props: props, close: close).transition(dissolve)
      } else {
        Button {
          // It only takes another identity, so nothing may show.
          var unseen = Transaction()
          unseen.disablesAnimations = true
          withTransaction(unseen) { tapped = tile.id }
          props.onChoose(["selection": [tile.id]])
        } label: { TileFace(tile: tile, leads: leads && beside.isEmpty) }
          .buttonStyle(TilePress())
          .accessibilityLabel(tile.spoken)
          .transition(dissolve)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    // What comes travels with its tile instead of waiting at its end.
    .geometryGroup()
    .background(tile.health == .broken && !open ? tile.tone : Color(uiColor: .secondarySystemGroupedBackground))
    .clipShape(.rect(cornerRadius: open ? 32 : leads ? 26 : 20, style: .continuous))
  }

  // Everything the wall is comes in one step, so its tiles and their places move together.
  private func read() {
    let next: (tiles: [WallTile]?, narrow: WallPlan?, wide: WallPlan?) = (decoded(props.tiles), decoded(props.narrow), decoded(props.wide))
    let first = tiles.isEmpty
    withAnimation(first ? nil : still ? .easeOut(duration: 0.2) : .spring(duration: 0.55, bounce: 0.12)) {
      tiles = next.tiles ?? tiles
      plans = (narrow: next.narrow ?? plans.narrow, wide: next.wide ?? plans.wide)
      opened = props.opened
    }
  }

  private func close() { props.onChoose(["selection": [String]()]) }

  private func decoded<Value: Decodable>(_ text: String) -> Value? {
    try? JSONDecoder().decode(Value.self, from: Data(text.utf8))
  }
}

// The tiles fill the screen whatever its size: the lead takes its piece at the start, the rest the free cells after it, and the last one what is left.
private struct WallLayout: Layout {
  let plan: WallPlan
  private let gap: CGFloat = 8

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    proposal.replacingUnspecifiedDimensions()
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let filled = plan.lead.across * plan.lead.down + subviews.count - 1
    let rows = max(1, (filled + plan.columns - 1) / plan.columns)
    let cell = CGSize(
      width: (bounds.width - gap * CGFloat(plan.columns - 1)) / CGFloat(plan.columns),
      height: (bounds.height - gap * CGFloat(rows - 1)) / CGFloat(rows))
    let free = (0..<rows * plan.columns).map { (column: $0 % plan.columns, row: $0 / plan.columns) }
      .filter { $0.column >= plan.lead.across || $0.row >= plan.lead.down }
    for (at, view) in subviews.enumerated() {
      let leads = at == 0
      guard leads || at - 1 < free.count else { continue }
      let (column, row) = leads ? (0, 0) : free[at - 1]
      let across = leads ? plan.lead.across : at == subviews.count - 1 ? plan.last : 1
      let down = leads ? plan.lead.down : 1
      view.place(
        at: CGPoint(x: bounds.minX + CGFloat(column) * (cell.width + gap), y: bounds.minY + CGFloat(row) * (cell.height + gap)),
        proposal: ProposedViewSize(
          width: cell.width * CGFloat(across) + gap * CGFloat(across - 1),
          height: cell.height * CGFloat(down) + gap * CGFloat(down - 1)))
    }
  }
}

// A tile under the finger, on a wall or in a list of them.
struct TilePress: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .scaleEffect(configuration.isPressed ? 0.965 : 1)
      .animation(.spring(duration: 0.25, bounce: 0.3), value: configuration.isPressed)
  }
}

// A tile on the wall: its icon over its 24 hours, and its number between them once it needs a look.
private struct TileFace: View {
  let tile: WallTile
  let leads: Bool

  var body: some View {
    GeometryReader { room in
      let size = room.size
      let red = tile.health == .broken
      let side = min(size.width * (leads ? 0.24 : 0.38), size.height * (leads ? 0.24 : tile.health == .fine ? 0.4 : 0.32), 88)
      VStack(spacing: 0) {
        Spacer(minLength: 0)
        TileIcon(tile: tile, side: side)
        Spacer(minLength: 0)
        if tile.health != .fine {
          TileFigure(tile: tile, height: leads ? size.height * 0.3 : 24, words: leads)
            .foregroundStyle(red ? .white : tile.tone)
          Spacer(minLength: 0)
        }
        TileDay(tile: tile, bins: size.width < 140 ? 12 : 24, onRed: red)
          .frame(width: size.width * 0.82, height: min(size.height * 0.2, size.width * 0.32))
        Spacer(minLength: 0)
      }
      .foregroundStyle(red ? .white : .primary)
      .frame(width: size.width, height: size.height)
    }
    .contentShape(.rect)
  }
}

private struct TileIcon: View {
  let tile: WallTile
  let side: CGFloat

  var body: some View {
    Group {
      if let picture = tile.icon.source.flatMap(InlinePictures.picture) {
        Image(uiImage: picture).resizable().interpolation(tile.icon.pixel == true ? .none : .high)
      } else if let symbol = tile.icon.symbol {
        Image(systemName: symbol).font(.system(size: side * 0.46, weight: .medium))
          .foregroundStyle(tile.icon.tint.flatMap(Color.init(token:)) ?? .white)
          .frame(width: side, height: side)
          .background(Color(white: 0.05))
      } else {
        Color(uiColor: .tertiarySystemFill)
      }
    }
    .frame(width: side, height: side)
    .clipShape(.rect(cornerRadius: side * 0.235, style: .continuous))
    .accessibilityHidden(true)
  }
}

// The one number, as large as its tile allows, and its words: under it where the whole tile is red, else beside it.
private struct TileFigure: View {
  let tile: WallTile
  let height: CGFloat
  let words: Bool

  private var layout: AnyLayout {
    tile.health == .broken ? AnyLayout(VStackLayout(spacing: 4)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
  }

  var body: some View {
    layout {
      Text(tile.figure).font(.system(size: height, weight: .semibold)).tracking(-height * 0.04)
        .contentTransition(.numericText())
      if words {
        Text(tile.words).font(.title2.weight(.semibold)).foregroundStyle(tile.health == .broken ? .white : .primary)
      }
    }
    .lineLimit(1)
    .minimumScaleFactor(0.3)
    .padding(.horizontal, words ? 16 : 8)
  }
}

// The last 24 hours. A usual hour is a dot, a bigger one stretches, and one that stood out takes the colour of its trouble. Where 24 do not fit, each stands for two, at the greater of them.
private struct TileDay: View {
  let tile: WallTile
  let bins: Int
  let onRed: Bool

  private func fill(_ hour: WallTile.Hour) -> Color {
    if onRed { return hour.health == .fine ? .white.opacity(0.75) : .white }
    return hour.health.tone ?? tile.color.flatMap(Color.init(token:)) ?? .primary
  }

  var body: some View {
    let step = max(1, tile.hours.count / bins)
    let shown = stride(from: 0, to: tile.hours.count, by: step).map { start in
      tile.hours[start..<min(start + step, tile.hours.count)].max { $0.reach < $1.reach } ?? tile.hours[start]
    }
    GeometryReader { room in
      let pitch = room.size.width / max(1, CGFloat(shown.count) - 0.5)
      let dot = pitch * 0.5
      HStack(spacing: pitch - dot) {
        ForEach(Array(shown.enumerated()), id: \.offset) { _, hour in
          Capsule()
            .fill(fill(hour))
            .opacity(hour.none ? 0.3 : hour.health == .fine ? 0.6 + 0.4 * min(1, hour.reach * 3) : 1)
            .frame(width: dot, height: dot + max(0, room.size.height - dot) * hour.reach)
        }
      }
      .frame(maxHeight: .infinity)
    }
    .accessibilityHidden(true)
  }
}

// A tile opened: what it is, its number, why, and the one thing to do about it. In place it has its own way to close; a sheet is dragged away.
private struct OpenedTile: View {
  let tile: WallTile
  @ObservedObject var props: WallProps
  let close: (() -> Void)?

  var body: some View {
    // The largest text scrolls.
    ViewThatFits(in: .vertical) {
      page
      ScrollView { page }.scrollIndicators(.hidden)
    }
    .accessibilityAction(.escape) { close?() }
  }

  private var page: some View {
    VStack(alignment: .leading, spacing: 16) {
      HStack(spacing: 12) {
        TileIcon(tile: tile, side: 44)
        Text(tile.name).font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
        Spacer(minLength: 0)
        if let close {
          Button(role: .close, action: close).buttonStyle(.bordered).buttonBorderShape(.circle).labelStyle(.iconOnly).controlSize(.large).tint(.secondary)
        }
      }
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        Text(tile.figure).font(.system(size: 84, weight: .semibold)).tracking(-3).foregroundStyle(tile.tone)
        Text(tile.words).font(.title2.weight(.semibold))
      }
      .lineLimit(1)
      .minimumScaleFactor(0.5)
      if let cause = tile.cause { Text(cause).font(.body.weight(.medium)).lineLimit(4) }
      if !tile.facts.isEmpty {
        VStack(spacing: 8) {
          ForEach(tile.facts, id: \.label) { fact in
            LabeledContent { Text(fact.value).foregroundStyle(.primary) } label: { Text(fact.label).foregroundStyle(.secondary) }
              .font(.subheadline)
          }
        }
      }
      TileDay(tile: tile, bins: 24, onRed: false).frame(minHeight: 48)
      if let action = tile.action {
        Button { props.onAct(["act": action.id]) } label: {
          Text(action.label).font(.headline).foregroundStyle(Color(token: props.ink) ?? .white)
            .frame(maxWidth: .infinity, minHeight: 34)
        }
        .buttonStyle(.borderedProminent).buttonBorderShape(.capsule).controlSize(.large)
        .tint(Color(token: props.accent))
        .disabled(props.running)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .padding(close == nil ? 20 : 24)
  }
}
