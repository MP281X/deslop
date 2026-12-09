import ExpoModulesCore
import ExpoUI
import SwiftUI

final class RemoteImageProps: UIBaseViewProps {
  @Field var url: URL?
  @Field var template = false
  @Field var fill = false
  // The SF Symbol shown until the picture arrives, such as the account glyph under a profile picture; none leaves the space clear.
  @Field var placeholder: String?
  // The picture's size once it is ready to draw, as React Native's image reports it, or that it could not be read, so the screen can lay it out or ask for it again.
  var onLoad = EventDispatcher()
  var onError = EventDispatcher()
}

// A picture from the network or a file on the iPhone, decoded off the main thread.
struct RemoteImageView: ExpoSwiftUI.View {
  @ObservedObject var props: RemoteImageProps
  @State private var image: UIImage?

  init(props: RemoteImageProps) {
    self.props = props
  }

  var body: some View {
    Group {
      if let image {
        // A picture keeps its own proportions inside whatever frame it is given, or fills and crops when asked.
        if props.fill {
          Image(uiImage: image)
            .renderingMode(props.template ? .template : .original)
            .resizable()
            .aspectRatio(contentMode: .fill)
            .clipped()
        } else {
          Image(uiImage: image)
            .renderingMode(props.template ? .template : .original)
            .resizable()
            .aspectRatio(contentMode: .fit)
        }
      } else if let placeholder = props.placeholder {
        Image(systemName: placeholder).resizable().aspectRatio(contentMode: .fit)
      } else {
        Color.clear
      }
    }
    .task(id: props.url) { await load() }
  }

  private func load() async {
    image = nil
    guard let url = props.url else { return }
    do {
      let (data, _) = try await URLSession.shared.data(from: url)
      guard let read = UIImage(data: data) else { throw URLError(.cannotDecodeContentData) }
      let ready = await read.byPreparingForDisplay() ?? read
      if Task.isCancelled { return }
      image = ready
      props.onLoad(["source": ["width": ready.size.width, "height": ready.size.height]])
    } catch {
      if Task.isCancelled { return }
      props.onError(["error": error.localizedDescription])
    }
  }
}
