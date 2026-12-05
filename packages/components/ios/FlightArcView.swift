import ExpoModulesCore
import ExpoUI
import SwiftUI

final class FlightArcProps: UIBaseViewProps {
  @Field var progress: Double = 0
  @Field var label: String = ""
}

struct FlightArcView: ExpoSwiftUI.View {
  @ObservedObject var props: FlightArcProps

  init(props: FlightArcProps) {
    self.props = props
  }

  var body: some View {
    FlightArc(progress: props.progress, label: props.label)
  }
}
