import SwiftUI

// What stands for an item on its tile, as `native/tiles.ts` sends it.
struct ItemMark: Decodable, Equatable, Sendable {
  enum Kind: String, Decodable, Sendable { case logo, picture }

  let kind: Kind
  // The SF Symbol that stands in while there is no picture.
  var symbol: String?
  // Where a logo or a picture is: a file, an address, inline data, or a name such as `#a1`, one the list keeps once for all its tiles.
  var source: String?
  // A picture the app has not fetched yet: asked for by this name once the mark rests on screen.
  var wants: String?

  // Where its picture is; one the list keeps for all its tiles goes by its name.
  func placed(in pictures: [String: String]) -> String {
    let source = source ?? ""
    return source.hasPrefix("#") ? pictures[source] ?? "" : source
  }
}

extension EnvironmentValues {
  // The pictures a list keeps once for all its tiles, by name.
  @Entry var itemPictures: [String: String] = [:]
  // Asks the app for pictures it has not fetched.
  @Entry var itemWants: ItemWants? = nil
  // Tells the app of a picture that would not load.
  @Entry var itemLost: ItemLost? = nil
  // The tile a mark stands on.
  @Entry var itemId = ""
}

// Gathers what comes on screen together into one ask, so a list that opens asks once and not once a tile.
@MainActor
final class ItemWants {
  private let ask: ([String]) -> Void
  private var waiting: [String] = []

  init(_ ask: @escaping ([String]) -> Void) { self.ask = ask }

  func want(_ key: String) {
    if waiting.isEmpty {
      DispatchQueue.main.async { [self] in
        ask(waiting)
        waiting = []
      }
    }
    if !waiting.contains(key) { waiting.append(key) }
  }
}

// Hears a picture that would not load: its item's id, then the name it was wanted by, else where it is.
struct ItemLost {
  let tell: (String, String) -> Void

  init(_ tell: @escaping (String, String) -> Void) { self.tell = tell }
}

// Asks for a mark's picture while the app has none to give.
struct Wanted: ViewModifier {
  let mark: ItemMark
  @Environment(\.itemWants) private var wants

  func body(content: Content) -> some View {
    content.task(id: mark) {
      guard mark.source == nil, let name = mark.wants, let wants else { return }
      // One a scroll only passes is never fetched.
      try? await Task.sleep(for: .milliseconds(120))
      if !Task.isCancelled { wants.want(name) }
    }
  }
}

// A mark drawn in a square of `size`. Its tile names it for VoiceOver.
struct ItemMarkView: View {
  let mark: ItemMark
  let size: CGFloat
  // A picture's own corners, or a logo's; a picture fills its square and is cropped, a logo stands whole.
  var radius: CGFloat?
  @Environment(\.displayScale) private var scale
  @Environment(\.itemPictures) private var pictures

  var body: some View {
    content
      .accessibilityHidden(true)
      .modifier(Wanted(mark: mark))
  }

  @ViewBuilder
  private var content: some View {
    switch mark.kind {
    case .logo:
      if let art = InlinePictures.pixelArt(mark.placed(in: pictures)) {
        // Whole screen pixels to each of its own, so none is wider than the next; its clear margin may reach past the square.
        let side = max((size * scale / InlinePictures.pixels).rounded(), 1) * InlinePictures.pixels / scale
        Image(uiImage: art).interpolation(.none).resizable()
          .frame(width: side, height: side)
          .frame(width: size, height: size)
      } else if mark.source != nil {
        MarkPicture(mark: mark, fill: false) { Color.clear }
          .frame(width: size, height: size)
          .clipShape(.rect(cornerRadius: radius ?? size * 0.22))
      } else if mark.wants == nil || mark.symbol != nil {
        symbol(mark.symbol ?? "app", share: 0.68)
      } else {
        // On its way: it keeps its room.
        Color.clear.frame(width: size, height: size)
      }
    case .picture:
      ZStack {
        Color(uiColor: .tertiarySystemFill)
        if mark.source != nil {
          MarkPicture(mark: mark, fill: true) { standIn }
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
  @ViewBuilder let rest: Rest
  @Environment(\.itemPictures) private var pictures
  @Environment(\.itemLost) private var lost
  @Environment(\.itemId) private var id
  @State private var loaded: (source: String, image: UIImage)?
  @State private var size: CGSize = .zero
  @Environment(\.displayScale) private var scale

  private var source: String { mark.placed(in: pictures) }

  private var known: UIImage? {
    if source.hasPrefix("data:") { return InlinePictures.picture(source) }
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
          rest
        }
      }
      .clipped()
      .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
      .task(id: "\(source) \(frame.width)") {
        guard !source.hasPrefix("data:"), frame.width > 0, let url = URL(string: source) else { return }
        // Held from here on: the shared store may let go of it.
        if let ready = DecodedImages.serving(url, frame: frame) {
          loaded = (source, ready.image)
          return
        }
        do {
          let decoded = try await RemoteImageView.picture(url, frame: frame, scale: scale)
          if !Task.isCancelled { loaded = (source, decoded.image) }
        } catch {
          if !Task.isCancelled, known == nil { lost?.tell(id, mark.wants ?? source) }
        }
      }
  }
}

// Inline pictures, such as the bundled logos, each decoded once however many tiles draw it.
@MainActor
enum InlinePictures {
  // The apps' own marks are drawn by hand on this many pixels a side; every other bundled logo is a larger, smooth picture.
  static let pixels: CGFloat = 32
  private static let cache = NSCache<NSString, UIImage>()

  static func pixelArt(_ source: String) -> UIImage? {
    guard source.hasPrefix("data:"), let picture = picture(source), picture.size == CGSize(width: pixels, height: pixels) else { return nil }
    return picture
  }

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
