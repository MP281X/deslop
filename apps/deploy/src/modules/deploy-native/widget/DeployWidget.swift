import SwiftUI
import WidgetKit

// A tower with a lamp for each app, three to a box.
@main struct DeployWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("Which apps are up.") { (scene: FigureScene, _) in
      FigureView(scene: scene) { Tower(lamps: scene.beats) }
    }
  }
}

private struct Tower: View {
  let lamps: [FigureScene.Beat]
  // How much of a box shows under the one above it, in its 64 pixels, of which it fills 40.
  private let step: CGFloat = 13
  private let box: CGFloat = 40

  var body: some View {
    let count = max(1, min(4, (lamps.count + 2) / 3))
    GeometryReader { space in
      let tall = box + step * CGFloat(count - 1)
      let unit = min(space.size.height / tall, space.size.width / 50)
      ZStack {
        ForEach(0..<count, id: \.self) { floor in
          WidgetIcon { context in
            for window in 0..<3 {
              let lamp = floor * 3 + window
              let place = CGRect(x: 13 + window * 8, y: 30 + window * 4, width: 4, height: 2)
              let color = lamp < lamps.count ? Color(health: lamps[lamp].health, else: Color(red: 1, green: 0.95, blue: 0.8)) : .black.opacity(0.7)
              context.fill(Path(place), with: .color(color))
            }
          }
          .frame(width: 64 * unit, height: 64 * unit)
          .offset(y: (CGFloat(count - 1) / 2 - CGFloat(floor)) * step * unit)
        }
      }
      .frame(width: space.size.width, height: space.size.height)
    }
  }
}
