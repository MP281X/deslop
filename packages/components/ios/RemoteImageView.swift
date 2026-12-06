import ExpoModulesCore
import ExpoUI
import SwiftUI

final class RemoteImageProps: UIBaseViewProps {
  @Field var url: URL?
  @Field var template = false
  // The SF Symbol shown until the picture arrives, such as the account glyph under a profile picture; none leaves the space clear.
  @Field var placeholder: String?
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
      if let placeholder = props.placeholder {
        Image(systemName: placeholder).resizable().aspectRatio(contentMode: .fit)
      } else {
        Color.clear
      }
    }
  }
}
