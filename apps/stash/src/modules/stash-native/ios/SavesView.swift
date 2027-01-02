internal import DeslopComponents
internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI

// The save opened from the wall, as `home/iphone.ts` sends it.
struct OpenedSave: Decodable, Equatable, Identifiable {
  let id, title: String
  // Where it is from and since when it is saved, with its site's icon or the symbol of what it is; `site` names the logo for VoiceOver.
  let origin: String
  var site: String?
  var icon: String?
  let symbol, summary: String
  let tags: [String]
  // Each by its key, and which of them is the tile's own.
  let pictures: [String]
  let opens: Int
  // Width over height of that one.
  var shape: Double?
  // The post itself.
  var link: String?
  var copyLink: String?
  // Why it is stuck, and whether trying again is up to the person.
  var reason: String?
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
}

// What a save says, drawn by the app's JavaScript and placed by the viewer.
struct NotePartView: ExpoSwiftUI.View {
  @ObservedObject var props: NotePartProps

  init(props: NotePartProps) {
    self.props = props
  }

  var body: some View { Children() }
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
  // The app and its server are different versions, as JSON: the save open covers the page's own bar.
  @Field var mismatch = ""
  var onAct = EventDispatcher()
  var onChoose = EventDispatcher()
  var onDismiss = EventDispatcher()
  var onRetry = EventDispatcher()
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
  // At most one turn waits for the router. Swipes and a close meanwhile change only the destination.
  @State private var pending: String?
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
    let opened, near: String
  }

  private var parts: [NotePart] { (props.children ?? []).compactMap { $0.childView as? NotePart } }

  var body: some View {
    parts.first { $0.props.save.isEmpty }
      .environment(\.tileZoom, zoom)
      .environment(\.tileShown, opened)
      .onScrollPhaseChange { motion.scrolls = $1.isScrolling }
      .environment(\.pictureData, PictureData { [motion] in try await Thumbnails.data($0, rest: motion.scrolls ? .milliseconds(120) : .zero) })
      .fullScreenCover(item: cover) { _ in
        SavePager(
          shown: opened, order: [String](prop: props.order) ?? [], saves: saves, notes: parts, accent: Color(token: props.accent) ?? .white, zoom: zoom,
          turn: turn, act: { props.onAct(["act": $0, "id": $1]) }, close: close
        )
        .versionBar(VersionMismatch(prop: props.mismatch)) { props.onRetry([:]) }
        .alert(props.failure, isPresented: Binding(get: { !props.failure.isEmpty }, set: { if !$0 { props.onDismiss([:]) } })) {
          Button("OK") {}
        }
        .reopens()
      }
      .onChange(of: Feed(opened: props.opened, near: props.near), initial: true) { before, now in take(before, now) }
  }

  private func take(_ before: Feed, _ now: Feed) {
    let id = OpenedSave(prop: now.opened)?.id ?? ""
    var window = Dictionary(uniqueKeysWithValues: ([OpenedSave](prop: now.near) ?? []).map { ($0.id, $0) })
    if before == now || id != (OpenedSave(prop: before.opened)?.id ?? "") {
      let echoed = pending == id
      pending = nil
      if echoed {
        if opened != id { send() }
      } else {
        // A link or a deletion, not an answer to a turn.
        withTransaction(.seen()) { opened = id }
      }
    }
    // A rapid swipe may still show the last window's edge until its own answer arrives.
    if pending != nil, window[opened] == nil { window[opened] = saves[opened] }
    saves = window
  }

  private func send() {
    pending = opened
    props.onChoose(["selection": opened.isEmpty ? [] : [opened]])
  }

  private func turn(_ id: String) {
    guard opened != id else { return }
    opened = id
    if pending == nil { send() }
  }

  private func close() { turn("") }
}
