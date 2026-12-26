import DeslopComponents
import ExpoModulesCore
import ExpoUI
import SwiftUI

// The save opened from the wall, as `home/iphone.ts` sends it.
struct OpenedSave: Decodable, Equatable, Identifiable {
  let id: String
  let title: String
  // Where it is from and since when it is saved, with its site's icon or the symbol of what it is; `site` names the logo for VoiceOver.
  let origin: String
  var site: String?
  var icon: String?
  let symbol: String
  // Minimum width of a thumbnail, when there is a grid.
  var frames: CGFloat?
  // Each by its key, and which of them is the tile's own.
  let pictures: [String]
  let opens: Int
  // Width over height of that one.
  var shape: Double?
  // The post itself.
  var link: String?
  var copyLink: String?
  // Whether trying again is up to the person.
  let retries: Bool
  // Whether it can be deleted now, and the question that asks.
  let deletes: Bool
  let question: String
  // Another write on it runs, or Stash cannot be written to.
  let waits: Bool
}

final class NotePartProps: UIBaseViewProps {
  // The save whose note it is; else the wall itself.
  @Field var save = ""
  @Field var facts = false
  @Field var tags = false
}

// What a save says, drawn by the app's JavaScript and placed by the viewer.
struct NotePartView: ExpoSwiftUI.View {
  @ObservedObject var props: NotePartProps

  init(props: NotePartProps) {
    self.props = props
  }

  var body: some View {
    if props.tags {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 6) { Children() }
        VStack(alignment: .leading, spacing: 6) { Children() }
      }
    } else {
      Children()
    }
  }
}

typealias NotePart = UIBaseView<NotePartProps, NotePartView>

final class SavesProps: UIBaseViewProps {
  @Field var accent = ""
  // The save opened, as JSON, or nothing.
  @Field var opened = ""
  // Every save on the wall by its id, and those about the opened one, as JSON.
  @Field var order = ""
  @Field var near = ""
  // Why a write failed, while a save is open.
  @Field var failure = ""
  var onAct = EventDispatcher()
  var onChoose = EventDispatcher()
  var onDismiss = EventDispatcher()
}

// Whether the wall is moving, asked by each picture as it comes on screen; nothing is drawn from it.
@MainActor
private final class Motion {
  var scrolls = false
}

// The wall of saves, and the one opened from it over the whole screen, grown out of its tile.
struct SavesView: ExpoSwiftUI.View {
  @ObservedObject var props: SavesProps
  @Namespace private var zoom
  // The save shown, and those the pages about it stand for.
  @State private var opened = ""
  @State private var saves: [String: OpenedSave] = [:]
  // Those turned to, until the app says each back, so that a late answer never turns a page.
  @State private var asked: [String] = []
  @State private var motion = Motion()

  init(props: SavesProps) {
    self.props = props
  }

  // One cover for whichever save it shows.
  private struct Cover: Identifiable { let id = 0 }

  private var cover: Binding<Cover?> {
    Binding(get: { opened.isEmpty ? nil : Cover() }, set: { if $0 == nil { close() } })
  }

  private struct Feed: Equatable {
    let opened: String
    let near: String
  }

  private var parts: [NotePart] { (props.children ?? []).compactMap { $0.childView as? NotePart } }

  var body: some View {
    parts.first { $0.props.save.isEmpty }
      .environment(\.tileZoom, zoom)
      .environment(\.tileShown, opened)
      .onScrollPhaseChange { motion.scrolls = $1.isScrolling }
      .environment(\.pictureData) { [motion] in try await Thumbnails.data($0, rest: motion.scrolls ? .milliseconds(120) : .zero) }
      .fullScreenCover(item: cover) { _ in
        SavePager(
          shown: opened, order: [String](prop: props.order) ?? [], saves: saves, notes: parts, accent: Color(token: props.accent) ?? .white, zoom: zoom,
          turn: turn, act: { props.onAct(["act": $0, "id": $1]) }, close: close
        )
        .alert(props.failure, isPresented: Binding(get: { !props.failure.isEmpty }, set: { if !$0 { props.onDismiss([:]) } })) {
          Button("OK") {}
        }
        .reopens()
      }
      // An app that never said one back would have a link to it taken for the answer.
      .task(id: asked) {
        try? await Task.sleep(for: .seconds(1))
        if !Task.isCancelled { asked = [] }
      }
      .onChange(of: Feed(opened: props.opened, near: props.near), initial: true) { before, now in take(before, now) }
  }

  private func take(_ before: Feed, _ now: Feed) {
    let save = OpenedSave(prop: now.opened)
    for one in ([OpenedSave](prop: now.near) ?? []) + [save].compactMap(\.self) { saves[one.id] = one }
    let id = save?.id ?? ""
    // Said again, only what it holds is new.
    guard before == now || id != OpenedSave(prop: before.opened)?.id ?? "" else { return }
    if let at = asked.firstIndex(of: id) {
      asked.removeSubrange(...at)
    } else {
      asked = []
      withTransaction(.seen()) { opened = id }
    }
  }

  private func turn(_ id: String) {
    asked.append(id)
    opened = id
    props.onChoose(["selection": id.isEmpty ? [] : [id]])
  }

  private func close() { turn("") }
}
