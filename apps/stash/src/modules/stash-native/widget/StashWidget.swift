import SwiftUI
import WidgetKit

// The newest saves close together, each picture its own height. A stuck one has a red mark.
@main struct StashWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("The newest saves.") { (scene: PicturesScene, data) in
      if scene.pictures.isEmpty {
        WidgetNotice(text: "No saves")
      } else {
        GeometryReader { space in
          let last = scene.pictures.count - 1
          HStack(spacing: 2) {
            // The taller one leads the left column and ends the right one.
            ForEach(0..<min(2, last + 1), id: \.self) { column in
              VStack(spacing: 2) {
                ForEach([column, column + 2].filter { $0 <= last }, id: \.self) { place in
                  let picture = scene.pictures[place]
                  PictureView(picture: picture, data: picture.path.flatMap { data[$0] })
                    .frame(height: column + 2 > last ? nil : space.size.height * (place == 0 || place == 3 ? 0.6 : 0.4) - 1)
                    .overlay(alignment: .bottomTrailing) {
                      if picture.marked { Circle().fill(Color.broken).frame(width: 9, height: 9).padding(8) }
                    }
                }
              }
            }
          }
        }
      }
    }
  }
}
