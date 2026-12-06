import ExpoModulesCore
import ExpoUI
import SwiftUI

final class RemoteImageProps: UIBaseViewProps {
  @Field var url: URL?
  @Field var template = false
}

struct RemoteImageView: ExpoSwiftUI.View {
  @ObservedObject var props: RemoteImageProps

  init(props: RemoteImageProps) {
    self.props = props
  }

  var body: some View {
    AsyncImage(url: props.url) { image in
      // A picture keeps its own proportions inside whatever frame it is given.
      image.renderingMode(props.template ? .template : .original).resizable().aspectRatio(contentMode: .fit)
    } placeholder: {
      Color.clear
    }
  }
}
