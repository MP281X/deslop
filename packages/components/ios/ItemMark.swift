import SwiftUI

// What stands for an item on its tile, as `native/tiles.ts` sends it.
struct ItemMark: Decodable, Equatable, Sendable {
  enum Kind: String, Decodable, Sendable { case logo, picture }

  let kind: Kind
  // The SF Symbol that stands in while there is no picture.
  var symbol: String?
  // Where a logo or a picture is: an address, or a path the page around the list fetches.
  var source: String?
  // It is on its way and not to be asked for now, as it just failed.
  var waits: Bool?
}

public struct PictureData: Sendable {
  let fetch: @Sendable (String) async throws -> Data
  public init(_ fetch: @escaping @Sendable (String) async throws -> Data) { self.fetch = fetch }
}

extension EnvironmentValues {
  // Fetches a tile's picture where its address alone is not enough, such as one that needs the session.
  @Entry public var pictureData: PictureData?
  // Tells the app of a picture that would not load.
  @Entry var itemLost: ItemLost? = nil
  // The tile a mark stands on.
  @Entry var itemId = ""
}

// Hears a picture that would not load: its item's id, where it is, and whether its host says there is none.
struct ItemLost {
  let tell: (String, String, Bool) -> Void

  init(_ tell: @escaping (String, String, Bool) -> Void) { self.tell = tell }
}

// A logo drawn whole in a square of `size`, or its symbol while there is none. Its tile names it for VoiceOver.
struct ItemMarkView: View {
  let mark: ItemMark
  let size: CGFloat

  var body: some View {
    Group {
      if mark.source != nil {
        MarkPicture(mark: mark, fill: false) { _ in symbol }.clipShape(.icon(size))
      } else {
        symbol
      }
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }

  private var symbol: some View {
    Image(systemName: mark.symbol ?? "app").font(.beside(size * 0.68))
  }
}

private extension VerticalAlignment {
  enum Face: AlignmentID {
    static func defaultValue(in context: ViewDimensions) -> CGFloat { context.height / 4 }
  }

  static let face = VerticalAlignment(Face.self)
}

// A picture decoded once for the size it is drawn at and kept, so a tile scrolled back draws it at once.
struct MarkPicture<Rest: View>: View {
  let mark: ItemMark
  let fill: Bool
  // Cut mostly at its foot: a face is in a cover's upper half.
  var upright = false
  // How strong the picture is; what stands in for it stays readable.
  var strength: Double = 1
  // What stands in for it while it is on its way, and once it would not load.
  @ViewBuilder let rest: (Bool) -> Rest
  @Environment(\.pictureData) private var fetch
  @Environment(\.itemLost) private var lost
  @Environment(\.itemId) private var id
  @State private var loaded: (source: String, picture: Decoded)?
  // The address that would not load.
  @State private var missing: String?
  @State private var frame: PictureFrame?
  @Environment(\.displayScale) private var scale

  private var source: String { mark.source ?? "" }

  // Any size of it, until the one for its frame is there.
  private var known: Decoded? {
    if let loaded, loaded.source == source { return loaded.picture }
    return URL(string: source).flatMap { DecodedImages.serving($0, frame: PictureFrame(width: 0, height: 0, fill: fill)) }
  }

  var body: some View {
    Color.clear
      .overlay(alignment: upright ? Alignment(horizontal: .center, vertical: .face) : .center) {
        if let known {
          // A picture that fills reaches past its frame; only its frame takes a tap or is read out.
          Image(uiImage: known.image).resizable().aspectRatio(contentMode: fill ? .fill : .fit).opacity(strength)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        } else {
          rest(missing == source)
        }
      }
      .clipped()
      .onGeometryChange(for: PictureFrame.self) { [scale, fill] in PictureFrame($0.size, scale: scale, fill: fill) } action: { frame = $0 }
      .task(id: "\(source) \(frame?.width ?? 0) \(frame?.height ?? 0) \(mark.waits == true)") {
        guard mark.waits != true, let frame, frame.width > 0, let url = URL(string: source) else { return }
        // Held from here on: the shared store may let go of it.
        if let known, known.serves(frame) {
          loaded = (source, known)
          return
        }
        let asked = KeptPictures.cleared
        @MainActor func retry(_ error: Error) -> Bool {
          if error is CancellationError || known != nil { return false }
          if fetch == nil {
            lost?.tell(id, source, error is PictureGone)
            return !(error is PictureGone)
          }
          missing = source
          return true
        }
        let data = await PictureLoad.data(source, fetch: { [fetch, source] in
          if let fetch { return try await fetch.fetch(source) }
          return try await PictureLoad.remote(url, asked: asked, keep: true)
        }, retry: retry)
        guard let data else { return }
        do {
          let decoded = try await RemoteImageView.draw(data, url: url, frame: frame, scale: scale, asked: asked)
          if !Task.isCancelled, asked == KeptPictures.cleared { loaded = (source, decoded) }
        } catch {
          if fetch == nil, !url.isFileURL {
            let name = KeptPictures.name(url.absoluteString)
            await Task.detached(priority: .utility) { KeptPictures.drop(name) }.value
          }
          if !Task.isCancelled { _ = retry(error) }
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
