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
      case .broken: .broken
      case .odd: .odd
      case .fine: nil
      }
    }
  }

  struct Hour: Decodable, Equatable {
    let health: Health
    // What happened in it, which the opened tile writes under it.
    let label: String?
    // Nothing happened in it.
    let none: Bool
    // From a dot, at 0, to the whole height, at 1.
    let reach: Double
    let short: String?
    // When it stood, in this device's clock. None from an older JS bundle.
    let time: String?
    // What happened in it, as a person reads it. None when quiet or from an older JS bundle.
    let value: String?
  }

  // What is pressed on it at once, on its row and opened. The one that leads stands on the accent.
  struct Act: Decodable, Equatable, Identifiable {
    let id, label, symbol: String
    let leads: Bool
  }

  // A small label on its row, pressed for what it says next where it has an id.
  struct Label: Decodable, Equatable {
    enum Look: String, Decodable { case lead, off, on }

    let id: String?
    let look: Look
    let name, spoken: String
  }

  // What ends for good once its question is answered.
  struct Removal: Decodable, Equatable {
    let id, label, question, symbol: String
  }

  struct Fact: Decodable, Equatable {
    let label: String
    let value: String
  }

  // Ordered by TypeScript. Keep the rows in the same snapshot as the wall: the pager
  // can still be showing a deleted tile as its sheet slides away.
  struct Row: Decodable, Equatable, Identifiable {
    enum Content: Decodable, Equatable {
      case name, figure
      case cause(text: String)
      case facts(items: [Fact])
      case day(title: String, height: CGFloat, peak: String?, measure: Int?)
      case measure(name: String, value: String, symbol: String?)
      case share(index: Int, gap: CGFloat?)
      case actions(paste: Bool, link: LinkLabel?, alone: Bool)
    }
    let id: String
    let content: Content
  }

  struct LinkLabel: Decodable, Equatable {
    let url: String
    let label: String
    let symbol: String
  }

  // One of those who share what it counts, in its own colour where it is an app. `share` is from 0 to 1.
  struct Part: Decodable, Equatable {
    let color: String?
    let icon: Icon?
    let name: String
    let share: Double
    let value: String
  }

  // Its picture, whose own pixels show when it is an app's, a symbol in its ink, or where a person's picture is and the initial that stands for it until then.
  struct Icon: Decodable, Equatable {
    let initial: String?
    let person: String?
    let pixel: Bool?
    let source: String?
    let symbol: String?
    let tint: String?
  }

  let acts: [Act]
  // A symbol on its mark's corner.
  let badge: String?
  let card: [Row]
  // Its last 24 hours as squares, a character to a quarter of an hour, in place of its hours.
  let cells: String?
  let color: String?
  let dimmed: Bool
  let figure: String
  let health: Health
  let hours: [Hour]
  let icon: Icon
  let id: String
  let labels: [Label]
  let measures: [[Hour]]
  let name: String
  // A page without an app of its own, lower than the others.
  let page: Bool
  // What broke it stopped by itself and nothing has shown it solved.
  let past: Bool
  let parts: [Part]
  let removal: Removal?
  // It waits for a decision, or is somebody with labels: a row over the others, with what is pressed on it.
  let row: Bool
  // On the wall it shows its first further number and who shares it.
  let shared: Bool
  // It stands under the others, its mark over a small graph.
  let small: Bool
  let spoken: String
  let words: String

  var tone: Color { health.tone ?? .primary }
  // All of it is red while it fails.
  var fails: Bool { health == .broken && !past }
  // It only holds the place of one on its way.
  var waits: Bool { name.isEmpty }

}

// Where the tiles lie, worked out by the shared description: how many columns, the piece the first one takes and how many columns the last one runs over.
struct WallPlan: Decodable, Equatable {
  struct Lead: Decodable, Equatable {
    let across, down: Int
  }

  let columns: Int
  let lead: Lead

  static let none = WallPlan(columns: 2, lead: Lead(across: 1, down: 1))
  static let one = WallPlan(columns: 2, lead: Lead(across: 2, down: 1))
}

final class WallProps: UIBaseViewProps {
  @Field var accent = ""
  @Field var cancel = ""
  @Field var okay = ""
  @Field var failure = ""
  @Field var ink = ""
  @Field var narrow = ""
  @Field var opened = ""
  @Field var running = false
  @Field var tiles = ""
  @Field var wide = ""
  var onAct = EventDispatcher()
  var onChoose = EventDispatcher()
  var onDismiss = EventDispatcher()
  var onRemove = EventDispatcher()
}

// A screen's wall of tiles, each an icon over its last 24 hours. What needs a look leads at the size its trouble asks for. A tile opens in a sheet as tall as its card, or in place where the open Duo has room for both.
struct WallView: ExpoSwiftUI.View {
  @ObservedObject var props: WallProps
  @Environment(\.pagePose) private var pose
  @State private var hour = WallHour()
  @State private var tiles: [WallTile] = []
  @State private var plans = (narrow: WallPlan.none, wide: WallPlan.none)
  @State private var opened = ""
  // Whether the opened tile stands in place rather than in the sheet. An open question or failure keeps it where it is, as iOS closes both with what they stand on.
  @State private var inPlace = false
  // The same a moment later, for the sheet and the card in place: a fold lays out the wall in one frame and moves the card in another, while the screen is still dark.
  @State private var placed = false
  // Whether it asks before removing, holding the id of the tile that asked so an alert never targets another card.
  @State private var asking: String?
  // The tile last tapped, which keeps its view to grow from its place and shrink back to it.
  @State private var tapped = ""
  // Counts the cards opened and closed in place: the tiles around one are then others and fade, while a fold only moves them.
  @State private var turn = 0
  // How tall the card in the sheet is, and the sheet with it.
  @State private var tallness: CGFloat = 0
  // How far above a sheet's foot, itself 8 above the screen's, the clock, its ring and what else the system draws end.
  @State private var clockFoot: CGFloat = .infinity
  // The height it leaves, kept until it stands at the new one, as a sheet only glides between heights it may rest at.
  @State private var left: PresentationDetent?
  // Keeps the last card, opened id and peers visible while the sheet slides down after Delete or close.
  @State private var shown: SheetCard?
  // Tile ids sent by a sideways swipe, waiting for JS to echo them back so stale echoes never yank the pager.
  @State private var asked: [String] = []
  // What the wall was last drawn from, and kept to while a finger is on a tile, so none moves from under it.
  @State private var fed: Feed?
  @State private var pressed = false
  // Where each card was left, until another is chosen.
  @State private var places = CardPlaces()

  init(props: WallProps) {
    self.props = props
  }

  // Before its first answer; tiles of squares stand from the start.
  private var waits: Bool { tiles.allSatisfy(\.waits) }
  private var wide: Bool { pose?.wide == true }
  private var tabletop: Bool { pose?.tabletop == true }
  private var plan: WallPlan { inPlace && wide ? plans.wide : beside.isEmpty ? plans.narrow : .one }
  private var root: WallTile? { tiles.first { $0.id == opened } }
  private var stands: [WallTile] { tiles.filter { !$0.row } }
  private var beside: String { inPlace ? root?.id ?? "" : "" }
  private var asks: Bool { root != nil && (asking != nil || !props.failure.isEmpty) }

  // The opened tile stands first where it opens in place, and alone while its question keeps it there on a folded phone.
  private var drawn: [WallTile] {
    guard let first = tiles.first(where: { $0.id == beside }) else { return stands }
    return wide ? [first] + stands.filter { $0.id != beside } : [first]
  }

  // People, over the tiles: one under the other, or two beside each other where there is room, and never more than their part of the screen, in which they scroll.
  private func rows(_ share: CGFloat) -> some View {
    Capped(most: (pose?.height ?? 0) * share) {
      ScrollView {
        LazyVGrid(columns: Array(repeating: GridItem(spacing: SmallPlan.gap, alignment: .top), count: wide ? 2 : 1), spacing: SmallPlan.gap) {
          ForEach(tiles.filter(\.row)) { tile in
            AskingRow(tile: tile, props: props) { openTile(tile.id) }
          }
        }
      }
      .scrollBounceBehavior(.basedOnSize)
      .scrollIndicators(.hidden)
      .clipShape(.tile)
    }
  }

  // Unfolding takes the sheet away but keeps its tile open, now in place. The sheet says it is gone half a second later, through the binding it was shown with, so only state knows the pose by then.
  private var sheet: Binding<Bool> {
    Binding(
      get: { root != nil && !placed && (!inPlace || shown != nil) },
      set: {
        guard !$0, !inPlace, !placed else { return }
        let swiped = asked
        close()
        // After a tap above it iOS says so only once the sheet is gone, and would show it again until the screen's answer, or at that of a swipe before it.
        (opened, asked) = ("", swiped + [""])
      })
  }

  // A card longer than the screen takes all of it and scrolls.
  private var tall: Bool { pose.map { tallness > $0.height - $0.insets.top } ?? false }
  // The system adds the room its home indicator takes, which the card has already.
  private var detent: PresentationDetent { tall ? .large : tallness > 0 ? .height(tallness - (pose?.insets.bottom ?? 0)) : .medium }
  private var detents: Set<PresentationDetent> { left.map { [$0, detent] } ?? [detent] }

  // Sideways the system keeps only the camera's side, and a card stands in the middle.
  private var strip: EdgeInsets {
    guard let pose, pose.width > pose.height, let side = pose.insets.strip else { return pose?.insets ?? EdgeInsets() }
    return EdgeInsets(top: 0, leading: side, bottom: 0, trailing: side)
  }

  private var liveSheet: SheetCard? {
    guard let root else { return nil }
    return SheetCard(current: root, peers: tiles)
  }

  private func show(_ id: String) {
    if inPlace, id != opened { turn += 1 }
    opened = id
  }

  // Keeps one view identity for the open card across swipes, and lets a tile tapped from the closed wall morph into it.
  private func slotId(_ tile: WallTile, leads: Bool) -> String {
    if tile.id == beside { return "open:\(tapped)" }
    if beside.isEmpty, tile.id == tapped { return "open:\(tile.id)" }
    if beside.isEmpty, leads { return "lead:\(tile.id)" }
    return "tile:\(tile.id):\(turn)"
  }

  // The tile a question stands for.
  private var asker: WallTile? {
    asking.flatMap { id in tiles.first { $0.id == id } }
  }

  private var page: some View {
    HingeStage {
      tabletopStage
    } rest: {
      tabletopRest
    } regular: {
      wall
    }
    // The camera and the clock stand beside the wall, so it takes the whole height; open and upright they stand above it.
    .ignoresSafeArea(edges: pose?.across == true ? .bottom : .vertical)
    .background {
      // Only a view that reaches under the clock is told where it is.
      Color(uiColor: .systemGroupedBackground).onGeometryChange(for: CGFloat.self) { screen in
        screen.size.height - (screen.reservedRegions(kind: .occlusion).map(\.frame.maxY).max() ?? 0) - 8
      } action: { clockFoot = $0 }
      .ignoresSafeArea()
    }
    .modifier(TileAlerts(tile: asker, props: props, asking: $asking, shows: inPlace && root != nil))
  }

  // Above the hinge on a half-open Duo: the opened tile, or else the leading one large with its name, number and 24 hours.
  @ViewBuilder
  private var tabletopStage: some View {
    if inPlace, let root {
      OpenedPager(
        peers: tiles, current: root, props: props, asking: $asking, close: close,
        pick: pick, swipe: swipeTo
      )
      .scrollEdgeEffectStyle(.soft, for: .bottom)
      .background(Color(uiColor: .secondarySystemGroupedBackground), in: .stage)
      .clipShape(.stage)
      .padding(.horizontal, 10)
      .padding(.vertical, 8)
    } else if let lead = stands.first {
      TabletopLead(tile: lead, open: {
        withTransaction(.still) { tapped = lead.id }
        pick(lead.id)
      }, hears: { pressed = $0 })
    }
  }

  // Below the hinge on a half-open Duo: the remaining tiles in balanced rows.
  @ViewBuilder
  private var tabletopRest: some View {
    let exclude = (inPlace ? root?.id : nil) ?? stands.first?.id
    let shown = stands.filter { $0.id != exclude }
    VStack(spacing: 0) {
      if tiles.contains(where: \.row) { rows(0.25).padding(.horizontal, 10).padding(.top, 8) }
      if !shown.isEmpty {
        TabletopWallGrid(tiles: shown) { tileView($0, leads: false) }
      }
    }
  }

  private var wall: some View {
    let entries = drawn.enumerated().map { at, tile in
      let leads = at == 0 && (tile.health != .fine || plan.lead != WallPlan.none.lead)
      return (tile: tile, leads: leads, id: slotId(tile, leads: leads))
    }
    let closed = entries.map(\.tile).filter { $0.id != beside }
    let margin: CGFloat = 10
    return VStack(spacing: SmallPlan.gap) {
      if tiles.contains(where: \.row) { rows(0.42) }
      WallLayout(
        plan: plan, pages: closed.count(where: \.page), small: closed.count(where: \.small), opens: !beside.isEmpty,
        fold: pose?.fold.map { $0 - margin }
      ) {
        ForEach(entries, id: \.id) { entry in
          tileView(entry.tile, leads: entry.leads)
            .zIndex(entry.tile.id == beside || entry.tile.id == tapped ? 2 : entry.leads ? 1 : 0)
            .transition(.opacity)
            .hingeSecondHalf()
        }
      }
    }
    .padding(.horizontal, margin)
    .padding(.vertical, 12)
    .hingePage(fold: pose?.fold)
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

  @ViewBuilder
  private var cards: some View {
    if let card = liveSheet ?? shown {
      OpenedPager(
        peers: card.peers, current: card.current, props: props, asking: $asking,
        close: nil, pick: pick, swipe: swipeTo
      )
      .environment(\.clock, Clock(strip: strip, foot: clockFoot))
      .reopens()
      // Span the full sheet width and bottom so neighboring pages stay off-screen and content scrolls edge-to-edge without a bottom clip band; each card stands clear of the Duo's clock itself.
      .ignoresSafeArea(.container, edges: [.horizontal, .bottom])
      .onPreferenceChange(CardHeight.self) { height in if let height { tallness = height } }
      .presentationDetents(detents, selection: .constant(detent))
      .onChange(of: detent) { before, _ in left = before }
      .task(id: detent) {
        try? await Task.sleep(for: .milliseconds(600))
        if !Task.isCancelled { left = nil }
      }
      // A fold puts the sheet away and brings the same card back before this is heard.
      .onDisappear { if liveSheet == nil { (shown, left, tallness) = (nil, nil, 0) } }
      // Solid, or red would stand on the red tile behind the glass.
      .presentationBackground(Color(uiColor: .secondarySystemGroupedBackground))
      .presentationDragIndicator(.visible)
    }
  }

  var body: some View {
    page.overlay {
      GeometryReader { room in
        WallHold(hour: hour, origin: room.frame(in: .global).origin, open: openTile).accessibilityHidden(true)
      }
    }
    .overlay { HourClock(tiles: tiles) }
    .environment(hour)
    .onChange(of: pose?.window) { hour.end() }
    .onChange(of: [tabletop, HingeMotion.shared.slides]) { hour.end() }
    .onChange(of: opened) { hour.end() }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in hour.end() }
    .onDisappear { hour.end() }
    .sheet(isPresented: sheet) { cards }
    .environment(\.places, places)
    .sensoryFeedback(.impact, trigger: opened) { old, now in old.isEmpty && !now.isEmpty }
    .sensoryFeedback(.selection, trigger: opened) { old, now in !old.isEmpty && !now.isEmpty && old != now }
    .sensoryFeedback(trigger: waits ? nil : tiles.first?.health, feel)
    .onChange(of: [wide || tabletop, asks], initial: true) { if !asks { inPlace = wide || tabletop } }
    .task(id: inPlace) {
      try? await Task.sleep(for: .milliseconds(80))
      if !Task.isCancelled { placed = inPlace }
    }
    .onChange(of: liveSheet, initial: true) { _, now in if !inPlace, let now { shown = now } }
    .onChange(of: inPlace) { _, now in if !now, let liveSheet { shown = liveSheet } }
    // The question ends with what it is about, so its answer never removes what took its place.
    .onChange(of: [asking, asker?.removal?.id]) { before, now in
      if before[0] == now[0], before[1] != now[1] { asking = nil }
    }
    .task(id: asked) {
      guard !asked.isEmpty else { return }
      try? await Task.sleep(for: .seconds(1))
      if !Task.isCancelled { asked.removeAll() }
    }
    .onChange(of: pressed || hour.holding ? fed : Feed(tiles: props.tiles, opened: props.opened, narrow: props.narrow, wide: props.wide), initial: true) { before, now in
      guard let now else { return }
      let first = fed == nil
      fed = now
      var external = false
      if !first, before?.opened != now.opened {
        if let at = asked.firstIndex(of: now.opened) {
          asked.removeSubrange(...at)
        } else {
          asked.removeAll()
          external = true
        }
      }
      Motion.change(moves: external) {
        tiles = [WallTile](prop: now.tiles) ?? tiles
        plans = (narrow: WallPlan(prop: now.narrow) ?? plans.narrow, wide: WallPlan(prop: now.wide) ?? plans.wide)
        if first || external { show(now.opened) }
        if external { (asking, places.rows) = (nil, [:]) }
      }
    }
  }

  // Only a tap from the closed wall morphs into the open slot.
  private func openTile(_ id: String) {
    if beside.isEmpty { withTransaction(.still) { tapped = id } }
    pick(id)
  }

  // One ground under both, so it grows and changes colour while what stands on it goes and comes.
  private func tileView(_ tile: WallTile, leads: Bool) -> some View {
    let open = tile.id == beside
    return ZStack {
      if open, !placed {
        Color.clear
      } else if open {
        OpenedPager(
          peers: tiles, current: tile, props: props, asking: $asking, close: close,
          pick: pick, swipe: swipeTo
        )
        .transition(.opacity)
      } else {
        Button { openTile(tile.id) } label: { TileFace(tile: tile, leads: leads && beside.isEmpty) }
          .buttonStyle(TilePress { pressed = $0 })
          .disabled(tile.waits)
          .accessibilityLabel(tile.waits ? "Loading" : tile.spoken)
          .hourSource(tile)
          .accessibilityHidden(tile.waits && tile.id != tiles.first?.id)
          .transition(.opacity)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    // What comes travels with its tile instead of waiting at its end.
    .geometryGroup()
    .background(tile.fails && !open ? tile.tone : Color(uiColor: .secondarySystemGroupedBackground))
    .clipShape(open ? .opened : leads ? .lead : .tile)
    .modifier(Late(waits: tile.waits))
  }

  // Everything the wall is comes in one step, so its tiles and their places move together.
  private struct Feed: Equatable {
    let tiles, opened, narrow, wide: String
  }

  private struct SheetCard: Equatable {
    let current: WallTile
    let peers: [WallTile]
  }

  private func pick(_ id: String) {
    asked.removeAll()
    props.onChoose(["selection": [id]])
  }

  private func swipeTo(_ id: String) {
    guard id != opened else { return }
    asked.append(id)
    Motion.change(moves: inPlace) { show(id) }
    props.onChoose(["selection": [id]])
  }

  private func close() {
    asked.removeAll()
    asking = nil
    if !tapped.isEmpty, tapped != beside { withTransaction(.still) { tapped = "" } }
    props.onChoose(["selection": [String]()])
  }
}

// How the pages and the small tiles stand under the others: in rows a finger can hit, the last one taking what is left.
struct SmallPlan {
  static let gap: CGFloat = 8
  let count, across, rows: Int

  init(count: Int, width: CGFloat) {
    let side = min(max(width * 0.148, 52), 84)
    self.init(count: count, most: max(1, Int((width + Self.gap) / (side + Self.gap))))
  }

  init(count: Int, most: Int) {
    self.count = count
    rows = (count + most - 1) / most
    across = max(1, (count + rows - 1) / max(1, rows))
  }

  // How high a row of large ones and one of small ones is, in so much height. The pages between them, `share` as high as a large one, count as part of the large.
  func heights(in height: CGFloat, large: Int, pages: Int = 0, share: CGFloat = 0) -> (large: CGFloat, small: CGFloat) {
    let room = max(0, height - Self.gap * CGFloat(large + pages + rows - 1))
    let units = CGFloat(large) + share * CGFloat(pages)
    let small = max(min(44, room / CGFloat(max(1, large + pages + rows))), 0.47 * room / (units + 0.47 * CGFloat(rows)))
    return ((room - small * CGFloat(rows)) / max(1, units), small)
  }

  // The place of one of them, from the top left of the first.
  func frame(_ at: Int, width: CGFloat, height: CGFloat) -> CGRect {
    let side = (width - Self.gap * CGFloat(across - 1)) / CGFloat(across)
    let x = CGFloat(at % across) * (side + Self.gap)
    return CGRect(x: x, y: CGFloat(at / across) * (height + Self.gap), width: at == count - 1 ? width - x : side, height: height)
  }
}

// The tiles fill the screen whatever its size: the lead takes its piece at the start, the rest the free cells after it, and the last one what is left. The pages and then the small ones stand under them, and beside an opened one, which keeps the whole height and ends half a gap before the fold.
private struct WallLayout: Layout {
  let plan: WallPlan
  let pages, small: Int
  let opens: Bool
  let fold: CGFloat?
  private let gap = SmallPlan.gap

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    proposal.replacingUnspecifiedDimensions()
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let large = subviews.count - pages - small
    // Swiped to in place, a card is there before the plan that counts with it.
    let beside = plan.columns - plan.lead.across
    let down = opens && beside > 0 ? max(1, (large + beside - 2) / beside) : plan.lead.down
    let filled = plan.lead.across * down + large - 1
    let rows = max(1, (filled + plan.columns - 1) / plan.columns)
    let share = (bounds.width + gap) / CGFloat(plan.columns)
    let first = opens && beside > 0 ? fold.map { $0 + gap / 2 } : nil
    let lead = first ?? CGFloat(plan.lead.across) * share
    let width = (first.map { (bounds.width + gap - $0) / CGFloat(beside) } ?? share) - gap
    let left = opens ? lead : 0
    let under = SmallPlan(count: small, width: bounds.width - left)
    let lower = SmallPlan(count: pages, most: 3)
    // The fewer of them share a row, the lower it is, so none is larger than one of the others.
    let lowered = min(0.66, max(0.45, 0.66 * CGFloat(lower.across) / CGFloat(max(1, opens ? beside : plan.columns))))
    let heights = under.heights(in: bounds.height, large: rows, pages: lower.rows, share: lowered)
    let cell = CGSize(width: width, height: heights.large)
    let free = (0..<rows * plan.columns).map { (column: $0 % plan.columns, row: $0 / plan.columns) }
      .filter { $0.column >= plan.lead.across || $0.row >= down }
    let page = heights.large * lowered
    let foot = bounds.minY + CGFloat(rows) * (cell.height + gap)
    func stand(_ views: Subviews.SubSequence, _ plan: SmallPlan, height: CGFloat, top: CGFloat) {
      for (at, view) in views.enumerated() {
        let place = plan.frame(at, width: bounds.width - left, height: height).offsetBy(dx: bounds.minX + left, dy: top)
        view.place(at: place.origin, proposal: ProposedViewSize(place.size))
      }
    }
    stand(subviews.dropFirst(large).prefix(pages), lower, height: page, top: foot)
    stand(subviews.suffix(small), under, height: heights.small, top: foot + CGFloat(lower.rows) * (page + gap))
    for (at, view) in subviews.prefix(large).enumerated() {
      let leads = at == 0
      guard leads || at - 1 < free.count else { continue }
      let (column, row) = leads ? (0, 0) : free[at - 1]
      let across = leads ? plan.lead.across : at == large - 1 ? plan.columns - column : 1
      let tall = leads ? down : 1
      let start = column < plan.lead.across ? CGFloat(column) * share : lead + CGFloat(column - plan.lead.across) * (cell.width + gap)
      view.place(
        at: CGPoint(x: bounds.minX + start, y: bounds.minY + CGFloat(row) * (cell.height + gap)),
        proposal: ProposedViewSize(
          width: leads ? lead - gap : (cell.width + gap) * CGFloat(across) - gap,
          height: leads && opens ? bounds.height : cell.height * CGFloat(tall) + gap * CGFloat(tall - 1)))
    }
  }
}

// A tile under the finger, on a wall or in a list of them.
struct TilePress: ButtonStyle {
  var hears: (Bool) -> Void = { _ in }

  func makeBody(configuration: Configuration) -> some View {
    let pressed = configuration.isPressed
    configuration.label.scaleEffect(pressed && !Motion.still ? 0.965 : 1).opacity(pressed && Motion.still ? 0.6 : 1).animation(Motion.press, value: pressed)
      .onChange(of: pressed) { hears(pressed) }
      .onDisappear { hears(false) }
  }
}

// A tile on the wall: its icon over its 24 hours, and its number between them once it needs a look.
struct TileFace: View {
  let tile: WallTile
  let leads: Bool

  var body: some View {
    Group {
      if tile.waits { Color.clear } else if tile.small { small } else if tile.shared { SharedFace(tile: tile) } else { face }
    }
    .contentShape(.rect)
  }

  private var small: some View {
    GeometryReader { room in
      let size = room.size
      VStack(spacing: 0) {
        Spacer(minLength: 0)
        TileIcon(icon: tile.icon, side: min(size.width * 0.5, size.height * 0.47), squared: true)
          .opacity(tile.dimmed ? 0.35 : 1)
          .overlay(alignment: .bottomTrailing) {
            if let badge = tile.badge { TileBadge(symbol: badge, side: min(size.width * 0.5, size.height * 0.47)) }
          }
          .hourValue(tile)
        Spacer(minLength: 0)
        if !tile.hours.isEmpty {
          TileDay(hours: tile.hours, color: tile.color, bins: size.width < 90 ? 12 : 24, onRed: false)
            .frame(width: size.width * 0.77, height: size.height * 0.17).hourTrack(tile)
          Spacer(minLength: 0)
        } else if tile.icon.person != nil {
          // Two pictures can be alike, so a person's name stands under theirs.
          Text(tile.name).font(.caption).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.8)
            .frame(width: size.width * 0.86)
          Spacer(minLength: 0)
        }
      }
      .frame(width: size.width, height: size.height)
    }
  }

  private var face: some View {
    GeometryReader { room in
      let size = room.size
      let red = tile.fails
      let fine = tile.health == .fine
      let leads = leads && !fine
      // A lead lower than it is wide has its number beside its icon.
      let low = leads && size.width > size.height * 1.7
      let side = min(size.width * (leads ? 0.24 : 0.38), size.height * (low ? 0.42 : leads ? 0.24 : fine ? 0.4 : 0.32), 88)
      let top = low ? AnyLayout(HStackLayout(spacing: 16)) : AnyLayout(VStackLayout(spacing: size.height * 0.05))
      VStack(spacing: 0) {
        Spacer(minLength: 0)
        // Nothing in it stretches, so the space is shared by what stands around it.
        top {
          TileIcon(icon: tile.icon, side: side).opacity(tile.dimmed ? 0.35 : 1).hourValue(tile)
          if !fine {
            TileFigure(tile: tile, height: low ? side * 0.8 : leads ? size.height * 0.24 : 24, words: leads, beside: low)
              .foregroundStyle(red ? .white : tile.tone)
          }
        }
        .frame(maxWidth: low ? size.width * 0.82 : nil, alignment: .leading)
        Spacer(minLength: 0)
        if let cells = tile.cells {
          Squares(cells: cells, color: tile.color, onRed: red).frame(width: min(size.width * 0.89, size.height * 2.4)).hourTrack(tile)
        } else {
          TileDay(hours: tile.hours, color: tile.color, bins: size.width < 140 ? 12 : 24, onRed: red)
            .frame(width: size.width * 0.82, height: min(size.height * 0.2, size.width * 0.32)).hourTrack(tile)
        }
        Spacer(minLength: 0)
      }
      .foregroundStyle(red ? .white : .primary)
      .frame(width: size.width, height: size.height)
    }
  }
}

struct TileIcon: View {
  let icon: WallTile.Icon
  let side: CGFloat
  // Beside symbols on their dark squares, a bare logo stands on one too.
  var squared = false

  var body: some View {
    let bare = squared && icon.pixel != true
    Group {
      if let person = icon.person {
        PersonPicture(address: person, initial: icon.initial ?? "", side: side)
      } else if let picture = icon.source.flatMap(InlinePictures.picture) {
        Image(uiImage: picture).resizable().interpolation(icon.pixel == true ? .none : .high)
          .padding(bare ? side * 0.14 : 0)
          .background(bare ? Color(white: 0.05) : .clear)
      } else if let symbol = icon.symbol {
        Image(systemName: symbol).font(.beside(side * 0.46))
          .foregroundStyle(icon.tint.flatMap(Color.init(token:)) ?? .white)
          .frame(width: side, height: side)
          .background(Color(white: 0.05))
      } else {
        Color(uiColor: .tertiarySystemFill)
      }
    }
    .frame(width: side, height: side)
    .clipShape(.icon(side))
    // A white logo keeps its square on a white tile.
    .overlay { RoundedRectangle.icon(side).strokeBorder(.primary.opacity(0.08)) }
    .accessibilityHidden(true)
  }
}

// A person's picture over their initial, which shows until it is in and where there is none.
private struct PersonPicture: View {
  let address, initial: String
  let side: CGFloat
  @State private var picture: UIImage?

  var body: some View {
    ZStack {
      Color(uiColor: .tertiarySystemFill)
      if let picture {
        Image(uiImage: picture).resizable().scaledToFill()
      } else {
        Text(initial).font(.beside(side * 0.46)).foregroundStyle(.secondary)
      }
    }
    .task(id: address) {
      picture = nil
      guard let url = URL(string: address) else { return }
      let loaded = await PictureLoad.avatar(url)
      if !Task.isCancelled { picture = loaded }
    }
  }
}

// As high as what it holds, which scrolls past the most it may take.
private struct Capped: Layout {
  let most: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let size = subviews.first?.sizeThatFits(ProposedViewSize(width: proposal.width, height: nil)) ?? .zero
    return CGSize(width: proposal.width ?? size.width, height: min(size.height, most))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
  }
}

// One after the other, on as many lines as they need.
private struct LabelLines: Layout {
  private let gap: CGFloat = 6

  private func places(_ views: Subviews, _ width: CGFloat) -> [CGRect] {
    var at = CGPoint.zero
    return views.map { view in
      let size = view.sizeThatFits(.unspecified)
      if at.x > 0, at.x + size.width > width { at = CGPoint(x: 0, y: at.y + size.height + gap) }
      defer { at.x += size.width + gap }
      return CGRect(origin: at, size: size)
    }
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let places = places(subviews, proposal.width ?? .infinity)
    return CGSize(width: places.map(\.maxX).max() ?? 0, height: places.map(\.maxY).max() ?? 0)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (view, place) in zip(subviews, places(subviews, bounds.width)) {
      view.place(at: CGPoint(x: bounds.minX + place.minX, y: bounds.minY + place.minY), proposal: ProposedViewSize(place.size))
    }
  }
}

// A label on a row: dim, plain, or on orange.
private struct LabelChip: View {
  let label: WallTile.Label

  var body: some View {
    Text(label.name).font(.footnote.weight(label.look == .lead ? .semibold : .medium)).lineLimit(1)
      .foregroundStyle(label.look == .lead ? AnyShapeStyle(.black) : label.look == .on ? AnyShapeStyle(.primary) : AnyShapeStyle(.tertiary))
      .padding(.horizontal, 9).frame(minHeight: 28)
      .background(
        label.look == .lead ? Color.odd : Color(uiColor: label.look == .on ? .systemFill : .quaternarySystemFill),
        in: .small)
      .contentShape(.rect)
      .accessibilityLabel(label.spoken)
  }
}

// Somebody: their picture and name, which open them, what they are where under it, and what is pressed about them in one tap.
private struct AskingRow: View {
  let tile: WallTile
  @ObservedObject var props: WallProps
  let open: () -> Void

  var body: some View {
    HStack(spacing: 8) {
      Button(action: open) {
        HStack(spacing: 12) {
          TileIcon(icon: tile.icon, side: 40)
          if tile.labels.isEmpty {
            Text(tile.name).font(.headline).lineLimit(2).minimumScaleFactor(0.75).multilineTextAlignment(.leading)
            Spacer(minLength: 0)
          }
        }
        .frame(maxHeight: .infinity)
        .contentShape(.rect)
      }
      .buttonStyle(TilePress())
      .accessibilityLabel(tile.spoken)
      if !tile.labels.isEmpty { named }
      // The copy kept from before has nothing to press, and its labels stand as they will.
      if tile.acts.isEmpty { Color.clear.frame(width: 50, height: 50) }
      ForEach(tile.acts) { act in
        ActButton(act: act, tile: tile, props: props) {
          Image(systemName: act.symbol).font(.headline).frame(width: 22, height: 22)
        }
        .buttonBorderShape(.circle)
        .accessibilityLabel("\(act.label) \(tile.name)")
      }
    }
    .padding(.horizontal, 12)
    .padding(.vertical, tile.labels.isEmpty ? 0 : 10)
    .frame(minHeight: 64)
    .background(Color(uiColor: .secondarySystemGroupedBackground))
    .clipShape(.tile)
  }

  // The name over the labels, and beside it how it stands while that is not as usual.
  private var named: some View {
    VStack(alignment: .leading, spacing: 6) {
      Button(action: open) {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text(tile.name).font(.headline).lineLimit(1).minimumScaleFactor(0.75)
          if tile.health != .fine {
            Text("\(tile.figure) \(tile.words)").font(.subheadline.weight(.medium)).foregroundStyle(tile.tone).lineLimit(1).minimumScaleFactor(0.75)
          }
          Spacer(minLength: 0)
        }
        .contentShape(.rect)
      }
      .buttonStyle(TilePress())
      .accessibilityHidden(true)
      LabelLines {
        ForEach(tile.labels, id: \.name) { label in
          if let id = label.id {
            Button { props.onAct(["action": id, "tile": tile.id]) } label: { LabelChip(label: label) }
              .buttonStyle(TilePress()).disabled(props.running)
          } else {
            LabelChip(label: label)
          }
        }
      }
    }
    .padding(.leading, 4)
  }
}

// Acts at once, on the accent where it is the one most likely meant.
private struct ActButton<Face: View>: View {
  let act: WallTile.Act
  let tile: WallTile
  @ObservedObject var props: WallProps
  @ViewBuilder let face: () -> Face

  var body: some View {
    Group {
      if act.leads {
        Button(action: press) { face().foregroundStyle(Color(token: props.ink) ?? .white) }
          .buttonStyle(.borderedProminent).tint(Color(token: props.accent))
      } else {
        Button(action: press, label: face).buttonStyle(.bordered).tint(.primary)
      }
    }
    .controlSize(.large)
    .disabled(props.running)
  }

  private func press() { props.onAct(["action": act.id, "tile": tile.id]) }
}

// The one number, as large as its tile allows, and its words: beside it where the tile is low, else under it.
private struct TileFigure: View {
  let tile: WallTile
  let height: CGFloat
  let words, beside: Bool

  private var layout: AnyLayout {
    beside ? AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8)) : AnyLayout(VStackLayout(spacing: 4))
  }

  var body: some View {
    layout {
      // Any tighter and the last digit loses its edge.
      Text(tile.figure).font(.figure(height)).tracking(-height * 0.02)
      if words {
        Text(tile.words).font(.title2.weight(.semibold)).foregroundStyle(tile.fails ? .white : .primary)
      }
    }
    .lineLimit(1)
    .minimumScaleFactor(0.3)
    .padding(.horizontal, beside ? 0 : words ? 16 : 8)
  }
}

// The last 24 hours. A usual hour is a dot, a bigger one stretches, and one that stood out takes the colour of its trouble. Where 24 do not fit, each stands for two, at the greater of them.
struct TileDay: View {
  let hours: [WallTile.Hour]
  let color: String?
  let bins: Int
  let onRed: Bool
  var picked: Int? = nil

  private func fill(_ hour: WallTile.Hour) -> Color {
    if onRed { return hour.health == .fine ? .white.opacity(0.75) : .white }
    if let tone = hour.health.tone { return tone }
    // While any hour stands out, the ordinary ones step back so yellow or orange apps never blend into amber.
    if hours.contains(where: { $0.health != .fine }) { return .secondary }
    return color.flatMap(Color.init(token:)) ?? .primary
  }

  private func opacity(_ hour: WallTile.Hour, at: Int) -> Double {
    let base = hour.none ? 0.3 : hour.health == .fine ? 0.6 + 0.4 * min(1, hour.reach * 3) : 1
    guard let picked else { return base }
    return at == picked ? 1 : base * 0.4
  }

  var body: some View {
    let step = max(1, hours.count / bins)
    let shown = stride(from: 0, to: hours.count, by: step).map { start in
      hours[start..<min(start + step, hours.count)].max { $0.reach < $1.reach } ?? hours[start]
    }
    // The bars of one look are one shape: a wall and its opened card hold hundreds, too many to be a view each in a fold.
    let looks = Dictionary(grouping: shown.indices) { fill(shown[$0]).opacity(opacity(shown[$0], at: $0)) }
    ZStack {
      ForEach(Array(looks.keys), id: \.self) { look in
        DayBars(count: shown.count, bars: (looks[look] ?? []).map { ($0, shown[$0].reach) }).fill(look)
      }
    }
    .accessibilityHidden(true)
  }
}

// Some of a day's `count` bars, each at its place and as tall as its reach.
private struct DayBars: Shape {
  let count: Int
  let bars: [(at: Int, reach: Double)]

  func path(in rect: CGRect) -> Path {
    let pitch = rect.width / max(1, CGFloat(count) - 0.5)
    let dot = pitch * 0.5
    return Path { path in
      for bar in bars {
        let height = dot + max(0, rect.height - dot) * bar.reach
        path.addPath(Capsule().path(in: CGRect(x: CGFloat(bar.at) * pitch, y: rect.midY - height / 2, width: dot, height: height)))
      }
    }
  }
}

// Holds a chart to scrub across its bars, letting quick swipes and scrolls pass straight through to the pager and sheet.
private struct ChartHold: UIViewRepresentable {
  let count: Int
  let pick: (Int?) -> Void

  @MainActor
  final class Coordinator: NSObject {
    var count: Int
    var pick: (Int?) -> Void
    private var last: Int?

    init(count: Int, pick: @escaping (Int?) -> Void) {
      self.count = count
      self.pick = pick
    }

    @objc func held(_ gesture: UILongPressGestureRecognizer) {
      guard let view = gesture.view, count > 0, view.bounds.width > 0 else { return }
      let next: Int?
      switch gesture.state {
      case .began, .changed:
        let pitch = view.bounds.width / max(1, CGFloat(count) - 0.5)
        let raw = Int(((gesture.location(in: view).x - pitch * 0.25) / pitch).rounded())
        next = min(max(raw, 0), count - 1)
      default:
        next = nil
      }
      guard next != last else { return }
      last = next
      pick(next)
    }
  }

  func makeCoordinator() -> Coordinator { Coordinator(count: count, pick: pick) }

  func makeUIView(context: Context) -> UIView {
    let view = UIView()
    view.backgroundColor = .clear
    let hold = UILongPressGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.held(_:)))
    hold.minimumPressDuration = 0.22
    hold.allowableMovement = 10
    view.addGestureRecognizer(hold)
    return view
  }

  func updateUIView(_ view: UIView, context: Context) {
    context.coordinator.count = count
    context.coordinator.pick = pick
  }
}

// The time and value of a held bar, clamped inside the chart's width and resting above it by its bottom edge.
private struct CalloutPill: View {
  let text: String
  let x, width: CGFloat
  @State private var size: CGSize = .zero

  private var center: CGFloat {
    let half = size.width / 2
    guard width > size.width else { return width / 2 }
    return min(max(x, half), width - half)
  }

  var body: some View {
    Text(text)
      .font(.caption.weight(.semibold))
      .dynamicTypeSize(...DynamicTypeSize.accessibility1)
      .monospacedDigit()
      .lineLimit(1)
      .minimumScaleFactor(0.75)
      .foregroundStyle(.primary)
      .padding(.horizontal, 10)
      .padding(.vertical, 5)
      .background(Color(uiColor: .tertiarySystemGroupedBackground), in: .capsule)
      .overlay { Capsule().strokeBorder(.primary.opacity(0.14), lineWidth: 0.5) }
      .shadow(color: .black.opacity(0.25), radius: 6, y: 2)
      .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
      .position(x: center, y: -size.height / 2 - 4)
  }
}

// One chart inside an opened card: fixed height, holds to read an hour (its time and its value), and says when its peak was.
private struct OpenedDay: View {
  let hours: [WallTile.Hour]
  let color: String?
  let height: CGFloat
  let peak: String?
  let title: String
  let activeCard: Bool
  @Binding var holding: Bool
  @State private var picked: Int?
  // True while a finger holds the chart; VoiceOver stepping sets `picked` without locking scrolls.
  @State private var finger = false

  private var active: WallTile.Hour? { picked.flatMap { hours.indices.contains($0) ? hours[$0] : nil } }
  private var readable: Bool { hours.contains { $0.time != nil || $0.value != nil } }

  private func readout(_ hour: WallTile.Hour) -> String {
    var parts: [String] = []
    if let time = hour.time { parts.append(time) }
    if let value = hour.value { parts.append(value) }
    else if hour.time != nil { parts.append("—") }
    if let label = hour.label { parts.append(label) }
    return parts.joined(separator: " · ")
  }

  private var accessibleValue: String {
    if let active {
      let text = readout(active)
      if !text.isEmpty { return text }
    }
    if let peak { return peak }
    return hours.allSatisfy(\.none) ? "No activity" : "Active"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ZStack {
        TileDay(hours: hours, color: color, bins: max(hours.count, 30), onRed: false, picked: picked)
        if readable {
          ChartHold(count: hours.count) { at in
            if let at {
              finger = true
              holding = true
              picked = at
            } else {
              finger = false
              holding = false
              picked = nil
            }
          }
        }
      }
      .frame(height: height)
      .overlay {
        if let picked, let active, !readout(active).isEmpty {
          GeometryReader { room in
            let pitch = room.size.width / max(1, CGFloat(hours.count) - 0.5)
            let x = (CGFloat(picked) + 0.25) * pitch
            Path { path in
              path.move(to: CGPoint(x: x, y: 0))
              path.addLine(to: CGPoint(x: x, y: room.size.height))
            }
            .stroke(.primary.opacity(0.25), lineWidth: 1)
            Circle()
              .fill(.primary.opacity(0.22))
              .frame(width: 14, height: 14)
              .position(x: x, y: room.size.height / 2)
            CalloutPill(text: readout(active), x: x, width: room.size.width)
          }
          .allowsHitTesting(false)
        }
      }
      .sensoryFeedback(.selection, trigger: picked) { _, now in finger && now != nil }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(title)
      .accessibilityValue(accessibleValue)
      .accessibilityAdjustableAction { direction in
        guard readable, !hours.isEmpty else { return }
        switch direction {
        case .increment:
          picked = picked.map { min(hours.count - 1, $0 + 1) } ?? (hours.count - 1)
        case .decrement:
          picked = picked.map { max(0, $0 - 1) } ?? (hours.count - 1)
        @unknown default: break
        }
      }
      if hours.contains(where: { $0.label != nil }) { TileLabels(hours: hours) }
      if let peak {
        Text(peak).font(.footnote.weight(.medium)).foregroundStyle(.secondary).monospacedDigit()
      }
    }
    .zIndex(picked != nil ? 1 : 0)
    .onChange(of: activeCard) { if !activeCard { picked = nil } }
    .onDisappear {
      if finger { holding = false }
      finger = false
      picked = nil
    }
  }
}

// What happened in some hours of a day, written under them: before noon of its width from the hour on, after it up to the hour.
private struct TileLabels: View {
  let hours: [WallTile.Hour]
  @ScaledMetric(relativeTo: .subheadline) private var height = 20.0

  var body: some View {
    GeometryReader { room in
      ForEach(Array(hours.enumerated()), id: \.offset) { at, hour in
        if let label = hour.label {
          let late = at >= hours.count / 2
          let along = room.size.width * CGFloat(late ? at + 1 : at) / CGFloat(hours.count)
          Text(label).font(.subheadline.weight(.medium)).foregroundStyle(.secondary).lineLimit(1)
            .frame(width: late ? along : room.size.width - along, alignment: late ? .trailing : .leading)
            .offset(x: late ? 0 : along)
        }
      }
    }
    .frame(height: height)
  }
}

// The system's own Paste, which reads the clipboard without asking first, as wide as it is given.
private struct WidePaste: UIViewRepresentable {
  final class Target: UIView {
    var take: (String) -> Void = { _ in }

    override func canPaste(_ itemProviders: [NSItemProvider]) -> Bool { true }

    override func paste(itemProviders: [NSItemProvider]) {
      guard let first = itemProviders.first else { return take("") }
      _ = first.loadObject(ofClass: String.self) { @Sendable text, _ in
        Task { @MainActor in self.take(text ?? "") }
      }
    }
  }

  let ink: UIColor
  let tint: UIColor
  let take: (String) -> Void

  func makeUIView(context: Context) -> Target {
    let target = Target()
    target.pasteConfiguration = UIPasteConfiguration(forAccepting: String.self)
    let look = UIPasteControl.Configuration()
    look.baseBackgroundColor = tint
    look.baseForegroundColor = ink
    look.cornerStyle = .capsule
    look.displayMode = .labelOnly
    let control = UIPasteControl(configuration: look)
    control.target = target
    control.maximumContentSizeCategory = .accessibilityLarge
    control.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    target.addSubview(control)
    return target
  }

  func updateUIView(_ target: Target, context: Context) {
    target.take = take
    (target.subviews.first as? UIPasteControl)?.isEnabled = context.environment.isEnabled
  }
}

// An opened tile's question and failure. In the sheet they stand on the cards, as further out they would take the sheet down; in place they stand on the whole page, as a fold moves the cards to another half and closes what stands on them. Once for all cards, for the one that asked.
private struct TileAlerts: ViewModifier {
  let tile: WallTile?
  // Watched, or a failure that comes while nothing else changes is never shown.
  @ObservedObject var props: WallProps
  @Binding var asking: String?
  let shows: Bool

  func body(content: Content) -> some View {
    content
      .alert(tile?.removal?.question ?? "", isPresented: Binding(get: { shows && asking != nil }, set: { if !$0 { asking = nil } }), presenting: tile) { tile in
        Button(props.cancel, role: .cancel) {}
        if let removal = tile.removal {
          Button(removal.label, role: .destructive) { props.onRemove(["act": removal.id, "tile": tile.id]) }
        }
      }
      .alert(props.failure, isPresented: Binding(get: { shows && !props.failure.isEmpty }, set: { if !$0 { props.onDismiss([:]) } })) {
        Button(props.okay) {}
      }
  }
}

// How tall the card in sight is with all of it shown.
private struct CardHeight: PreferenceKey {
  static let defaultValue: CGFloat? = nil
  static func reduce(value: inout CGFloat?, nextValue: () -> CGFloat?) { value = nextValue() ?? value }
}

// The opened cards in the order the wall shows, paged sideways with the finger.
private struct OpenedPager: View {
  let peers: [WallTile]
  let current: WallTile
  @ObservedObject var props: WallProps
  @Binding var asking: String?
  let close: (() -> Void)?
  let pick: (String) -> Void
  let swipe: (String) -> Void

  private var index: Int? { peers.firstIndex { $0.id == current.id } }
  private var askedTile: WallTile? { peers.first { $0.id == asking } }

  var body: some View {
    PagerScroll(
      peers: peers, current: current, props: props, asking: $asking,
      close: close, swipe: swipe, position: ScrollPosition(id: current.id)
    )
    .accessibilityAction(.escape) { close?() }
    .accessibilityActions {
      if let index, index > 0 { Button("Previous, \(peers[index - 1].name)") { pick(peers[index - 1].id) } }
      if let index, index + 1 < peers.count { Button("Next, \(peers[index + 1].name)") { pick(peers[index + 1].id) } }
    }
    .modifier(TileAlerts(tile: askedTile, props: props, asking: $asking, shows: close == nil))
  }
}

private struct PagerScroll: View {
  let peers: [WallTile]
  let current: WallTile
  @ObservedObject var props: WallProps
  @Binding var asking: String?
  let close: (() -> Void)?
  let swipe: (String) -> Void
  // It starts at the opened card, so none before it is built.
  @State var position: ScrollPosition
  @State private var holding = false
  @State private var heights: [String: CGFloat] = [:]
  // The card most of which is in sight, so the sheet takes its height once, while the finger still brings it in.
  @State private var ahead: String?
  // Only user drags report a new card at rest; initial layout, detent changes and folds re-anchor on `current`.
  @State private var swiping = false

  private func anchor(_ id: String) {
    withTransaction(.still) { position.scrollTo(id: id) }
  }

  var body: some View {
    ScrollView(.horizontal) {
      LazyHStack(spacing: 0) {
        ForEach(peers) { peer in
          OpenedTile(
            tile: peer, active: peer.id == current.id, props: props, asking: $asking, holding: $holding,
            close: close, measured: { heights[peer.id] = $0 }
          )
          .containerRelativeFrame(.horizontal)
          .accessibilityHidden(peer.id != current.id)
          .id(peer.id)
        }
      }
      .scrollTargetLayout()
    }
    .scrollIndicators(.hidden)
    .pagesByFinger()
    .scrollPosition($position)
    .scrollDisabled(holding || asking != nil || peers.count < 2)
    .clipped()
    .preference(key: CardHeight.self, value: heights[ahead ?? current.id])
    .onScrollTargetVisibilityChange(idType: String.self, threshold: 0.51) { ids in if swiping, let id = ids.first { ahead = id } }
    .onScrollPhaseChange { _, phase in
      switch phase {
      case .interacting, .decelerating:
        swiping = true
      case .idle:
        let landed = position.viewID(type: String.self)
        let wasSwiping = swiping
        swiping = false
        if wasSwiping, let landed, landed != current.id, peers.contains(where: { $0.id == landed }) {
          swipe(landed)
        } else {
          ahead = nil
          anchor(current.id)
        }
      default:
        break
      }
    }
    .onAppear { anchor(current.id) }
    // Once the cards have their new width, else the last one would stop short of its place.
    .onScrollGeometryChange(for: CGFloat.self) { $0.contentSize.width } action: { _, width in
      if width > 0, !swiping { anchor(current.id) }
    }
    .onChange(of: current.id) { _, now in
      holding = false
      ahead = nil
      if !swiping { anchor(now) }
    }
    .onChange(of: peers.map(\.id)) {
      if !swiping { anchor(current.id) }
    }
  }
}

// The strip the screen keeps beside a sheet, and how far above the sheet's foot what the system draws there ends.
private struct Clock {
  var strip = EdgeInsets()
  var foot: CGFloat = .infinity
}

// The row at the top of each card once a finger has moved it, so the card a fold builds anew starts there.
private final class CardPlaces {
  var rows: [String: String] = [:]
}

private extension EnvironmentValues {
  @Entry var clock = Clock()
  @Entry var places: CardPlaces?
}

// A card's rows. Once one of them would reach under the clock, at rest or scrolled, all of them stand clear of its strip. Decided while laying out, so a card has one height from the start.
private struct CardRows: Layout {
  let clock: Clock
  // The card's own margins beside and under its rows.
  let side, foot, spacing: CGFloat

  private func rows(_ views: Subviews, _ width: CGFloat?, from x: CGFloat = 0) -> [CGRect] {
    var y: CGFloat = 0
    return views.map { view in
      let size = view.sizeThatFits(ProposedViewSize(width: width, height: nil))
      defer { y += size.height + spacing }
      return CGRect(origin: CGPoint(x: x, y: y), size: size)
    }
  }

  private func clear(_ views: Subviews, _ width: CGFloat?) -> [CGRect] {
    // A sheet on its way asks how tall it is before it has a width, and would stand too tall for a moment.
    guard let width, width > clock.strip.leading + clock.strip.trailing else { return rows(views, nil) }
    let full = rows(views, width)
    let height = foot + (full.last?.maxY ?? 0)
    let covered = full.contains { row in
      height - row.minY > clock.foot && (side < clock.strip.leading || row.maxX - side > width - clock.strip.trailing)
    }
    return covered ? rows(views, width - clock.strip.leading - clock.strip.trailing, from: clock.strip.leading) : full
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = clear(subviews, proposal.width)
    return CGSize(width: proposal.width ?? rows.map(\.maxX).max() ?? 0, height: rows.last?.maxY ?? 0)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (view, row) in zip(subviews, clear(subviews, bounds.width)) {
      view.place(at: CGPoint(x: bounds.minX + row.minX, y: bounds.minY + row.minY), proposal: ProposedViewSize(row.size))
    }
  }
}

// The same rows in a sheet or beside the wall. Only the latter has a close button.
private struct OpenedTile: View {
  let tile: WallTile
  let active: Bool
  @ObservedObject var props: WallProps
  @Binding var asking: String?
  @Binding var holding: Bool
  let close: (() -> Void)?
  let measured: (CGFloat) -> Void
  @Environment(\.dynamicTypeSize) private var text
  @Environment(\.clock) private var clock
  @Environment(\.places) private var places
  @State private var place = ScrollPosition(idType: String.self)
  private var spacing: CGFloat { close == nil ? 16 : 12 }
  private var side: CGFloat { close == nil ? 20 : 24 }
  private var foot: CGFloat { close == nil ? 36 : 20 }
  private let head: CGFloat = 20

  var body: some View {
    ScrollView { page.onGeometryChange(for: CGFloat.self) { $0.size.height.rounded(.up) + head } action: { measured($0) } }
      .contentMargins(.top, head, for: .scrollContent)
      .scrollPosition($place, anchor: .top)
      .onAppear(perform: resume)
      // A fold gives a card that stays another width, and may leave it no room to scroll until the next.
      .onScrollGeometryChange(for: CGFloat.self) { $0.containerSize.width } action: { _, _ in resume() }
      // Chosen anew while it still stood beside the last one.
      .onChange(of: active) { if active, places?.rows[tile.id] == nil { place.scrollTo(edge: .top) } }
      .onScrollPhaseChange { before, _ in
        if before == .interacting || before == .decelerating { places?.rows[tile.id] = place.viewID(type: String.self) }
      }
      .scrollIndicators(.hidden)
      .scrollBounceBehavior(.basedOnSize)
      .scrollDisabled(holding)
  }

  private func resume() {
    if let row = places?.rows[tile.id] { place.scrollTo(id: row, anchor: .top) }
  }

  private var page: some View {
    // In place the largest card, with both its peaks and its buttons, just fits.
    CardRows(clock: clock, side: side, foot: foot, spacing: spacing) {
      ForEach(tile.card) { row in content(row.content).id(row.id) }
    }
    .scrollTargetLayout()
    .frame(maxWidth: .infinity, alignment: .topLeading)
    .padding(.bottom, foot)
    .padding(.horizontal, side)
  }

  @ViewBuilder
  private func content(_ row: WallTile.Row.Content) -> some View {
    switch row {
    case .name:
      HStack(spacing: 12) {
        TileIcon(icon: tile.icon, side: 44, squared: tile.badge != nil)
        Text(tile.name).font(.title2.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.75).accessibilityAddTraits(.isHeader)
        if let close {
          Spacer(minLength: 0)
          Button(role: .close, action: close).buttonStyle(.bordered).buttonBorderShape(.circle).labelStyle(.iconOnly).controlSize(.large).tint(.secondary)
        }
      }
    case .figure:
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        Text(tile.figure).font(.figure(84)).tracking(-84 * 0.036)
        Text(tile.words).font(.title2.weight(.semibold)).foregroundStyle(Color.primary)
      }
      .lineLimit(1).minimumScaleFactor(0.5).foregroundStyle(tile.tone)
    case .cause(let text):
      Text(text).font(.body.weight(.medium)).lineLimit(4)
    case .facts(let items):
      VStack(spacing: 8) {
        ForEach(items, id: \.label) { fact in
          LabeledContent { Text(fact.value).foregroundStyle(.primary) } label: { Text(fact.label).foregroundStyle(.secondary) }
            .font(.subheadline)
        }
      }
    case let .day(title, height, peak, measure):
      OpenedDay(hours: measure.map { tile.measures[$0] } ?? tile.hours, color: tile.color, height: height, peak: peak, title: title, activeCard: active, holding: $holding)
    case let .measure(name, value, symbol):
      HStack(spacing: 8) {
        if let symbol { Image(systemName: symbol).foregroundStyle(.secondary).accessibilityHidden(true) }
        valued(name, value)
      }
      .font(.headline)
    case let .share(index, gap):
      let part = tile.parts[index]
      HStack(spacing: 12) {
        if let icon = part.icon { TileIcon(icon: icon, side: 28) }
        VStack(spacing: 4) {
          valued(part.name, part.value).font(.callout)
          ShareBar(share: part.share, color: part.color ?? tile.color).frame(height: 8)
        }
      }
      .padding(.top, gap.map { $0 - spacing } ?? 0)
      .accessibilityElement(children: .combine)
    case let .actions(takes, link, alone):
      HStack(spacing: 8) {
        ForEach(tile.acts) { act in
          ActButton(act: act, tile: tile, props: props) {
            Text(act.label).font(.headline).frame(maxWidth: .infinity, minHeight: 34)
          }
        }
        if takes { paste.disabled(props.running) }
        if let link, let address = URL(string: link.url) {
          Link(destination: address) {
            Label(link.label, systemImage: link.symbol).font(.headline).foregroundStyle(Color(token: props.ink) ?? .white)
              .frame(maxWidth: .infinity, minHeight: 34)
          }
          .buttonStyle(.borderedProminent)
          .tint(Color(token: props.accent))
        }
        if let removal = tile.removal { remove(removal, alone: alone).disabled(props.running) }
      }
      .buttonBorderShape(.capsule)
      .controlSize(.large)
    }
  }

  // A name at the start, on as many lines as it needs, and its value at the end. The largest text leaves no room for both, so the value stands under the name.
  private func valued(_ name: String, _ value: String) -> some View {
    let layout = text.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
      : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
    return layout {
      Text(name).frame(maxWidth: .infinity, alignment: .leading)
      Text(value).monospacedDigit().lineLimit(text.isAccessibilitySize ? nil : 1).layoutPriority(1)
    }
  }

  private var paste: some View {
    WidePaste(ink: UIColor(Color(token: props.ink) ?? .white), tint: UIColor(Color(token: props.accent) ?? .accentColor)) { text in
      props.onAct(["action": "paste", "pasted": text, "tile": tile.id])
    }
    .frame(maxWidth: .infinity)
    // A label that does not fit leaves it blank and off.
    .frame(height: text.isAccessibilitySize ? 84 : 50)
    // Its colours are given once.
    .id("\(props.accent) \(tile.id)")
  }

  // Beside another button it is its symbol alone.
  private func remove(_ removal: WallTile.Removal, alone: Bool) -> some View {
    Button(role: .destructive) { asking = tile.id } label: {
      Group {
        if alone { Text(removal.label).frame(maxWidth: .infinity) } else { Image(systemName: removal.symbol) }
      }
      .font(.headline).frame(minWidth: 22, minHeight: alone ? 34 : 22)
    }
    .buttonStyle(.bordered)
    .tint(WallTile.Health.broken.tone)
    .accessibilityLabel(removal.label)
  }
}
