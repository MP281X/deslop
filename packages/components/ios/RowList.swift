import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

// One row, decoded from its own JSON only when it is drawn. Every word, state and action is data, so thousands cost nothing until they are on screen.
struct RowContent: Decodable, Equatable {
  struct Act: Decodable, Equatable, Identifiable {
    enum Place: String, Decodable { case menu, swipe, button }

    let id: String
    let label: String
    let symbol: String
    var destructive: Bool?
    var disabled: Bool?
    // Behind a long press alone, also under a swipe, or as a button standing in the row.
    var place: Place?
    // What VoiceOver reads, such as `Allow nora`.
    var spoken: String?
    // Whether this is the answer a pair leads with, such as Allow beside Deny; none on an act that stands alone.
    var leads: Bool?
  }

  struct Chart: Decodable, Equatable {
    // Each a fraction of the chart's height; one not read leaves the line open.
    let points: [Double?]
    // The points in the tone, by their index; all of them without it.
    var toned: [Int]?
    var tone: String?
    // Bars across the row under its words; else a line at its end.
    var bars: Bool?
  }

  // Where a part lies within the whole, such as a span within its run.
  struct Span: Decodable, Equatable {
    let from: Double
    let to: Double
    var tone: String?
  }

  let title: String
  var mark: ItemMark?
  var markSize: Double?
  // A line under the title: a state in its tone, then a quiet rest.
  var line: String?
  var lineTone: String?
  var rest: String?
  // A small logo that leads the line.
  var lineMark: ItemMark?
  var value: String?
  var valueTone: String?
  var end: ItemMark?
  var chart: Chart?
  var span: Span?
  // How far a tile was read.
  var progress: Double?
  // What VoiceOver reads in place of the row's words.
  var label: String?
  // The words a search matched, lit in the title and the line.
  var found: [String]?
  var acts: [Act]?
  // New to the person: a dot in the app's tint before the title, whose room is kept even when false, so titles start on one edge.
  var fresh: Bool?
  var dimmed: Bool?
  // A write on the row is in flight.
  var pending: Bool?
  var strong: Bool?
  // Opens nothing.
  var still: Bool?
  // Leads out of the app.
  var leaves: Bool?
  var lines: Int?
}

// A row by its id and its JSON, which stays the same text while nothing on the row changed.
struct RowRef: Equatable, Identifiable {
  let id: String
  // Its part of the list's one text, never a copy.
  let source: Substring

  // Every row as one text, a line each: the id, a tab and the row's JSON, which holds neither. Thousands cross from JavaScript as one value, and the same text means nothing changed.
  static func rows(_ feed: String) -> [RowRef] {
    var text = feed
    text.makeContiguousUTF8()
    let ends = text.utf8.withContiguousStorageIfAvailable { bytes -> [(start: Int, tab: Int, end: Int)] in
      guard let base = bytes.baseAddress else { return [] }
      var found: [(start: Int, tab: Int, end: Int)] = []
      var start = 0
      while start < bytes.count {
        let line = memchr(base + start, 0x0A, bytes.count - start).map { base.distance(to: $0.assumingMemoryBound(to: UInt8.self)) }
        let end = line ?? bytes.count
        if let tab = memchr(base + start, 0x09, end - start) {
          found.append((start, base.distance(to: tab.assumingMemoryBound(to: UInt8.self)), end))
        }
        start = end + 1
      }
      return found
    }
    let utf8 = text.utf8
    return (ends ?? []).map { row in
      let tab = utf8.index(utf8.startIndex, offsetBy: row.tab)
      return RowRef(
        id: String(text[utf8.index(utf8.startIndex, offsetBy: row.start)..<tab]),
        source: text[utf8.index(after: tab)..<utf8.index(utf8.startIndex, offsetBy: row.end)])
    }
  }
}

extension RowRef {
  // The pictures many rows share, sent once: a line each, its name and where it is.
  static func pictures(_ feed: String) -> [String: String] {
    Dictionary(rows(feed).map { ($0.id, String($0.source)) }, uniquingKeysWith: { first, _ in first })
  }
}

struct RowSection: Decodable, Equatable, Identifiable {
  enum Shown: String, Decodable { case narrow, wide }

  struct Tiles: Decodable, Equatable {
    let narrow: Int
    let wide: Int
    // Width over height.
    let shape: Double
    // The first tile stands two columns wide, such as the chapter being read.
    var leads: Bool?
  }

  let id: String
  var title: String?
  var note: String?
  // How many of the list's rows are its own, in order.
  let count: Int
  // The app's own drawing leads its rows: the next of the list's children.
  var drawn: Bool?
  // The drawing stands over the rows on the page itself, without a card.
  var bare: Bool?
  var tiles: Tiles?
  // Only where the page has one column, or only where it has two; else in both.
  var shown: Shown?
}

struct RowLead: Decodable, Equatable {
  let title: String
  var line: String?
  var lineTone: String?
  var tone: String?
}

final class RowListProps: UIBaseViewProps {
  @Field var rows = ""
  @Field var pictures = ""
  @Field var sections = ""
  @Field var lead = ""
  @Field var selected = ""
  // What the list shows, such as one app's runs: another place starts at its own top.
  @Field var place = ""
  @Field var refreshes = false
  // On the page itself, without cards or lines between its rows, each led by a large picture.
  @Field var plain = false
  // More rows follow the last one, asked for as it nears.
  @Field var more = false
  @Field var accent = ""
  @Field var error = ""
  @Field var healthy = ""
  @Field var warning = ""
  var onOpen = EventDispatcher()
  var onAct = EventDispatcher()
  var onWants = EventDispatcher()
  var onLost = EventDispatcher()
  var onRefresh = EventDispatcher()
  var onMore = EventDispatcher()

  var inks: AppInks { AppInks(accent: accent, error: error, healthy: healthy, warning: warning) }
}

extension AppInks {
  // From a view's props; an ink not given is the shared one.
  init(accent: String, error: String, healthy: String, warning: String) {
    let shared = AppInks(accent: Color(token: accent) ?? .primary)
    self.init(
      accent: shared.accent, error: Color(token: error) ?? shared.error, healthy: Color(token: healthy) ?? shared.healthy,
      warning: Color(token: warning) ?? shared.warning)
  }
}

// A list fed with data: only the rows on screen are decoded and drawn, and a change redraws only the rows whose data changed. Between its rows stand the app's own drawings, such as a chart.
struct RowListView: ExpoSwiftUI.View {
  @ObservedObject var props: RowListProps
  @State private var blocks: [Block] = []
  @State private var lead: RowLead?
  @State private var pictures: [String: String] = [:]
  @State private var wants: ItemWants?
  @State private var position = ReadingPosition()
  // What the rows show: another place starts at its own top.
  @State private var place: String?
  // The row just tapped, until the screen has opened it.
  @State private var opening: String?
  // Counts the taps on the row already open.
  @State private var again = 0
  // The row the screen last opened, so a list that comes back on screen opens nothing again.
  @State private var opened: String?
  @Environment(\.pagePose) private var pose
  @Environment(\.pageReturns) private var returns
  @Environment(\.readingPosition) private var outer
  @Environment(\.paneDrawer) private var drawer
  @Environment(\.paneShown) private var shown
  @Environment(\.paneBeside) private var beside
  @Environment(\.horizontalSizeClass) private var width
  @Environment(\.defaultMinListRowHeight) private var rowHeight
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  init(props: RowListProps) {
    self.props = props
  }

  struct Block: Identifiable, Equatable {
    let section: RowSection
    let rows: [RowRef]
    // Which of the list's children it draws.
    let drawing: Int?
    var id: String { section.id }
  }

  private struct Feed: Equatable {
    let rows: String
    let sections: String
    let lead: String
    let place: String
  }

  // The sections with their own rows, or none while the props are still arriving.
  private static func blocks(_ feed: Feed) -> [Block]? {
    guard let sections = try? JSONDecoder().decode([RowSection].self, from: Data(feed.sections.utf8)) else { return nil }
    let rows = RowRef.rows(feed.rows)
    var at = 0
    var drawings = 0
    return sections.map { section in
      let end = min(at + section.count, rows.count)
      let drawing = section.drawn == true ? drawings : nil
      defer {
        at = end
        if drawing != nil { drawings += 1 }
      }
      return Block(section: section, rows: Array(rows[at..<end]), drawing: drawing)
    }
  }

  private func take(_ feed: Feed) {
    guard let next = Self.blocks(feed) else { return }
    lead = feed.lead.isEmpty ? nil : try? JSONDecoder().decode(RowLead.self, from: Data(feed.lead.utf8))
    // A row or a few that come or go move; another list altogether stands there at once.
    let few = !blocks.isEmpty && abs(count(blocks) - count(next)) <= 12 && blocks.map(\.id) == next.map(\.id)
    withAnimation(few && !reduceMotion ? .smooth(duration: 0.3) : nil) { blocks = next }
    if let place, place != feed.place { (outer ?? position).start(animated: false) }
    place = feed.place
    noteRows()
  }

  private struct Pose: Equatable {
    let wide: Bool
    let width: UserInterfaceSizeClass?
  }

  // Tells whoever keeps the reading place which rows each line holds now.
  private func noteRows() {
    let lead: [RowPlaces.Section] = self.lead == nil ? [] : [(id: "", lines: [[]])]
    let shown = blocks.filter { isShown($0.section) }
    let wide = wide
    (outer ?? position).rows = RowPlaces {
      lead
        + shown.map { block in
          let drawn: [[String]] = Self.drawsRow(block) ? [[]] : []
          guard let tiles = block.section.tiles else { return (id: block.id, lines: drawn + block.rows.map { [$0.id] }) }
          // Its drawing's row, or the edge's.
          let lines = TileLine.lines(block.rows, columns: wide ? tiles.wide : tiles.narrow, leads: tiles.leads == true)
          return (id: block.id, lines: [[]] + lines.map { $0.tiles.map(\.id) })
        }
    }
  }

  // Whether the app's drawing takes the section's first row, rather than its header.
  private static func drawsRow(_ block: Block) -> Bool { block.drawing != nil && block.section.bare != true }

  private func count(_ blocks: [Block]) -> Int { blocks.reduce(0) { $0 + $1.rows.count } }

  private var hasTiles: Bool { blocks.contains { $0.section.tiles != nil } }

  private var wide: Bool { pose?.wide ?? false }

  private func isShown(_ section: RowSection) -> Bool {
    switch section.shown {
    case .narrow: !wide
    case .wide: wide
    case nil: true
    }
  }

  var body: some View {
    List {
      if let lead {
        Section { PageLead(lead: lead, inks: props.inks).padding(.horizontal, props.plain ? 8 : 0).bareRow() }
      }
      ForEach(blocks.filter { isShown($0.section) }) { block in section(block) }
      if props.more {
        Section {
          ProgressView().frame(maxWidth: .infinity).bareRow()
            .onAppear { props.onMore([:]) }
            .id("more \(count(blocks))")
        }
      }
    }
    // Only the edges of tiles are lower than a row, whose own height `RowCell` then keeps.
    .environment(\.defaultMinListRowHeight, hasTiles ? 1 : rowHeight)
    .modifier(ListLook(plain: props.plain, alone: pose == nil))
    .modifier(PageMargins())
    .modifier(Refreshes(enabled: props.refreshes) { props.onRefresh([:]) })
    .onChange(of: returns) { (outer ?? position).start(animated: !reduceMotion) }
    // Inside a split, its column keeps the reading place; alone, the list keeps its own across a fold.
    .background { if outer == nil { ListPlace(position: position, leads: pose?.across != false) } }
    .onChange(of: Pose(wide: wide, width: width)) {
      if outer == nil { position.save() }
      noteRows()
    }
    // The screen opened another row: the portrait drawer closes over the detail beside it, and folded its detail comes over the list.
    .onChange(of: props.selected, initial: true) { _, selected in
      guard selected != opened else { return }
      if opened != nil { drawer?.wrappedValue = .detailOnly }
      opened = selected
      // Beside the list a row may be shown before any tap; only one tapped is still open once folded.
      if selected.isEmpty {
        // The screen closed what was open, such as for the notes of one of its tags: the folded list shows again.
        if !beside { shown?.wrappedValue = .sidebar }
      } else if !beside || selected == opening {
        shown?.wrappedValue = .detail
      }
      opening = nil
    }
    // The one already open comes back over the folded list, or from under the drawer.
    .onChange(of: again) {
      shown?.wrappedValue = .detail
      drawer?.wrappedValue = .detailOnly
    }
    // Back, folded: nothing is open any more.
    .onChange(of: shown?.wrappedValue) { before, column in
      if before == .detail, column == .sidebar, !beside, !props.selected.isEmpty { props.onOpen(["selection": []]) }
    }
    .environment(\.itemPictures, pictures)
    .onChange(of: props.pictures, initial: true) { pictures = RowRef.pictures($1) }
    .environment(\.itemWants, wants)
    .environment(\.itemLost, ItemLost { [props] in props.onLost(["id": $0, "picture": $1]) })
    .onChange(of: Feed(rows: props.rows, sections: props.sections, lead: props.lead, place: props.place), initial: true) { take($1) }
    .onAppear { if wants == nil { wants = ItemWants { [props] keys in props.onWants(["keys": keys]) } } }
  }

  @ViewBuilder
  private func section(_ block: Block) -> some View {
    Section {
      if block.section.bare != true { drawing(block) }
      if let tiles = block.section.tiles {
        // iOS rounds a section's first and last rows, which would cut the outer tiles' corners.
        if !Self.drawsRow(block) { TilesEdge() }
        ForEach(TileLine.lines(block.rows, columns: wide ? tiles.wide : tiles.narrow, leads: tiles.leads == true)) { line in
          TileLineView(line: line, shape: tiles.shape, inks: props.inks, send: send).equatable()
            .padding(.bottom, 10).bareRow()
        }
        TilesEdge()
      } else if props.plain {
        // Each look has its own loop: a choice inside one makes the list build every row to count them.
        ForEach(block.rows) { row in
          let selected = row.id == props.selected
          PlainRow(row: row, selected: selected, inks: props.inks, send: send).equatable()
            .environment(\.itemId, row.id)
            .listRowBackground(selected ? OpenRowFill().clipShape(.rect(cornerRadius: 16)).padding(.horizontal, 10) : nil)
            .listRowInsets(EdgeInsets(top: 11, leading: 20, bottom: 11, trailing: 20)).listRowSeparator(.hidden)
        }
      } else {
        ForEach(block.rows) { row in
          let selected = row.id == props.selected
          RowCell(row: row, selected: selected, inks: props.inks, send: send).equatable()
            .environment(\.itemId, row.id)
            .frame(minHeight: hasTiles ? 30 : nil)
            .listRowBackground(selected ? OpenRowFill() : nil)
            // A bar already parts its row from the next.
            .listRowSeparator(RowDecoder.row(row)?.span == nil ? .automatic : .hidden)
        }
      }
    } header: {
      if block.section.bare == true {
        // A header has no card, whose rounded corners would clip what runs to the edge.
        drawing(block).font(.body).foregroundStyle(.primary).textCase(nil).listRowInsets(EdgeInsets())
      } else if let title = block.section.title {
        HStack {
          Text(title)
          if let note = block.section.note {
            Spacer()
            Text(note).monospacedDigit()
          }
        }
        .accessibilityElement(children: .combine)
      }
    }
  }

  @ViewBuilder
  private func drawing(_ block: Block) -> some View {
    if let at = block.drawing, let children = props.children, children.indices.contains(at) {
      let view: any View = children[at].childView
      AnyView(view)
    }
  }

  private func open(_ id: String) {
    // A row that did not change keeps the closure it was first drawn with, so only state may be touched here, never the pose.
    if id == props.selected { again += 1 } else { opening = id }
    props.onOpen(["selection": [id]])
  }

  private var send: RowSend {
    RowSend(open: open, act: { [props] in props.onAct(["row": $0, "act": $1]) })
  }
}

// The open row's fill. The list draws a row's background once and hands it a stale appearance as the phone turns light or dark, so it follows the window's.
private struct OpenRowFill: UIViewRepresentable {
  final class Fill: UIView {
    private var follows: (any UITraitChangeRegistration)?

    override func willMove(toWindow next: UIWindow?) {
      super.willMove(toWindow: next)
      if let follows { window?.unregisterForTraitChanges(follows) }
      follows = next?.registerForTraitChanges([UITraitUserInterfaceStyle.self]) { [weak self] (window: UIWindow, _) in
        self?.fill(window)
      }
      if let next { fill(next) }
    }

    private func fill(_ window: UIWindow) {
      backgroundColor = .systemGray4.resolvedColor(with: window.traitCollection)
    }
  }

  func makeUIView(context: Context) -> Fill { Fill() }

  func updateUIView(_ view: Fill, context: Context) {}
}

// What a row asks of the screen; never a reason to redraw it.
struct RowSend {
  let open: (String) -> Void
  let act: (String, String) -> Void
}

// The one thing a page says first, large, and the line under it in its state's tone.
struct PageLead: View {
  let lead: RowLead
  let inks: AppInks

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(lead.title)
        .font(.largeTitle.bold())
        .foregroundStyle(inks.style(lead.tone))
        .contentTransition(.numericText())
        .lineLimit(2)
        .minimumScaleFactor(0.8)
        .accessibilityAddTraits(.isHeader)
      if let line = lead.line {
        Text(line).font(.subheadline).foregroundStyle(inks.style(lead.lineTone, else: .secondary))
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    // Clear of the corners iOS rounds off a section, which would cut the first letters.
    .padding(.horizontal, 12)
  }
}

extension View {
  // A row with no card of its own, on the page's margin.
  func bareRow() -> some View {
    listRowBackground(Color.clear).listRowInsets(EdgeInsets()).listRowSeparator(.hidden)
  }
}

// A page's list ends clear of the screen's foot and shows no scroll bar beside the sidebar; in a split it keeps the system's margins.
private struct PageMargins: ViewModifier {
  @Environment(\.pagePose) private var pose

  func body(content: Content) -> some View {
    if let pose {
      content.contentMargins(.top, 0, for: .scrollContent).contentMargins(.bottom, pose.foot, for: .scrollContent)
        .scrollIndicators(.hidden)
    } else {
      content
    }
  }
}

private struct ListLook: ViewModifier {
  let plain: Bool
  let alone: Bool

  func body(content: Content) -> some View {
    if plain {
      content.listStyle(.plain).listSectionSpacing(0)
    } else {
      content.listStyle(.insetGrouped).listSectionSpacing(alone ? .compact : .custom(12))
    }
  }
}

private struct Refreshes: ViewModifier {
  let enabled: Bool
  let ask: () -> Void

  func body(content: Content) -> some View {
    if enabled {
      // What the list shows streams its own changes, so a pull only asks again and lets the spinner be seen to land.
      content.refreshable {
        ask()
        try? await Task.sleep(for: .milliseconds(600))
      }
    } else {
      content
    }
  }
}

// MARK: A row

private struct RowCell: View, Equatable {
  let row: RowRef
  let selected: Bool
  let inks: AppInks
  let send: RowSend
  @Environment(\.dynamicTypeSize) private var typeSize

  static func == (one: RowCell, other: RowCell) -> Bool {
    one.row == other.row && one.selected == other.selected && one.inks == other.inks
  }

  var body: some View {
    if let content = RowDecoder.row(row) {
      let acts = content.acts ?? []
      let buttons = acts.filter { $0.place == .button }
      let swiped = acts.filter { $0.place == .swipe }
      HStack(spacing: 12) {
        if content.still == true {
          words(content)
        } else {
          Button { send.open(row.id) } label: { words(content).contentShape(.rect) }.foregroundStyle(.primary)
            .accessibilityAddTraits(selected ? .isSelected : [])
        }
        ForEach(buttons) { act in RowButton(act: act, inks: inks) { send.act(row.id, act.id) } }
      }
      .opacity(content.pending == true || content.dimmed == true ? 0.5 : 1)
      .disabled(content.pending == true)
      .swipeActions(edge: .trailing, allowsFullSwipe: true) {
        ForEach(swiped) { act in
          Button(act.label, systemImage: act.symbol, role: act.destructive == true ? .destructive : nil) { send.act(row.id, act.id) }
            .tint(act.destructive == true ? .red : Color(uiColor: .systemGray))
            .disabled(act.disabled == true)
        }
      }
      .modifier(RowMenu(acts: acts.filter { $0.place != .button }) { send.act(row.id, $0) })
    } else {
      // Data this build cannot read: the row keeps its place and says nothing.
      Color.clear.frame(height: 24)
    }
  }

  private var stacks: Bool { typeSize.isAccessibilitySize }

  private func words(_ content: RowContent) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      let side = stacks ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6)) : AnyLayout(HStackLayout(spacing: 12))
      side {
        HStack(spacing: 12) {
          if let fresh = content.fresh {
            Circle().fill(inks.accent).frame(width: 8, height: 8).opacity(fresh ? 1 : 0).accessibilityHidden(true)
          }
          if let mark = content.mark { ItemMarkView(mark: mark, size: content.markSize ?? 28) }
          VStack(alignment: .leading, spacing: 2) {
            Text(lit(content.title, content.found)).fontWeight(content.strong == true ? .semibold : nil)
              .lineLimit(stacks ? nil : content.lines ?? 1)
            if content.line != nil || content.rest != nil { line(content) }
          }
        }
        // Takes only what the words leave: a long value is cut before it squeezes a short title.
        if !stacks { Spacer(minLength: 0).layoutPriority(-1) }
        if let chart = content.chart, chart.bars != true {
          RowChart(chart: chart, inks: inks).frame(width: 110, height: 30)
        }
        if let value = content.value {
          Text(value).foregroundStyle(inks.style(content.valueTone, else: .secondary)).monospacedDigit()
            .lineLimit(stacks ? nil : 1)
        }
        if let end = content.end { ItemMarkView(mark: end, size: 40) }
        if content.leaves == true {
          Image(systemName: "arrow.up.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
        }
        if content.pending == true { ProgressView() }
      }
      if let chart = content.chart, chart.bars == true { RowChart(chart: chart, inks: inks).frame(height: 38) }
      if let span = content.span { RowSpan(span: span, inks: inks) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: content.label == nil ? .combine : .ignore)
    .accessibilityLabel(Text(content.label ?? ""), isEnabled: content.label != nil)
  }

  private func line(_ content: RowContent) -> some View {
    HStack(spacing: 6) {
      if let mark = content.lineMark { ItemMarkView(mark: mark, size: 18, radius: 4, tiled: true).foregroundStyle(.secondary) }
      Text(
        "\(Text(lit(content.line ?? "", content.found)).foregroundStyle(inks.style(content.lineTone, else: .secondary)))\(Text(content.rest ?? "").foregroundStyle(.secondary))"
      )
      .font(.subheadline)
      .lineLimit(stacks ? nil : content.lineTone == nil ? 1 : 2)
    }
  }

  // A title with the words a search matched in the highlight ink.
  private func lit(_ text: String, _ found: [String]?) -> AttributedString {
    var shown = AttributedString(text)
    for word in found ?? [] where !word.isEmpty {
      var from = shown.startIndex
      while let range = shown[from...].range(of: word, options: [.caseInsensitive, .diacriticInsensitive]) {
        // A match starts a word, as the search found it.
        let starts = range.lowerBound == shown.startIndex || !shown.characters[shown.index(beforeCharacter: range.lowerBound)].isWord
        if starts { shown[range].foregroundColor = Color(light: "#a62a00", dark: "#ffda44") }
        from = range.upperBound
      }
    }
    return shown
  }
}

extension Character {
  fileprivate var isWord: Bool { isLetter || isNumber }
}

// A row of a plain list: its picture, then its title over one quiet line and a dot at the end while it is new.
private struct PlainRow: View, Equatable {
  let row: RowRef
  let selected: Bool
  let inks: AppInks
  let send: RowSend
  @Environment(\.dynamicTypeSize) private var typeSize

  static func == (one: PlainRow, other: PlainRow) -> Bool {
    one.row == other.row && one.selected == other.selected && one.inks == other.inks
  }

  var body: some View {
    if let content = RowDecoder.row(row) {
      HStack(alignment: .top, spacing: 12) {
        if content.still == true {
          words(content)
        } else {
          Button { send.open(row.id) } label: { words(content).contentShape(.rect) }.foregroundStyle(.primary)
            .accessibilityAddTraits(selected ? .isSelected : [])
        }
        ForEach((content.acts ?? []).filter { $0.place == .button }) { act in RowButton(act: act, inks: inks) { send.act(row.id, act.id) } }
      }
      .opacity(content.pending == true || content.dimmed == true ? 0.5 : 1)
      .disabled(content.pending == true)
    } else {
      // Data this build cannot read: the row keeps its place and says nothing.
      Color.clear.frame(height: 24)
    }
  }

  private func words(_ content: RowContent) -> some View {
    HStack(alignment: .top, spacing: 12) {
      if let mark = content.mark { ItemMarkView(mark: mark, size: content.markSize ?? 54, radius: 11) }
      VStack(alignment: .leading, spacing: 3) {
        Text(content.title).font(.headline).lineLimit(typeSize.isAccessibilitySize ? nil : content.lines ?? 2)
        HStack(spacing: 5) {
          if let mark = content.lineMark { ItemMarkView(mark: mark, size: 11, radius: 2) }
          Text("\(Text(content.line ?? "").foregroundStyle(inks.style(content.lineTone, else: .secondary)))\(Text(content.rest ?? "").foregroundStyle(.secondary))")
            .lineLimit(typeSize.isAccessibilitySize ? nil : content.lineTone == nil ? 1 : 2)
        }
        .font(.subheadline)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      if content.fresh == true, !selected { Circle().fill(inks.accent).frame(width: 8, height: 8).padding(.top, 7).accessibilityHidden(true) }
    }
    .accessibilityElement(children: content.label == nil ? .combine : .ignore)
    .accessibilityLabel(Text(content.label ?? ""), isEnabled: content.label != nil)
  }
}

// Rows already decoded, by their JSON, so scrolling back decodes nothing.
@MainActor
private enum RowDecoder {
  private final class Kept {
    let row: RowContent?
    init(_ row: RowContent?) { self.row = row }
  }

  private static let cache: NSCache<NSString, Kept> = {
    let cache = NSCache<NSString, Kept>()
    cache.countLimit = 400
    return cache
  }()
  private static let decoder = JSONDecoder()

  static func row(_ ref: RowRef) -> RowContent? {
    let key = String(ref.source) as NSString
    if let kept = cache.object(forKey: key) { return kept.row }
    let row = try? decoder.decode(RowContent.self, from: Data(ref.source.utf8))
    cache.setObject(Kept(row), forKey: key)
    return row
  }
}

private struct RowMenu: ViewModifier {
  let acts: [RowContent.Act]
  let send: (String) -> Void

  func body(content: Content) -> some View {
    if acts.isEmpty {
      content
    } else {
      content.contextMenu {
        ForEach(acts) { act in
          Button(act.label, systemImage: act.symbol, role: act.destructive == true ? .destructive : nil) { send(act.id) }
            .tint(act.destructive == true ? .red : nil)
            .disabled(act.disabled == true)
        }
      }
    }
  }
}

// A row's own act. Two answers, such as Deny and Allow, are round, named for VoiceOver; one act alone, such as Read again, says its word.
private struct RowButton: View {
  let act: RowContent.Act
  let inks: AppInks
  let press: () -> Void

  var body: some View {
    if let leads = act.leads {
      let button = Button(act.label, systemImage: act.symbol, action: press)
        .labelStyle(.iconOnly).fontWeight(.semibold).buttonBorderShape(.circle).disabled(act.disabled == true)
        .accessibilityLabel(act.spoken ?? act.label)
      if leads {
        button.buttonStyle(.borderedProminent).tint(inks.healthy)
      } else {
        button.buttonStyle(.bordered).tint(Color(uiColor: .systemGray))
      }
    } else {
      Button(action: press) {
        HStack(spacing: 4) {
          Image(systemName: act.symbol)
          Text(act.label).lineLimit(1)
        }
      }
      .buttonStyle(.glass).controlSize(.small).fixedSize().disabled(act.disabled == true)
      .accessibilityLabel(act.spoken ?? act.label)
    }
  }
}

// A row's history: bars across it, or a line with its fill at its end, quiet but for the points in its tone.
private struct RowChart: View {
  let chart: RowContent.Chart
  let inks: AppInks

  var body: some View {
    let ink = chart.tone.map { inks.style($0) } ?? AnyShapeStyle(.secondary)
    let toned = chart.toned.map(Set.init)
    Canvas { context, size in
      let count = max(chart.points.count, 1)
      if chart.bars == true {
        let slot = size.width / CGFloat(count)
        for (at, point) in chart.points.enumerated() {
          let height = max(2, size.height * min(max(point ?? 0, 0), 1))
          let bar = Path(
            roundedRect: CGRect(x: CGFloat(at) * slot + slot * 0.15, y: size.height - height, width: slot * 0.7, height: height),
            cornerRadius: 1)
          let marked = toned?.contains(at) ?? (chart.tone != nil)
          context.fill(bar, with: marked ? .style(ink) : .style(.tertiary))
        }
      } else if chart.points.count > 1 {
        let places = chart.points.enumerated().map { at, point in
          point.map {
            CGPoint(x: size.width * CGFloat(at) / CGFloat(count - 1), y: 1 + (size.height - 2) * (1 - min(max($0, 0), 1)))
          }
        }
        var quiet = context
        quiet.opacity = 0.25
        for run in places.split(separator: nil).map({ $0.compactMap(\.self) }) {
          guard let first = run.first, let last = run.last else { continue }
          var line = Path()
          line.move(to: first)
          // A lone reading is a line to itself, which its round ends draw as a dot.
          for place in run.count == 1 ? run[...] : run.dropFirst() { line.addLine(to: place) }
          var under = line
          under.addLine(to: CGPoint(x: last.x, y: size.height))
          under.addLine(to: CGPoint(x: first.x, y: size.height))
          under.closeSubpath()
          quiet.fill(under, with: .style(ink))
          context.stroke(line, with: .style(ink), style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
        }
      }
    }
    .accessibilityHidden(true)
  }
}

private struct RowSpan: View {
  let span: RowContent.Span
  let inks: AppInks

  var body: some View {
    GeometryReader { bounds in
      Capsule().fill(inks.style(span.tone, else: .tertiary))
        .frame(width: max(6, bounds.size.width * (min(span.to, 1) - max(span.from, 0))))
        .offset(x: min(bounds.size.width * max(span.from, 0), bounds.size.width - 6))
    }
    .frame(height: 6)
    .accessibilityHidden(true)
  }
}

// MARK: Tiles

// The first or the last row of a section of tiles, as good as no height.
private struct TilesEdge: View {
  var body: some View {
    Color.clear.frame(height: 1).bareRow().accessibilityHidden(true)
  }
}

// One line of a grid as one row of the list, so a grid of thousands draws only the lines on screen. The first may hold a tile two columns wide beside two lines of single ones.
private struct TileLine: Identifiable, Equatable {
  let columns: Int
  let leads: Bool
  let tiles: [RowRef]
  var id: String { tiles.first?.id ?? "" }

  static func lines(_ rows: [RowRef], columns: Int, leads: Bool) -> [TileLine] {
    let columns = max(columns, 1)
    let first = leads && columns > 2 && rows.count > 1 ? min(1 + (columns - 2) * 2, rows.count) : 0
    let rest = stride(from: first, to: rows.count, by: columns).map {
      TileLine(columns: columns, leads: false, tiles: Array(rows[$0..<min($0 + columns, rows.count)]))
    }
    return first == 0 ? rest : [TileLine(columns: columns, leads: true, tiles: Array(rows[0..<first]))] + rest
  }
}

private struct TileLineView: View, Equatable {
  let line: TileLine
  let shape: Double
  let inks: AppInks
  let send: RowSend

  private static let gap: CGFloat = 10

  static func == (one: TileLineView, other: TileLineView) -> Bool {
    one.line == other.line && one.shape == other.shape && one.inks == other.inks
  }

  var body: some View {
    TileLayout(columns: line.columns, leads: line.leads, shape: shape, gap: Self.gap) {
      ForEach(line.tiles) { tile in TileView(row: tile, inks: inks, send: send).environment(\.itemId, tile.id) }
    }
  }
}

private struct TileLayout: Layout {
  let columns: Int
  let leads: Bool
  let shape: Double
  let gap: CGFloat

  private func tile(_ width: CGFloat) -> CGSize {
    let side = (width - gap * CGFloat(columns - 1)) / CGFloat(columns)
    return CGSize(width: side, height: side / shape)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.replacingUnspecifiedDimensions().width
    let one = tile(width).height
    return CGSize(width: width, height: leads ? one * 2 + gap : one)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let one = tile(bounds.width)
    for (at, view) in subviews.enumerated() {
      if leads, at == 0 {
        let big = CGSize(width: one.width * 2 + gap, height: one.height * 2 + gap)
        view.place(at: bounds.origin, proposal: ProposedViewSize(big))
        continue
      }
      // Beside the leading tile the others fill each column before the next.
      let column = leads ? 2 + (at - 1) / 2 : at
      let line = leads ? (at - 1) % 2 : 0
      view.place(
        at: CGPoint(x: bounds.minX + CGFloat(column) * (one.width + gap), y: bounds.minY + CGFloat(line) * (one.height + gap)),
        proposal: ProposedViewSize(one))
    }
  }
}

private struct TileView: View {
  let row: RowRef
  let inks: AppInks
  let send: RowSend

  var body: some View {
    if let content = RowDecoder.row(row) {
      Button { send.open(row.id) } label: {
        GeometryReader { bounds in
          picture(content, bounds.size)
            .overlay(alignment: .topLeading) {
              if let value = content.value {
                Text(value).font(.footnote.bold().monospacedDigit()).foregroundStyle(.white)
                  .padding(.horizontal, 8).padding(.vertical, 4)
                  .background(.black.opacity(0.7), in: .capsule).padding(7)
              }
            }
            .overlay(alignment: .bottom) {
              if let progress = content.progress { ProgressView(value: min(max(progress, 0), 1)).tint(.white).padding(12).accessibilityHidden(true) }
            }
            .clipShape(.rect(cornerRadius: 14))
            .opacity(content.dimmed == true || content.pending == true ? 0.55 : 1)
        }
        .contentShape([.interaction, .accessibility, .contextMenuPreview], .rect(cornerRadius: 14))
      }
      .buttonStyle(.plain)
      .disabled(content.still == true || content.pending == true)
      .modifier(RowMenu(acts: content.acts ?? []) { send.act(row.id, $0) })
      .accessibilityLabel(content.label ?? content.title)
    }
  }

  @ViewBuilder
  private func picture(_ content: RowContent, _ size: CGSize) -> some View {
    ZStack {
      Color(uiColor: .tertiarySystemFill)
      if let mark = content.mark { TilePicture(mark: mark, title: content.title, read: content.progress != nil) } else { Text(content.title).padding(8) }
    }
    .frame(width: size.width, height: size.height)
  }
}

private struct TilePicture: View {
  let mark: ItemMark
  let title: String
  // How far it was read lies along its foot.
  let read: Bool

  var body: some View {
    Group {
      if mark.source != nil { MarkPicture(mark: mark, fill: true) { words } } else { words }
    }
    .modifier(Wanted(mark: mark))
  }

  // The chapter's name stands in its picture's place until it is there.
  private var words: some View {
    Text(title).font(.footnote.weight(.semibold)).foregroundStyle(.secondary).multilineTextAlignment(.center)
      .padding(8).padding(.bottom, read ? 16 : 0)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
  }
}
