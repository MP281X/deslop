import ExpoModulesCore
import ExpoUI
import ImageIO
import Synchronization
import SwiftUI

final class RemoteImageProps: UIBaseViewProps {
  @Field var url: URL?
  // The picture's size once it is ready to draw, as React Native's image reports it, or that it could not be read, so the screen can lay it out or ask for it again.
  var onLoad = EventDispatcher()
  var onError = EventDispatcher()
}

// Pictures already decoded for the frame they were drawn in, so a row scrolled back into a list draws its picture at once instead of loading it again.
enum DecodedImages {
  static let cache = Synchronization.Mutex({
    let cache = NSCache<NSString, Decoded>()
    cache.countLimit = 300
    // Some 130 of OPM's covers, eight folded screens of them; iOS empties it when memory runs short.
    cache.totalCostLimit = 192 * 1024 * 1024
    return cache
  }())

  static func key(_ url: URL, frame: PictureFrame) -> NSString {
    "\(frame.scan ? "scan" : frame.fill ? "fill" : "fit")#\(url.absoluteString)" as NSString
  }

  static func serving(_ url: URL, frame: PictureFrame) -> Decoded? {
    cache.withLock { $0.object(forKey: key(url, frame: frame)) }.flatMap { $0.serves(frame) ? $0 : nil }
  }
}

final class Decoded: Sendable {
  let frame: PictureFrame
  let image: UIImage
  // The source's own size in pixels, upright, which the screen lays a page out by.
  let source: CGSize

  init(frame: PictureFrame, image: UIImage, source: CGSize) {
    self.frame = frame
    self.image = image
    self.source = source
  }

  // At its own size, which no larger frame improves, or decoded for one at least this large, so a fitted picture that shrinks its frame to its own shape is not decoded again.
  func serves(_ frame: PictureFrame) -> Bool {
    image.size.width * image.scale >= source.width || (self.frame.width >= frame.width && self.frame.height >= frame.height)
  }
}

// The frame a picture is drawn in, in pixels, and whether it fills it or fits inside it.
struct PictureFrame: Equatable, Sendable {
  let width: Int
  let height: Int
  let fill: Bool
  let scan: Bool

  init(width: Int, height: Int, fill: Bool, scan: Bool = false) {
    (self.width, self.height, self.fill, self.scan) = (width, height, fill, scan)
  }

  // Up to the next step, so a tile a little wider on the other screen keeps its picture.
  init(_ size: CGSize, scale: CGFloat, fill: Bool) {
    let step: CGFloat = 256
    self.init(width: Int((size.width * scale / step).rounded(.up) * step), height: Int((size.height * scale / step).rounded(.up) * step), fill: fill)
  }

  // A scan is decoded at one size, whatever frame it is drawn in.
  static let scan = PictureFrame(width: 0, height: 0, fill: false, scan: true)
}

// Its host says there is no such picture. Any other answer, or none, says nothing of it.
struct PictureGone: Error {}

private struct LoadKey: Equatable {
  let url: URL?
  let wake: Int
}

// A scanned page from the network or a file on the iPhone, decoded off the main thread once for every size a fold or a zoom draws it at.
struct RemoteImageView: ExpoSwiftUI.View {
  @ObservedObject var props: RemoteImageProps
  // The page last drawn and the address it came from; a new address draws nothing of the old one.
  @State private var loaded: (url: URL, image: UIImage)?
  // Counts returns to the foreground that found a scanned page still missing, so a load the system suspended or dropped in the background starts again.
  @State private var wake = 0
  @Environment(\.displayScale) private var scale

  init(props: RemoteImageProps) {
    self.props = props
  }

  private var shown: UIImage? {
    guard let url = props.url else { return nil }
    return loaded?.url == url ? loaded?.image : DecodedImages.serving(url, frame: .scan)?.image
  }

  var body: some View {
    Group {
      if let shown {
        // A picture keeps its own proportions inside whatever frame it is given.
        Image(uiImage: shown)
          .renderingMode(.original)
          .resizable()
          .aspectRatio(contentMode: .fit)
      } else {
        // Keep the proposed frame while the image is decoded, including after a remount.
        Color.clear.overlay { ProgressView() }
      }
    }
    .task(id: LoadKey(url: props.url, wake: wake)) { await load() }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
      if props.url != nil, shown == nil { wake += 1 }
    }
  }

  private func load() async {
    guard let url = props.url, loaded?.url != url else { return }
    do {
      let decoded = if let known = DecodedImages.serving(url, frame: .scan) { known } else { try await Self.picture(url, frame: .scan, scale: scale) }
      if Task.isCancelled { return }
      loaded = (url, decoded.image)
      props.onLoad(["source": ["width": decoded.source.width, "height": decoded.source.height]])
    } catch {
      if Task.isCancelled { return }
      props.onError(["error": error.localizedDescription])
    }
  }

  // Fetched, decoded for its frame and kept for the next view that draws it there.
  static func picture(_ url: URL, frame: PictureFrame, scale: CGFloat, fetch: (@Sendable (String) async throws -> Data)? = nil) async throws -> Decoded {
    let asked = KeptPictures.cleared
    let data = if let fetch { try await fetch(url.absoluteString) } else { try await bytes(of: url) }
    let decoded = try await decode(data, frame: frame, scale: scale)
    let cost = decoded.image.cgImage.map { $0.bytesPerRow * $0.height } ?? 0
    if KeptPictures.cleared == asked {
      DecodedImages.cache.withLock { $0.setObject(decoded, forKey: DecodedImages.key(url, frame: frame), cost: cost) }
    }
    return decoded
  }

  private static func bytes(of url: URL) async throws -> Data {
    let (data, response) = try await URLSession.shared.data(from: url)
    if let status = (response as? HTTPURLResponse)?.statusCode, status == 404 || status == 410 { throw PictureGone() }
    return data
  }

  // ImageIO draws the picture no larger than its frame needs, upright, never above its own size, and decodes it before it reaches the main thread.
  private static func decode(_ data: Data, frame: PictureFrame, scale: CGFloat) async throws -> Decoded {
    try await Task.detached(priority: .userInitiated) {
      guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary)
      else { throw URLError(.cannotDecodeContentData) }
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] ?? [:]
      let width = properties[kCGImagePropertyPixelWidth] as? CGFloat ?? 0
      let height = properties[kCGImagePropertyPixelHeight] as? CGFloat ?? 0
      let orientation = properties[kCGImagePropertyOrientation] as? UInt32 ?? 1
      // Orientations 5 to 8 turn the picture a quarter, so its upright width is the stored height.
      let upright = orientation >= 5 ? CGSize(width: height, height: width) : CGSize(width: width, height: height)
      let longest = max(upright.width, upright.height)
      // A filled frame is covered by the picture's shorter side, a fitted one holds its longer side.
      let ratios = [CGFloat(frame.width) / max(upright.width, 1), CGFloat(frame.height) / max(upright.height, 1)]
      let ratio = frame.fill ? (ratios.max() ?? 1) : (ratios.min() ?? 1)
      let pixels = longest > 0 ? min(longest, (longest * ratio).rounded(.up)) : CGFloat(max(frame.width, frame.height))
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: frame.scan ? min(longest, 3200) : pixels
      ]
      guard let drawn = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
      else { throw URLError(.cannotDecodeContentData) }
      if frame.scan {
        let page = paperBounds(drawn)
        return Decoded(
          frame: frame, image: UIImage(cgImage: page, scale: scale, orientation: .up),
          source: CGSize(width: page.width, height: page.height)
        )
      }
      return Decoded(
        frame: frame,
        image: UIImage(cgImage: drawn, scale: scale, orientation: .up),
        source: longest > 0 ? upright : CGSize(width: drawn.width, height: drawn.height)
      )
    }.value
  }
}

// A scan can have a white margin and a narrow printer's rule on any edge.
// Match the web reader at pixel precision, before fitting the page or spread.
// Even a single mark stops a cut. Never rewrite the cached file.
private func paperBounds(_ page: CGImage) -> CGImage {
  let w = page.width, h = page.height
  guard w < h, w > 16,
        let bitmap = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                               space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
        let pixels = bitmap.data?.assumingMemoryBound(to: UInt8.self)
  else { return page }
  bitmap.draw(page, in: CGRect(x: 0, y: 0, width: w, height: h))
  func margin(_ start: Int, _ step: Int, _ stride: Int, _ length: Int, _ depth: Int) -> Int {
    func line(_ at: Int, _ range: ClosedRange<UInt8>) -> Bool {
      for p in 0..<length {
        let index = 4 * (start + at * step + p * stride)
        guard range.contains(pixels[index]), range.contains(pixels[index + 1]),
              range.contains(pixels[index + 2]), pixels[index + 3] == 255 else { return false }
      }
      return true
    }
    var paper = 0
    while paper * 9 < depth && line(paper, 225...255) { paper += 1 }
    guard paper * 9 < depth else { return 0 }
    let fringe = paper > 0 && line(paper, 160...255) && line(paper + 1, 0...110) &&
      (0..<length).count { pixels[4 * (start + paper * step + $0 * stride)] < 225 } * 20 >= length
    let rule = fringe ? paper + 1 : paper
    var end = rule
    let limit = max(2, (depth + 299) / 300)
    while end - rule <= limit && line(end, 0...110) { end += 1 }
    return end > rule && end - rule <= limit ? end : paper
  }
  return withExtendedLifetime(bitmap) {
    let left = margin(0, 1, w, h, w), right = margin(w - 1, -1, w, h, w)
    let top = margin(0, w, 1, w, h), bottom = margin((h - 1) * w, -w, 1, w, h)
    return page.cropping(to: CGRect(x: left, y: top, width: w - left - right, height: h - top - bottom)) ?? page
  }
}
