import AppKit
import AuthenticationServices
import CryptoKit
import Security
import SwiftUI
import WebKit

struct WebOrigin: Equatable, CustomStringConvertible {
    static let trusted: WebOrigin = {
        if let value = Bundle.main.object(forInfoDictionaryKey: "DummiLibraryOrigin") as? String,
           let url = URL(string: value), let origin = WebOrigin(url), origin.scheme == "https" {
            return origin
        }
        return WebOrigin(URL(string: "http://127.0.0.1:8080")!)!
    }()
    private static let local = ["localhost", "127.0.0.1", "::1"]
    let scheme: String
    let host: String
    let port: Int

    init?(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme),
              let host = url.host?.lowercased(), !host.isEmpty,
              url.user == nil, url.password == nil else { return nil }
        self.scheme = scheme
        self.host = host.trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        port = url.port ?? (scheme == "https" ? 443 : 80)
        guard (1...65_535).contains(port) else { return nil }
    }

    var isLocal: Bool { Self.local.contains(host) }

    private var isCanonicalDrive: Bool {
        scheme == "https" && host == "drive.jasonkeung.com" && port == 443
    }

    var defaultLibraryURL: String { description + (isCanonicalDrive ? "/" : "/media") }

    var description: String {
        let authority = host.contains(":") ? "[\(host)]" : host
        let suffix = port == (scheme == "https" ? 443 : 80) ? "" : ":\(port)"
        return "\(scheme)://\(authority)\(suffix)"
    }

    static func api(_ string: String, validating: Bool = false) throws -> WebOrigin {
        let message = validating
            ? "Enter the loopback fixture API URL including its port."
            : "Enter an HTTPS API origin without a path."
        guard let url = URL(string: string), let origin = WebOrigin(url),
              url.path.isEmpty || url.path == "/", url.query == nil, url.fragment == nil else {
            throw MediaFailure(message)
        }
        if validating {
            guard origin.scheme == "http", origin.host == "127.0.0.1", origin.port != 80 else {
                throw MediaFailure(message)
            }
        } else if origin.scheme != "https" {
            throw MediaFailure(message)
        }
        return origin
    }

    static func library(_ string: String) throws -> URL {
        guard let url = URL(string: string), let origin = WebOrigin(url),
              (origin == .trusted || origin.isLocal), url.fragment == nil else {
            throw MediaFailure("Use the Drive URL or a local development address for the library.")
        }
        if origin.isCanonicalDrive, ["", "/media", "/media/"].contains(url.path),
           var canonical = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            canonical.path = "/"
            return canonical.url ?? url
        }
        return url
    }
}

@MainActor
final class BrowserSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private static let scheme = "com.jasonkeung.dummimedia"
    private static let redirect = "\(scheme)://auth/callback"
    private let window: NSWindow
    private var authentication: ASWebAuthenticationSession?

    init(window: NSWindow) { self.window = window }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { window }

    func signIn() async throws -> [String: String] {
        guard authentication == nil,
              let raw = Bundle.main.object(forInfoDictionaryKey: "DummiSupabaseURL") as? String,
              let key = Bundle.main.object(forInfoDictionaryKey: "DummiSupabaseKey") as? String,
              !key.isEmpty, let base = URL(string: raw), let origin = WebOrigin(base),
              origin.scheme == "https", base.path.isEmpty || base.path == "/",
              base.fragment == nil, base.query == nil else {
            throw MediaFailure("Google sign-in is not configured.")
        }
        var random = Data(count: 32)
        let result = random.withUnsafeMutableBytes { bytes in
            SecRandomCopyBytes(kSecRandomDefault, bytes.count, bytes.baseAddress!)
        }
        guard result == errSecSuccess else { throw MediaFailure("Google sign-in could not start.") }
        let verifier = Self.base64url(random)
        let challenge = Self.base64url(Data(SHA256.hash(data: Data(verifier.utf8))))
        var authorize = URLComponents(url: base.appendingPathComponent("auth/v1/authorize"), resolvingAgainstBaseURL: false)!
        authorize.queryItems = [
            URLQueryItem(name: "provider", value: "google"),
            URLQueryItem(name: "redirect_to", value: Self.redirect),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "s256"),
        ]
        guard let authorizationURL = authorize.url else { throw MediaFailure("Google sign-in could not start.") }
        let callback = try await authenticate(authorizationURL)
        let response = URLComponents(url: callback, resolvingAgainstBaseURL: false)
        let codes = response?.queryItems?.filter { $0.name == "code" } ?? []
        guard response?.scheme == Self.scheme, response?.host == "auth", response?.path == "/callback",
              response?.port == nil, response?.user == nil, response?.password == nil,
              response?.fragment == nil, codes.count == 1, let code = codes.first?.value, !code.isEmpty else {
            throw MediaFailure("Google sign-in did not return a valid response.")
        }
        let endpoint = base.appendingPathComponent("auth/v1/token")
        var exchange = URLComponents(url: endpoint, resolvingAgainstBaseURL: false)!
        exchange.queryItems = [URLQueryItem(name: "grant_type", value: "pkce")]
        guard let exchangeURL = exchange.url else { throw MediaFailure("Google sign-in could not finish.") }
        var request = URLRequest(url: exchangeURL, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue(key, forHTTPHeaderField: "apikey")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["auth_code": code, "code_verifier": verifier])
        let (data, http) = try await NoRedirects.session.data(for: request)
        struct Session: Decodable { let access_token: String; let refresh_token: String }
        guard (http as? HTTPURLResponse)?.statusCode == 200,
              let session = try? JSONDecoder().decode(Session.self, from: data),
              !session.access_token.isEmpty, !session.refresh_token.isEmpty else {
            throw MediaFailure("Google sign-in could not finish.")
        }
        return ["access_token": session.access_token, "refresh_token": session.refresh_token]
    }

    private func authenticate(_ url: URL) async throws -> URL {
        defer { authentication = nil }
        return try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: Self.scheme) { url, _ in
                if let url { continuation.resume(returning: url) }
                else { continuation.resume(throwing: MediaFailure("Google sign-in did not finish.")) }
            }
            session.presentationContextProvider = self
            authentication = session
            if !session.start() {
                continuation.resume(throwing: MediaFailure("Google sign-in could not open a browser."))
            }
        }
    }

    private static func base64url(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}

@MainActor
struct LibraryView: NSViewRepresentable {
    let model: MediaModel
    let url: URL

    func makeCoordinator() -> Coordinator { Coordinator(model: model, origin: WebOrigin(url)!) }

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        let controller = config.userContentController
        let coordinator = context.coordinator
        controller.addScriptMessageHandler(coordinator, contentWorld: .page, name: "dummiNative")
        controller.addUserScript(WKUserScript(
            source: coordinator.script, injectionTime: .atDocumentStart, forMainFrameOnly: true
        ))
        let view = WKWebView(frame: .zero, configuration: config)
        coordinator.view = view
        view.navigationDelegate = coordinator
        view.load(URLRequest(url: url))
        return view
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {}

    static func dismantleNSView(_ nsView: WKWebView, coordinator: Coordinator) {
        nsView.configuration.userContentController.removeScriptMessageHandler(forName: "dummiNative", contentWorld: .page)
        coordinator.view = nil
    }

    @MainActor
    final class Coordinator: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKDownloadDelegate {
        let model: MediaModel
        let origin: WebOrigin
        weak var view: WKWebView?
        private var generation = 0
        private var signingIn = false

        init(model: MediaModel, origin: WebOrigin) {
            self.model = model
            self.origin = origin
        }

        var script: String {
            """
            (() => {
                if (location.origin !== "\(origin)") return;
                const call = (action, connectionId) =>
                    window.webkit.messageHandlers.dummiNative.postMessage({action, connectionId});
                Object.defineProperty(window, "dummiMacBridge", {value: Object.freeze({
                    getStatus: () => call("getStatus", null),
                    prepareToUnplug: (id) => call("prepareToUnplug", id),
                    clearVerified: (id) => call("clearVerified", id),
                    signInWithGoogle: () => call("signInWithGoogle", null),
                })});
            })();
            """
        }

        func userContentController(
            _ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
            replyHandler: @escaping (Any?, String?) -> Void
        ) {
            let security = message.frameInfo.securityOrigin
            let defaultPort = security.protocol == "https" ? 443 : 80
            guard message.frameInfo.isMainFrame, message.webView === view,
                  security.protocol == origin.scheme, security.host == origin.host,
                  (security.port == 0 ? defaultPort : security.port) == origin.port,
                  let fields = message.body as? [String: Any], let action = fields["action"] as? String else {
                replyHandler(nil, "This page cannot access Dummi Media.")
                return
            }
            let generation = self.generation
            Task {
                do {
                    guard self.generation == generation, view?.url.flatMap(WebOrigin.init) == origin else {
                        throw MediaFailure("The library page changed.")
                    }
                    switch action {
                    case "getStatus":
                        if origin == .trusted || model.isValidating,
                           let camera = model.activeCamera, camera.paired, var status = camera.bridgeStatus {
                            if let id = camera.connectionId, model.isClearBusy(id) {
                                status["verifiedBytes"] = 0
                            }
                            replyHandler(status, nil)
                        } else {
                            replyHandler(NSNull(), nil)
                        }
                    case "prepareToUnplug", "clearVerified":
                        guard origin == .trusted || model.isValidating,
                              let id = fields["connectionId"] as? String, UUID(uuidString: id) != nil else {
                            throw MediaFailure("The camera connection changed.")
                        }
                        if action == "prepareToUnplug" { try await model.unplug(id) }
                        else { try await model.clear(id) }
                        replyHandler(NSNull(), nil)
                    case "signInWithGoogle":
                        guard origin == .trusted, !model.isValidating, let window = view?.window, !signingIn else {
                            throw MediaFailure("Google sign-in is not available on this page.")
                        }
                        signingIn = true
                        defer { signingIn = false }
                        let session = try await BrowserSignIn(window: window).signIn()
                        guard self.generation == generation, view?.url.flatMap(WebOrigin.init) == origin else {
                            throw MediaFailure("The library page changed during sign-in.")
                        }
                        replyHandler(session, nil)
                    default: throw MediaFailure("This action is not available.")
                    }
                } catch {
                    replyHandler(nil, (error as? MediaFailure)?.message ?? "Dummi Media could not finish this action.")
                }
            }
        }

        func webView(
            _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = action.request.url, let target = WebOrigin(url) else {
                decisionHandler(.cancel)
                return
            }
            if target == origin {
                decisionHandler(action.shouldPerformDownload ? .download : .allow)
            } else if storage(target), action.targetFrame != nil {
                decisionHandler(action.shouldPerformDownload ? .download : .allow)
            } else {
                decisionHandler(.cancel)
                if action.navigationType == .linkActivated, target.scheme == "https" {
                    NSWorkspace.shared.open(url)
                }
            }
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            generation += 1
        }

        func webView(
            _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
            decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
        ) {
            guard let url = response.response.url, let target = WebOrigin(url) else {
                decisionHandler(.cancel)
                return
            }
            let disposition = (response.response as? HTTPURLResponse)?
                .value(forHTTPHeaderField: "Content-Disposition")?.lowercased()
            if (target == origin || storage(target)), disposition?.hasPrefix("attachment") == true {
                decisionHandler(.download)
            } else {
                decisionHandler(target == origin ? .allow : .cancel)
            }
        }

        func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
            download.delegate = self
        }

        func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
            download.delegate = self
        }

        func download(
            _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
            completionHandler: @escaping (URL?) -> Void
        ) {
            guard let url = response.url, let target = WebOrigin(url),
                  (target == origin || storage(target)), let window = view?.window else {
                completionHandler(nil)
                return
            }
            let panel = NSSavePanel()
            panel.nameFieldStringValue = URL(fileURLWithPath: suggestedFilename).lastPathComponent
            panel.beginSheetModal(for: window) { result in
                completionHandler(result == .OK ? panel.url : nil)
            }
        }

        private func storage(_ target: WebOrigin) -> Bool {
            target.scheme == "https" && target.port == 443 && target.host.hasSuffix(".r2.cloudflarestorage.com")
        }
    }
}
