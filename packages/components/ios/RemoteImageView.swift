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
      image.renderingMode(props.template ? .template : .original).resizable()
    } placeholder: {
      Color.clear
    }
  }
}
