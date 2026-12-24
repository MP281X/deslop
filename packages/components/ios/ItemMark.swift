import SwiftUI

// What stands for an item on its tile, as `native/tiles.ts` sends it.
struct ItemMark: Decodable, Equatable, Sendable {
  enum Kind: String, Decodable, Sendable { case logo, picture }

  let kind: Kind
  // The SF Symbol that stands in while there is no picture.
  var symbol: String?
  // Where a logo or a picture is: an address, or a path the page around the list fetches.
  var source: String?
}

extension EnvironmentValues {
  // Fetches a tile's picture where its address alone is not enough, such as one that needs the session.
  @Entry public var pictureData: (@Sendable (String) async throws -> Data)? = nil
  // Tells the app of a picture that would not load.
  @Entry var itemLost: ItemLost? = nil
  // The tile a mark stands on.
  @Entry var itemId = ""
}

// Hears a picture that would not load: its item's id, then where it is.
struct ItemLost {
  let tell: (String, String) -> Void

  init(_ tell: @escaping (String, String) -> Void) { self.tell = tell }
}

// A mark drawn in a square of `size`. Its tile names it for VoiceOver.
struct ItemMarkView: View {
  let mark: ItemMark
  let size: CGFloat
  // A picture's own corners, or a logo's; a picture fills its square and is cropped, a logo stands whole.
  var radius: CGFloat?

  var body: some View {
    content.accessibilityHidden(true)
  }

  @ViewBuilder
  private var content: some View {
    switch mark.kind {
    case .logo:
      if mark.source != nil {
        MarkPicture(mark: mark, fill: false) { _ in symbol(mark.symbol ?? "app", share: 0.68) }
          .frame(width: size, height: size)
          .clipShape(.rect(cornerRadius: radius ?? size * 0.22))
      } else {
        symbol(mark.symbol ?? "app", share: 0.68)
      }
    case .picture:
      ZStack {
        Color(uiColor: .tertiarySystemFill)
        if mark.source != nil {
          MarkPicture(mark: mark, fill: true) { _ in standIn }
        } else {
          standIn
        }
      }
      .frame(width: size, height: size)
      .clipShape(.rect(cornerRadius: radius ?? 7))
    }
  }

  private func symbol(_ name: String, share: CGFloat) -> some View {
    Image(systemName: name).font(.system(size: size * share, weight: .medium)).frame(width: size, height: size)
  }

  @ViewBuilder
  private var standIn: some View {
    if let name = mark.symbol { symbol(name, share: 0.5) }
  }
}

// A picture decoded once for the size it is drawn at and kept, so a tile scrolled back draws it at once.
struct MarkPicture<Rest: View>: View {
  let mark: ItemMark
  let fill: Bool
  // How strong the picture is; what stands in for it stays readable.
  var strength: Double = 1
  // What stands in for it while it is on its way, and once it would not load.
  @ViewBuilder let rest: (Bool) -> Rest
  @Environment(\.pictureData) private var fetch
  @Environment(\.itemLost) private var lost
  @Environment(\.itemId) private var id
  @State private var loaded: (source: String, image: UIImage)?
  @State private var missing = false
  @State private var size: CGSize = .zero
  @Environment(\.displayScale) private var scale

  private var source: String { mark.source ?? "" }

  private var known: UIImage? {
    if let loaded, loaded.source == source { return loaded.image }
    return URL(string: source).flatMap { DecodedImages.serving($0, frame: frame)?.image }
  }

  private var frame: PictureFrame {
    PictureFrame(
      width: Int((size.width * scale).rounded(.up)), height: Int((size.height * scale).rounded(.up)), fill: fill, scan: false)
  }

  var body: some View {
    Color.clear
      .overlay {
        if let known {
          // A picture that fills reaches past its frame; only its frame takes a tap or is read out.
          Image(uiImage: known).resizable().aspectRatio(contentMode: fill ? .fill : .fit).opacity(strength)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        } else {
          rest(missing)
        }
      }
      .clipped()
      .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
      .task(id: "\(source) \(frame.width)") {
        guard frame.width > 0, let url = URL(string: source) else { return }
        // Held from here on: the shared store may let go of it.
        if let ready = DecodedImages.serving(url, frame: frame) {
          loaded = (source, ready.image)
          return
        }
        missing = false
        for tries in 0... {
          if tries > 0 { try? await Task.sleep(for: .seconds(tries < 3 ? [2, 10][tries - 1] : 30)) }
          if Task.isCancelled { return }
          if let decoded = try? await RemoteImageView.picture(url, frame: frame, scale: scale, fetch: fetch) {
            if !Task.isCancelled { loaded = (source, decoded.image) }
            return
          }
          if Task.isCancelled || known != nil { return }
          // The app says where else it is; one the page fetches itself is asked for again for as long as it is on screen.
          guard fetch != nil else { return lost?.tell(id, source) ?? () }
          missing = true
        }
      }
  }
}

// Inline pictures, such as the bundled logos, each decoded once however many tiles draw it.
@MainActor
enum InlinePictures {
  private static let cache = NSCache<NSString, UIImage>()

  static func picture(_ source: String) -> UIImage? {
    if let known = cache.object(forKey: source as NSString) { return known }
    guard let comma = source.firstIndex(of: ","), let data = Data(base64Encoded: String(source[source.index(after: comma)...])),
      let read = UIImage(data: data)
    else { return nil }
    // Some encodings, such as a palette's, cannot be drawn ahead and are drawn as they are.
    let image = read.preparingForDisplay() ?? read
    cache.setObject(image, forKey: source as NSString)
    return image
  }
}
