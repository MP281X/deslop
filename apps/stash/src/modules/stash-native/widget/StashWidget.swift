import SwiftUI
import WidgetKit

// The newest saves close together, each picture its own height.
@main struct StashWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("The newest saves.") { (scene: PicturesScene, data) in
      if scene.pictures.isEmpty { WidgetNotice(text: scene.glance.detail == nil ? "No saves" : "No pictures") } else { Saves(scene: scene, data: data) }
    }
  }
}

private struct Saves: View {
  let scene: PicturesScene
  let data: [String: Data]
  @Environment(\.widgetFamily) private var family

  var body: some View {
    let pictures = scene.shown(family)
    let columns = min(pictures.count, family == .systemSmall ? 2 : 3)
    GeometryReader { space in
      HStack(spacing: 2) {
        ForEach(0..<columns, id: \.self) { column in
          let places = Array(stride(from: column, to: pictures.count, by: columns))
          // A taller one leads the first column and a shorter one the next, and so on down each.
          let shares = places.indices.map { places.count == 1 ? 1 : ($0 + column) % 2 == 0 ? 0.6 : 0.4 }
          let room = space.size.height - 2 * CGFloat(places.count - 1)
          VStack(spacing: 2) {
            ForEach(Array(zip(places, shares)), id: \.0) { place, share in
              PictureView(picture: pictures[place], data: pictures[place].path.flatMap { data[$0] })
                .frame(height: room * share / shares.reduce(0, +))
            }
          }
        }
      }
    }
  }
}
