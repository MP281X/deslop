import SwiftUI
import WidgetKit

// The day's calls pass through the gate, an hour at each step and the newest nearest, more of them in a busier hour.
@main struct GatewayWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("What the AI calls cost today.") { (scene: FigureScene, _) in
      FigureView(scene: scene) {
        ZStack {
          Calls(beats: scene.beats, behind: true)
          WidgetIcon().padding(.horizontal, 12)
          Calls(beats: scene.beats, behind: false)
        }
        .padding(.horizontal, -10)
      }
    }
  }
}

private struct Calls: View {
  let beats: [FigureScene.Beat]
  // The older half is still behind the gate.
  let behind: Bool

  var body: some View {
    Canvas { context, size in
      let pixel = size.width / 46
      for (hour, beat) in beats.enumerated() where (hour < beats.count / 2) == behind {
        let along = (Double(hour) + 0.5) / Double(beats.count)
        let center = CGPoint(x: size.width * (0.98 - along * 0.96), y: size.height * (0.2 + along * 0.62))
        for call in 0..<Int((beat.much * 5).rounded(.up)) {
          // Spread around the path, the same way each time it is drawn.
          let x = Double((hour * 7 + call * 5) % 7) - 3
          let y = Double((hour * 3 + call * 11) % 9) - 4
          let square = CGRect(x: center.x + x * pixel, y: center.y + y * pixel, width: pixel * 1.4, height: pixel * 1.4)
          context.fill(Path(square), with: .color(Color(health: beat.health, else: WidgetApp.tint)))
        }
      }
    }
  }
}
