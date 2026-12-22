import DeslopComponents
import ExpoModulesCore
import ExpoUI
import SwiftUI

// A picture of the note, named by its key, and its shape when the note names it.
struct NotePicture: Decodable, Equatable, Identifiable {
  let key: String
  let alt: String
  var width: Double?
  var height: Double?

  var id: String { key }
  var shape: CGSize? {
    guard let width, let height, width > 0, height > 0 else { return nil }
    return CGSize(width: width, height: height)
  }
}

// Everything the page shows of one note, decoded from the one value the screen sends.
struct NotePage: Decodable, Equatable {
  struct Run: Decodable, Equatable {
    let text: String
    var bold: Bool?
    var code: Bool?
    var italic: Bool?
    var href: String?
  }

  struct Block: Decodable, Equatable, Identifiable {
    enum Kind: String, Decodable { case code, heading, item, paragraph, pictures, quote }

    let id: Int
    let kind: Kind
    var level: Int?
    // What a list's item starts with, its bullet or its number.
    var mark: String?
    var runs: [Run]?
    var pictures: [NotePicture]?
  }

  // Why the note has no text yet, or what became of reading it again.
  struct Status: Decodable, Equatable {
    let label: String
    var reason: String?
    var tone: String?
    // Reads it again; while a read runs it waits, disabled.
    var again: String?
    var waits: Bool?
  }

  struct Share: Decodable, Equatable, Identifiable {
    let id: String
    let title: String
    let cause: String
    // Lets it go; none while iOS may still deliver it.
    var discard: String?
  }

  // In the note's place when there is none to show.
  struct Empty: Decodable, Equatable {
    let title: String
    let cause: String
    let symbol: String
  }

  var id: String?
  var title: String?
  var meta: String?
  // Opens the original outside Stash.
  var original: String?
  var originalLabel: String?
  var lead: NotePicture?
  var blocks: [Block]
  // The text is still on its way.
  var pending: Bool
  var notice: String?
  var status: Status?
  var shares: [Share]
  var empty: Empty?
  // Nothing is known of the notes yet.
  var loading: Bool

  // Every picture once, the note's own first, as the viewer turns through them and the open Duo sets them beside the text.
  var pictures: [NotePicture] {
    var seen: Set<String> = []
    return ([lead].compactMap { $0 } + blocks.flatMap { $0.pictures ?? [] }).filter { seen.insert($0.key).inserted }
  }
}

final class NotePageProps: UIBaseViewProps {
  @Field var page = ""
  @Field var accent = ""
  @Field var error = ""
  @Field var healthy = ""
  @Field var warning = ""
  var onAct = EventDispatcher()

  var inks: AppInks {
    AppInks(
      accent: Color(token: accent) ?? .primary, error: Color(token: error) ?? .red, healthy: Color(token: healthy) ?? .green,
      warning: Color(token: warning) ?? .orange)
  }
}

// A note read whole: its picture first, then its headline, where it is from and its text. On the open Duo in landscape its pictures stand beside the text.
struct NotePageView: ExpoSwiftUI.View {
  @ObservedObject var props: NotePageProps
  // The last page that decoded, so a value cut short never blanks the note.
  @State private var page: NotePage?
  @State private var viewed: NotePicture?
  @Environment(\.pagePose) private var pose
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Namespace private var zoom

  init(props: NotePageProps) {
    self.props = props
  }

  var body: some View {
    Group {
      if let page {
        if let empty = page.empty {
          ContentUnavailableView(empty.title, systemImage: empty.symbol, description: Text(empty.cause))
            .safeAreaInset(edge: .top) { NoteShares(shares: page.shares, inks: props.inks, act: act).padding(16) }
        } else if page.loading {
          ProgressView().accessibilityLabel("Loading notes")
        } else {
          NoteReader(
            page: page, inks: props.inks, wide: pose?.wide == true, foot: pose?.foot ?? 20, zoom: zoom, act: act,
            view: { viewed = $0 }
          )
          // Another note starts at its own top.
          .id(page.id)
          .transition(.opacity)
        }
      } else {
        Color.clear
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Color(uiColor: .systemBackground), ignoresSafeAreaEdges: .all)
    .onChange(of: props.page, initial: true) { _, value in
      guard let next = try? JSONDecoder().decode(NotePage.self, from: Data(value.utf8)) else { return }
      withAnimation(reduceMotion || page == nil || page?.id == next.id ? nil : .smooth(duration: 0.2)) { page = next }
      if let viewed, !next.pictures.contains(where: { $0.key == viewed.key }) { self.viewed = nil }
    }
    .fullScreenCover(item: $viewed) { opened in
      PhotoViewer(pictures: page?.pictures ?? [], opened: opened.key, zoom: zoom) { viewed = nil }
    }
  }

  private func act(_ id: String) { props.onAct(["act": id]) }
}

private struct NoteReader: View {
  let page: NotePage
  let inks: AppInks
  let wide: Bool
  let foot: CGFloat
  let zoom: Namespace.ID
  let act: (String) -> Void
  let view: (NotePicture) -> Void
  // The block at the top once a scroll settles, which a fold or a turn goes back to.
  @State private var reading: Int?
  @State private var seen: [Int] = []
  @State private var place = ScrollPosition(idType: Int.self)

  // The note's own picture could not load: the page starts at its headline until it can.
  @State private var leadless = false
  // The text has reached the top, where the system softens it under the controls; the picture lies there as it is.
  @State private var past = false

  private var lead: NotePicture? { leadless ? nil : page.lead }
  private var beside: [NotePicture] {
    let pictures = leadless ? page.pictures.filter { $0 != page.lead } : page.pictures
    return wide ? pictures : []
  }

  var body: some View {
    // The picture starts at the screen's own edge: the Duo keeps its clock and controls at the side. Upright and open they lie along the top, where a page without a picture starts under them.
    GeometryReader { bounds in
      let insets = bounds.safeAreaInsets
      let top = max(insets.leading, insets.trailing) < 40 ? insets.top + 12 : 44
      columns(CGSize(width: bounds.size.width, height: bounds.size.height + insets.top), top: top).ignoresSafeArea(edges: .top)
    }
  }

  private func columns(_ room: CGSize, top: CGFloat) -> some View {
    let column = beside.isEmpty ? room.width : (room.width * 0.5).rounded()
    return HStack(spacing: 0) {
      if !beside.isEmpty {
        ScrollView {
          PictureGrid(pictures: beside, leads: lead != nil, tallest: room.height * 0.86, width: column, zoom: zoom, view: view)
            .padding(.bottom, 20)
        }
        .scrollIndicators(.hidden)
        .frame(width: column)
      }
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          if beside.isEmpty, let own = page.lead {
            PictureTile(picture: own, width: column, tallest: room.height * 0.62, zoom: zoom, view: view, missing: { leadless = $0 })
              .frame(maxWidth: .infinity)
          }
          words(top: lead == nil || !beside.isEmpty ? top : 20, width: column)
        }
        .scrollTargetLayout()
      }
      .scrollPosition($place, anchor: .top)
      .onScrollTargetVisibilityChange(idType: Int.self, threshold: 0.05) { seen = $0 }
      .onScrollPhaseChange { _, phase in if phase == .idle { reading = seen.min() } }
      .onChange(of: room) { if let reading, reading >= 0 { place.scrollTo(id: reading, anchor: .top) } }
      .contentMargins(.bottom, foot, for: .scrollContent)
      .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y > 40 } action: { past = $1 }
      .scrollEdgeEffectHidden(lead != nil && beside.isEmpty && !past, for: .top)
    }
  }

  @ViewBuilder
  private func words(top: CGFloat, width: CGFloat) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      NoteShares(shares: page.shares, inks: inks, act: act)
      Text(page.title ?? "")
        .font(.system(Self.size(page.title ?? ""), design: .serif, weight: .bold))
        .fixedSize(horizontal: false, vertical: true)
        .textSelection(.enabled)
        .accessibilityAddTraits(.isHeader)
      // A saved copy says so beside its source, where it fits: on a slow link it comes and goes while the text is read.
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
          source.lineLimit(1)
          notice
        }
        VStack(alignment: .leading, spacing: 8) {
          source
          notice
        }
      }
      if let status = page.status { NoteStatus(status: status, inks: inks, act: act) }
    }
    .padding(.top, top)
    .modifier(Measure())
    .id(-1)
    ForEach(page.blocks) { block in
      // Beside the text, a picture stands in the grid instead.
      if block.kind != .pictures || beside.isEmpty {
        NoteBlock(block: block, inks: inks, width: min(width, 680) - 40, zoom: zoom, view: view)
          .padding(.top, block.kind == .item ? 8 : block.kind == .heading ? 26 : 16)
          .modifier(Measure())
          .id(block.id)
      }
    }
    if page.pending {
      ProgressView().controlSize(.regular).padding(.top, 24).frame(maxWidth: .infinity).accessibilityLabel("Loading text")
    }
  }

  // A long headline, or one long word such as an address, is set smaller, so it wraps less and never breaks a word.
  private static func size(_ title: String) -> Font.TextStyle {
    title.count > 80 || title.split(separator: " ").contains { $0.count > 16 } ? .title2 : .largeTitle
  }

  // `mira on X, 24m ago`, a tap from the original.
  @ViewBuilder
  private var source: some View {
    if let original = page.original {
      Button { act(original) } label: { Text(page.meta ?? "").contentShape(.rect) }
        .buttonStyle(.plain)
        .font(.subheadline)
        .foregroundStyle(.secondary)
        .accessibilityHint(page.originalLabel ?? "")
        .accessibilityAddTraits(.isLink)
    } else {
      Text(page.meta ?? "").font(.subheadline).foregroundStyle(.secondary)
    }
  }

  @ViewBuilder
  private var notice: some View {
    if let notice = page.notice {
      Label(notice, systemImage: "wifi.exclamationmark").font(.footnote).foregroundStyle(.secondary)
    }
  }
}

// A line of text no wider than it reads well.
private struct Measure: ViewModifier {
  func body(content: Content) -> some View {
    content.padding(.horizontal, 20).frame(maxWidth: 680, alignment: .leading)
  }
}

private struct NoteBlock: View {
  let block: NotePage.Block
  let inks: AppInks
  let width: CGFloat
  let zoom: Namespace.ID
  let view: (NotePicture) -> Void

  var body: some View {
    switch block.kind {
    case .heading:
      text(.system(block.level ?? 1 <= 2 ? .title2 : .title3, design: .serif, weight: .semibold)).accessibilityAddTraits(.isHeader)
    case .paragraph:
      text(Self.prose)
    case .quote:
      text(Self.prose.italic())
        .foregroundStyle(.secondary)
        .padding(.leading, 16)
        .overlay(alignment: .leading) { Capsule().fill(.tertiary).frame(width: 3) }
    case .item:
      HStack(alignment: .firstTextBaseline, spacing: 10) {
        Text(block.mark ?? "•").font(Self.prose).foregroundStyle(.secondary)
        text(Self.prose)
      }
      .accessibilityElement(children: .combine)
    case .code:
      ScrollView(.horizontal) {
        Text(block.runs?.first?.text ?? "").font(.system(.callout, design: .monospaced)).textSelection(.enabled).padding(14)
      }
      .scrollIndicators(.hidden)
      .background(Color(uiColor: .secondarySystemBackground), in: .rect(cornerRadius: 12))
    case .pictures:
      PictureGrid(pictures: block.pictures ?? [], leads: false, tallest: 420, width: width, zoom: zoom, view: view)
    }
  }

  private static let prose = Font.system(.title3, design: .serif)

  private func text(_ font: Font) -> some View {
    Text(Self.words(block.runs ?? []))
      .font(font)
      .lineSpacing(3)
      .fixedSize(horizontal: false, vertical: true)
      .textSelection(.enabled)
      .tint(inks.accent)
  }

  private static func words(_ runs: [NotePage.Run]) -> AttributedString {
    runs.reduce(into: AttributedString()) { all, run in
      var part = AttributedString(run.text)
      var intent: InlinePresentationIntent = []
      if run.bold == true { intent.insert(.stronglyEmphasized) }
      if run.italic == true { intent.insert(.emphasized) }
      if run.code == true { intent.insert(.code) }
      if !intent.isEmpty { part.inlinePresentationIntent = intent }
      if let href = run.href { part.link = URL(string: href) }
      all.append(part)
    }
  }
}

// Why the note's text is not here, and Read Again.
private struct NoteStatus: View {
  let status: NotePage.Status
  let inks: AppInks
  let act: (String) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      VStack(alignment: .leading, spacing: 4) {
        Text(status.label).font(.headline).foregroundStyle(inks.style(status.tone))
        if let reason = status.reason { Text(reason).font(.subheadline).foregroundStyle(.secondary) }
      }
      .accessibilityElement(children: .combine)
      if let again = status.again {
        Button("Read Again", systemImage: "arrow.clockwise") { act(again) }
          .buttonStyle(.glass)
          .disabled(status.waits == true)
      }
    }
    .padding(.top, 10)
  }
}

// Shares Stash has not taken, over the note: each with why, sent again by itself until it is let go.
private struct NoteShares: View {
  let shares: [NotePage.Share]
  let inks: AppInks
  let act: (String) -> Void

  var body: some View {
    ForEach(shares) { share in
      HStack(spacing: 12) {
        VStack(alignment: .leading, spacing: 2) {
          Text(share.title).font(.subheadline.weight(.medium)).lineLimit(2)
          Text(share.cause).font(.footnote).foregroundStyle(share.discard == nil ? AnyShapeStyle(.secondary) : inks.style("warning"))
        }
        .accessibilityElement(children: .combine)
        Spacer(minLength: 0)
        if let discard = share.discard {
          Button("Discard", systemImage: "trash") { act(discard) }
            .labelStyle(.iconOnly)
            .buttonStyle(.glass)
            .buttonBorderShape(.circle)
            .accessibilityLabel("Discard \(share.title)")
        } else {
          ProgressView()
        }
      }
      .padding(14)
      .background(Color(uiColor: .secondarySystemBackground), in: .rect(cornerRadius: 20))
    }
  }
}

// Pictures that stand together, two across, each whole; the first leads across both when it is the note's own.
private struct PictureGrid: View {
  let pictures: [NotePicture]
  let leads: Bool
  let tallest: CGFloat
  let width: CGFloat
  let zoom: Namespace.ID
  let view: (NotePicture) -> Void

  private var across: [NotePicture] { leads || pictures.count == 1 ? Array(pictures.prefix(1)) : [] }
  private var pairs: [[NotePicture]] {
    let rest = Array(pictures.dropFirst(across.count))
    return stride(from: 0, to: rest.count, by: 2).map { Array(rest[$0..<min($0 + 2, rest.count)]) }
  }

  var body: some View {
    let half = max((width - 4) / 2, 0)
    VStack(spacing: 4) {
      ForEach(across) { PictureTile(picture: $0, width: width, tallest: tallest, zoom: zoom, view: view) }
      ForEach(pairs, id: \.first?.key) { pair in
        HStack(spacing: 4) {
          ForEach(pair) { PictureTile(picture: $0, width: half, tallest: half, zoom: zoom, view: view).frame(width: half) }
          if pair.count == 1 { Spacer(minLength: 0) }
        }
      }
    }
    .frame(width: width)
  }
}

// A picture drawn whole at its own shape, no wider than its place and no taller than `tallest`; a tap opens it in the viewer. One that cannot load leaves its words.
private struct PictureTile: View {
  let picture: NotePicture
  let width: CGFloat
  let tallest: CGFloat
  let zoom: Namespace.ID
  let view: (NotePicture) -> Void
  // Told whether the picture is missing by a place that then takes no room for it; elsewhere its words stand in.
  var missing: ((Bool) -> Void)?
  @State private var load = PictureLoad()

  private var size: CGSize {
    let shape = load.image?.size ?? picture.shape ?? CGSize(width: 4, height: 3)
    let scale = min(width / shape.width, tallest / shape.height)
    return CGSize(width: max(shape.width * scale, 1), height: max(shape.height * scale, 1))
  }

  var body: some View {
    Group {
      if load.failed, missing != nil {
        Color.clear.frame(height: 0)
      } else if load.failed {
        Text(picture.alt.isEmpty ? "Picture unavailable" : picture.alt)
          .font(.footnote)
          .foregroundStyle(.secondary)
          .multilineTextAlignment(.center)
          .padding(16)
          .frame(maxWidth: .infinity, minHeight: 64)
          .background(Color(uiColor: .secondarySystemBackground), in: .rect(cornerRadius: 6))
      } else {
        Button { view(picture) } label: {
          ZStack {
            Color(uiColor: .secondarySystemBackground)
            if let image = load.image { Image(uiImage: image).resizable() }
          }
          .frame(width: size.width, height: size.height)
          .clipShape(.rect(cornerRadius: 6))
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .matchedTransitionSource(id: picture.key, in: zoom) { $0.clipShape(.rect(cornerRadius: 6)) }
        .disabled(load.image == nil)
        .accessibilityLabel(picture.alt.isEmpty ? "Picture" : picture.alt)
        .accessibilityAddTraits(.isImage)
      }
    }
    .task(id: picture.key) { await load.start(picture.key) }
    .onChange(of: load.failed) { missing?($1) }
  }
}

// One of the note's pictures, kept on the device once it was fetched, and asked for again while it is missing.
@MainActor
@Observable
final class PictureLoad {
  private(set) var image: UIImage?
  private(set) var failed = false
  @ObservationIgnored private static let cache = NSCache<NSString, UIImage>()

  static func kept(_ key: String) -> UIImage? { cache.object(forKey: key as NSString) }

  func start(_ key: String) async {
    if let known = Self.kept(key) {
      image = known
      return
    }
    for wait in [0, 2, 10, 30, 60] {
      try? await Task.sleep(for: .seconds(wait))
      if Task.isCancelled { return }
      if let file = try? await Thumbnails.file(key: key), let url = URL(string: file),
        let read = await Task.detached(priority: .userInitiated, operation: { UIImage(contentsOfFile: url.path)?.preparingForDisplay() }).value
      {
        Self.cache.setObject(read, forKey: key as NSString)
        image = read
        failed = false
        return
      }
      if Task.isCancelled { return }
      failed = true
    }
  }
}
