import CoreImage
import ExpoModulesCore
import ImageIO
import PDFKit
import SwiftUI

public final class TripsTicketModule: Module {
    public func definition() -> ModuleDefinition {
        Name("TripsTicket")
        View(TripsHomeView.self)
        AsyncFunction("codes") { (uri: String) -> [[String: String]] in
            guard let url = URL(string: uri), url.isFileURL, let data = try? Data(contentsOf: url) else { return [] }
            return TicketCodes.read(data, pdf: url.pathExtension == "pdf").map {
                ["src": $0.png.base64EncodedString(), "text": $0.text]
            }
        }
    }
}

// PDFKit's automatic scale fits width in landscape. Keep the whole ticket
// visible on entry, preserving any additional pinch zoom, and the spot under it, through a fold.
private final class TicketPDF: PDFView {
    private var fitted = CGSize.zero
    private var fit: CGFloat = 0
    // What stood in the middle when a finger last moved the page, and how far in it was zoomed. A fold moves the page before it lays it out, and an open phone may not be able to centre the spot, so neither changes it.
    private var kept: (spot: CGPoint, zoom: CGFloat)?
    private var observation: NSKeyValueObservation?

    override func layoutSubviews() {
        let pages = subviews.lazy.compactMap { $0 as? UIScrollView }.first
        let zoom = fit > 0 ? max(1, scaleFactor / fit) : 1
        // A double tap zooms without a finger moving the page.
        let spot = kept.flatMap { abs($0.zoom - zoom) < 0.01 ? $0.spot : nil } ?? pages.map(middle(of:))
        super.layoutSubviews()
        guard bounds.size != fitted, bounds.width > 0, bounds.height > 0,
              let page = currentPage ?? document?.page(at: 0) else { return }
        let size = page.bounds(for: displayBox).size
        guard size.width > 0, size.height > 0 else { return }
        fitted = bounds.size
        let rotated = page.rotation % 180 != 0
        fit = min(bounds.width / (rotated ? size.height : size.width),
                  bounds.height / (rotated ? size.width : size.height))
        minScaleFactor = fit
        maxScaleFactor = max(12, fit * 6)
        scaleFactor = min(maxScaleFactor, fit * zoom)
        guard let pages, let spot else { return }
        observation = observation ?? pages.observe(\.contentOffset) { [weak self] pages, _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                let zoom = self.scaleFactor / self.fit
                if pages.isTracking || pages.isDecelerating || pages.isZooming {
                    self.kept = (self.middle(of: pages), zoom)
                } else if self.bounds.size == self.fitted, let kept = self.kept, abs(kept.zoom - zoom) >= 0.01 {
                    // A double tap left the spot, and the next one may zoom as far somewhere else.
                    self.kept = nil
                }
            }
        }
        guard zoom > 1 else { return }
        func offset(_ fraction: CGFloat, _ length: CGFloat, _ room: CGFloat) -> CGFloat {
            length > room ? min(length - room, max(0, fraction * length - room / 2)) : (length - room) / 2
        }
        pages.contentOffset = CGPoint(x: offset(spot.x, pages.contentSize.width, bounds.width),
                                      y: offset(spot.y, pages.contentSize.height, bounds.height))
        kept = (spot, scaleFactor / fit)
    }

    private func middle(of pages: UIScrollView) -> CGPoint {
        CGPoint(x: (pages.contentOffset.x + fitted.width / 2) / max(pages.contentSize.width, 1),
                y: (pages.contentOffset.y + fitted.height / 2) / max(pages.contentSize.height, 1))
    }
}

struct TicketPages: UIViewRepresentable {
    let url: URL
    // What VoiceOver reads for the ticket: its name, never the file it was saved to.
    let label: String

    func makeUIView(context: Context) -> UIView {
        let view = TicketPDF()
        view.backgroundColor = .clear
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        // A photo is one page, upright and as wide as paper, so it zooms and folds as a PDF does.
        if url.pathExtension == "jpg", let file = CGImageSourceCreateWithURL(url as CFURL, nil),
           let photo = CGImageSourceCreateThumbnailAtIndex(file, 0, [
               kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
               kCGImageSourceThumbnailMaxPixelSize: 4096
           ] as CFDictionary),
           let page = PDFPage(image: UIImage(cgImage: photo, scale: CGFloat(photo.width) / 600, orientation: .up)) {
            view.document = PDFDocument()
            view.document?.insert(page, at: 0)
            // A photo has no text for VoiceOver, so it reads the ticket's name.
            view.isAccessibilityElement = true
            view.accessibilityLabel = label
            view.accessibilityTraits = .image
        } else {
            view.document = PDFDocument(url: url)
        }
        guard let document = view.document, !document.isLocked, document.pageCount > 0 else {
            let error = UILabel()
            error.text = "Couldn’t open this ticket."
            error.textAlignment = .center
            error.numberOfLines = 0
            error.frame = view.bounds
            error.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(error)
            return view
        }
        view.displaysPageBreaks = false
        if document.pageCount == 1 { view.displayMode = .singlePage }
        return view
    }

    // Only a new file creates a new PDFView. Live board edits leave its zoom and page alone.
    func updateUIView(_ view: UIView, context: Context) {}
}
