import DeslopComponents
import ExpoModulesCore
import ExpoUI
import SwiftUI

// The save opened from the wall, as `home/iphone.ts` sends it.
struct OpenedSave: Decodable, Equatable, Identifiable {
  // A rule it taught, under its short heading.
  struct Lesson: Decodable, Hashable {
    let heading: String
    let rule: String
  }

  let id: String
  let title: String
  // Where it is from and since when it is saved, with its site's icon or the symbol of what it is; `site` names the logo for VoiceOver.
  let origin: String
  var site: String?
  var icon: String?
  let symbol: String
  let summary: String
  let tags: [String]
  let lessons: [Lesson]
  // Each by its key, and which of them is the tile's own.
  let pictures: [String]
  let opens: Int
  // The post itself.
  var link: String?
  // Why it is stuck, and whether trying again is up to the person.
  var reason: String?
  let retries: Bool
  // Whether it can be deleted now, and the question that asks.
  let deletes: Bool
  let question: String
  // Another write on it runs, or Stash cannot be written to.
  let waits: Bool
}

final class SavesProps: UIBaseViewProps {
  @Field var accent = ""
  // The save opened, as JSON, or nothing.
  @Field var opened = ""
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
  @State private var opened: OpenedSave?
  @State private var motion = Motion()

  init(props: SavesProps) {
    self.props = props
  }

  private var shown: Binding<OpenedSave?> {
    Binding(get: { opened }, set: { if $0 == nil { close() } })
  }

  var body: some View {
    Children()
      .environment(\.tileZoom, zoom)
      .onScrollPhaseChange { motion.scrolls = $1.isScrolling }
      .environment(\.pictureData) { [motion] in try await Thumbnails.data($0, rest: motion.scrolls ? .milliseconds(120) : .zero) }
      .fullScreenCover(item: shown) { save in
        PhotoViewer(save: save, accent: Color(token: props.accent) ?? .white, zoom: zoom, act: { props.onAct(["act": $0, "id": save.id]) }, close: close)
          .alert(props.failure, isPresented: Binding(get: { !props.failure.isEmpty }, set: { if !$0 { props.onDismiss([:]) } })) {
            Button("OK") {}
          }
          .reopens()
      }
      .onChange(of: props.opened, initial: true) {
        withTransaction(.seen()) { opened = OpenedSave(prop: props.opened) }
      }
  }

  private func close() {
    opened = nil
    props.onChoose(["selection": [String]()])
  }
}
