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
  // Where it is from and since when it is saved, with its site's icon or the symbol of what it is.
  let origin: String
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
  var onAct = EventDispatcher()
  var onChoose = EventDispatcher()
}

// The wall of saves, and the one opened from it over the whole screen, grown out of its tile.
struct SavesView: ExpoSwiftUI.View {
  @ObservedObject var props: SavesProps
  @Namespace private var zoom
  @State private var opened: OpenedSave?

  init(props: SavesProps) {
    self.props = props
  }

  private var shown: Binding<OpenedSave?> {
    Binding(get: { opened }, set: { if $0 == nil { close() } })
  }

  var body: some View {
    Children()
      .environment(\.tileZoom, zoom)
      .environment(\.pictureData) { try await Thumbnails.data($0, rest: .milliseconds(120)) }
      .fullScreenCover(item: shown) { save in
        PhotoViewer(save: save, accent: Color(token: props.accent) ?? .white, zoom: zoom, act: { props.onAct(["act": $0, "id": save.id]) }, close: close)
          .reopens()
      }
      .onChange(of: props.opened, initial: true) {
        withTransaction(.seen()) { opened = try? JSONDecoder().decode(OpenedSave.self, from: Data(props.opened.utf8)) }
      }
  }

  private func close() {
    opened = nil
    props.onChoose(["selection": [String]()])
  }
}
