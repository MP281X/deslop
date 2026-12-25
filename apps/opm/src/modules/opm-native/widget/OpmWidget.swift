import SwiftUI
import WidgetKit

// The first covers of the shelf as a manga page, read from the right.
@main struct OpmWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("The chapters to read next.") { (scene: PicturesScene, data) in
      if scene.pictures.isEmpty { WidgetNotice(text: "No chapters") } else { Page(pictures: scene.pictures, data: data) }
    }
  }
}

private struct Page: View {
  let pictures: [PicturesScene.Picture]
  let data: [String: Data]
  @Environment(\.widgetRenderingMode) private var mode

  // Corners in hundredths of the page, clockwise from the top left. The first is the largest.
  private static let panels: [[(CGFloat, CGFloat)]] = [
    [(47, 0), (100, 0), (100, 62), (34, 54)],
    [(0, 0), (43, 0), (31, 53.5), (0, 50)],
    [(33.5, 57), (100, 65), (100, 100), (24, 100)],
    [(0, 53), (30, 56.5), (20.5, 100), (0, 100)],
  ]

  var body: some View {
    GeometryReader { space in
      ForEach(Array(zip(pictures, Self.panels).enumerated()), id: \.offset) { _, shown in
        let corners = shown.1.map { CGPoint(x: $0.0 * space.size.width / 100, y: $0.1 * space.size.height / 100) }
        let panel = Path { path in
          path.addLines(corners)
          path.closeSubpath()
        }
        let box = panel.boundingRect
        PictureView(picture: shown.0, data: shown.0.path.flatMap { data[$0] })
          // The paper is white in dark mode too.
          .foregroundStyle(mode == .fullColor ? Color.black : .primary)
          .frame(width: box.width, height: box.height)
          .clipShape(panel.offsetBy(dx: -box.minX, dy: -box.minY))
          .overlay { if mode == .fullColor { panel.offsetBy(dx: -box.minX, dy: -box.minY).stroke(.black, lineWidth: 2) } }
          .offset(x: box.minX, y: box.minY)
      }
    }
    // A tinted Home Screen would paint paper and pictures one colour, so its glass shows between them.
    .background { if mode == .fullColor { Color.white } }
  }
}
