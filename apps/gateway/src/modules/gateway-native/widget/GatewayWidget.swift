import SwiftUI
import WidgetKit

// The day's calls stream through the gate in the order they came, the newest nearest. A busier hour has more of them.
@main struct GatewayWidget: Widget {
  var body: some WidgetConfiguration {
    homeWidget("What the AI calls cost in the last 24h.") { (scene: FigureScene, _) in
      FigureView(scene: scene) {
        ZStack {
          Calls(beats: scene.beats, behind: true)
          WidgetIcon().scaleEffect(1.15).padding(.horizontal, 12)
          Calls(beats: scene.beats, behind: false)
        }
        .padding(.horizontal, -10)
      }
    }
  }
}

private struct Calls: View {
  let beats: [WidgetBeat]
  // The older half is still behind the gate.
  let behind: Bool

  var body: some View {
    Canvas { context, size in
      let pixel = size.width / 46
      let day = beats.reduce(0) { $0 + $1.much }
      // Few on a quiet day, and enough to be a stream on any other.
      let calls = day == 0 ? 0 : min(30, 16 + Int(day * 6))
      for call in 0..<calls where (call < calls / 2) == behind {
        let along = (Double(call) + 0.5) / Double(calls)
        // The hour by which this much of the day's calls had come.
        var come = 0.0
        let hour = beats.first { beat in
          come += beat.much / day
          return come >= along
        }
        // Spread around the path, the same way each time it is drawn.
        let x = size.width * (0.97 - along * 0.94) + Double(call * 5 % 7 - 3) * pixel * 0.6
        let y = size.height * (0.16 + along * 0.62) + Double(call * 11 % 9 - 4) * pixel
        let color = Color(health: hour?.health ?? "fine", else: WidgetApp.tint)
        context.fill(Path(CGRect(x: x, y: y, width: pixel * 1.4, height: pixel * 1.4)), with: .color(color))
      }
    }
  }
}
