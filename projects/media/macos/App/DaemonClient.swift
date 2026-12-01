import Darwin
import DiskArbitration
import Foundation
import Security

struct MediaFailure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
    init(_ message: String) { self.message = message }
}

struct Camera: Decodable, Identifiable {
    enum State: String, Decodable {
        case unpaired, copying, clearing, paused, disconnected
        case waitingForSpace = "waiting_for_space"
        case preparingUnplug = "preparing_unplug"
        case readyToUnplug = "ready_to_unplug"
        case backedUp = "backed_up"

        var bridgeState: String {
            switch self {
            case .preparingUnplug: return "preparing"
            case .readyToUnplug: return "ready"
            case .copying, .waitingForSpace: return "backing-up"
            default: return "connected"
            }
        }
    }
    var id: String { volume }
    let volume: String
    let name: String
    let paired: Bool
    let cloudDevice: String?
    let autoFree: Bool
    let connectionId: String?
    let cameraState: State
    // Retain the older cloud-progress display while the camera is idle.
    let state: String
    let paused: Bool?
    let completedItems: Int?
    let totalItems: Int?
    let completedBytes: Int64?
    let totalBytes: Int64?
    let etaSeconds: Int?
    let verifiedBytes: Int64?
    let leftItems: Int?
    let notice: String?

    var bridgeStatus: [String: Any]? {
        guard let connectionId, cameraState != .disconnected else { return nil }
        let bridgeState = cameraState == .backedUp && state == "backing-up"
            ? state : cameraState.bridgeState
        var fields: [String: Any] = ["connectionId": connectionId, "name": name, "state": bridgeState]
        fields["completedItems"] = completedItems
        fields["totalItems"] = totalItems
        fields["completedBytes"] = completedBytes
        fields["totalBytes"] = totalBytes
        fields["etaSeconds"] = etaSeconds
        fields["verifiedBytes"] = autoFree || cameraState == .clearing || cameraState == .paused ? 0 : verifiedBytes
        return fields
    }
}

struct DaemonStatus: Decodable {
    enum UploadState: String, Decodable {
        case idle, uploading, retrying
        case needsConnection = "needs_connection"
    }
    let devices: [Camera]
    let diagnostics: [String]
    let cloudUploadState: UploadState
    let cloudConnected: Bool
    let backgroundUploads: BackgroundUploads?
    let clearOperations: [ClearOperation]?
}

struct ClearOperation: Decodable, Identifiable {
    enum State: String, Decodable { case running, completed, stopped, attention }
    let id: String
    let connectionId: String
    let volume: String
    let cameraName: String
    let state: State
    let targetItems: Int
    let targetBytes: Int64
    let processedItems: Int
    let processedBytes: Int64
    let removedItems: Int
    let removedBytes: Int64
    let skippedItems: Int
    let skippedBytes: Int64
}

struct BackgroundUploads: Decodable {
    let pendingItems: Int
    let pendingBytes: Int64
    let verifiedItems: Int
    let verifiedBytes: Int64
    let pendingItemsForCurrentConnection: Int
}

struct DriveDevice: Decodable, Identifiable {
    let id: String
    let name: String
}

struct ConnectionSettings: Codable {
    let url: String
    let cap: Int64
    let library: String

    static let defaults: ConnectionSettings = {
        let api = (Bundle.main.object(forInfoDictionaryKey: "DummiAPIOrigin") as? String)
            .flatMap { try? WebOrigin.api($0) }
        return ConnectionSettings(
            url: api?.description ?? "", cap: 100_000_000_000, library: WebOrigin.trusted.defaultLibraryURL
        )
    }()
}

enum TokenStore {
    private static let service = "com.jasonkeung.dummimedia.ingest"

    static func legacyExists(_ service: String) -> Bool {
        [kSecAttrService, kSecAttrAccount].contains {
            SecItemCopyMatching([kSecClass as String: kSecClassGenericPassword, $0 as String: service] as CFDictionary, nil)
                == errSecSuccess
        }
    }

    private static func query(_ origin: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: origin]
    }

    static func read(_ origin: String) throws -> String {
        var fields = query(origin)
        fields[kSecReturnData as String] = true
        var result: CFTypeRef?
        switch SecItemCopyMatching(fields as CFDictionary, &result) {
        case errSecItemNotFound: return ""
        case errSecSuccess:
            guard let data = result as? Data, let token = String(data: data, encoding: .utf8) else {
                throw MediaFailure("The connection token could not be read.")
            }
            return token
        default: throw MediaFailure("The connection token could not be read.")
        }
    }

    static func save(_ token: String, for origin: String) throws {
        let fields = query(origin)
        let result: OSStatus
        if token.isEmpty {
            result = SecItemDelete(fields as CFDictionary)
            if result == errSecItemNotFound { return }
        } else {
            let update: [String: Any] = [kSecValueData as String: Data(token.utf8)]
            result = SecItemUpdate(fields as CFDictionary, update as CFDictionary)
            if result == errSecItemNotFound {
                let newItem = fields.merging(update) { current, _ in current }
                guard SecItemAdd(newItem as CFDictionary, nil) == errSecSuccess else {
                    throw MediaFailure("The connection token could not be saved.")
                }
                return
            }
        }
        guard result == errSecSuccess else { throw MediaFailure("The connection token could not be saved.") }
    }
}

final class NoRedirects: NSObject, URLSessionTaskDelegate {
    static let session = URLSession(
        configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil
    )

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}

actor DaemonClient {
    private struct Hello: Decodable {
        let port: Int
        let token: String
    }

    private let process: Process
    private let input: Pipe
    private let hello: Hello

    init(validation: String?) throws {
        let bundle = Bundle.main
        guard let script = bundle.resourceURL?.appendingPathComponent("SyncDaemon/daemon.py"),
              let python = bundle.object(forInfoDictionaryKey: "DummiPythonPath") as? String,
              let probe = bundle.object(forInfoDictionaryKey: "DummiFFprobePath") as? String,
              let ffmpeg = bundle.object(forInfoDictionaryKey: "DummiFFmpegPath") as? String else {
            throw MediaFailure("Build and open the Dummi Media app bundle.")
        }
        let process = Process()
        let input = Pipe()
        let output = Pipe()
        process.executableURL = URL(fileURLWithPath: python)
        process.arguments = ["-I", "-B", "-c", """
            import runpy, sys
            from pathlib import Path
            sys.argv = sys.argv[1:]
            sys.path.insert(0, str(Path(sys.argv[0]).parent))
            runpy.run_path(sys.argv[0], run_name="__main__")
            """, script.path, "--ffprobe", probe, "--ffmpeg", ffmpeg]
        if let validation {
            process.arguments?.append(contentsOf: ["--validation-volume", validation])
        } else if bundle.object(forInfoDictionaryKey: "DummiAllowCameraVolumes") as? Bool == true {
            process.arguments?.append("--enable-camera-volumes")
        } else {
            throw MediaFailure("This build uses a sample camera only. See the validation instructions.")
        }
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        try process.run()
        do {
            hello = try Self.readHello(from: output.fileHandleForReading)
        } catch {
            try? input.fileHandleForWriting.close()
            throw MediaFailure("The camera service could not start.")
        }
        self.process = process
        self.input = input
    }

    private static func readHello(from handle: FileHandle) throws -> Hello {
        let limit = 4096
        let deadline = DispatchTime.now().uptimeNanoseconds + 15_000_000_000
        let failure = MediaFailure("The camera service could not start.")
        var data = Data()
        var chunk = [UInt8](repeating: 0, count: 512)
        var input = pollfd(fd: handle.fileDescriptor, events: Int16(POLLIN), revents: 0)
        // Foundation's FileHandle read(upToCount:) may wait for the full
        // requested size or EOF. The daemon writes one line and keeps running.
        while data.count < limit {
            let now = DispatchTime.now().uptimeNanoseconds
            guard now < deadline else { throw failure }
            let milliseconds = Int32((deadline - now + 999_999) / 1_000_000)
            let ready = Darwin.poll(&input, 1, milliseconds)
            if ready < 0 && errno == EINTR { continue }
            guard ready > 0 else { throw failure }
            let count = chunk.withUnsafeMutableBytes { bytes in
                Darwin.read(input.fd, bytes.baseAddress, min(bytes.count, limit - data.count))
            }
            if count < 0 && errno == EINTR { continue }
            guard count > 0 else { throw failure }
            if let newline = chunk.prefix(count).firstIndex(of: 0x0A) {
                data.append(contentsOf: chunk.prefix(newline))
                return try JSONDecoder().decode(Hello.self, from: data)
            }
            data.append(contentsOf: chunk.prefix(count))
        }
        throw failure
    }

    func close() { try? input.fileHandleForWriting.close() }

    func request<R: Decodable>(_ path: String, body: Data? = nil, as: R.Type) async throws -> R {
        guard process.isRunning, let url = URL(string: "http://127.0.0.1:\(hello.port)\(path)") else {
            throw MediaFailure("The camera service stopped. Close and reopen Dummi Media.")
        }
        var request = URLRequest(url: url, timeoutInterval: 35)
        request.setValue("Bearer \(hello.token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        let (data, response) = try await NoRedirects.session.data(for: request)
        guard let response = response as? HTTPURLResponse, response.statusCode == 200 else {
            throw MediaFailure("Dummi Media could not finish. Check the connection and try again.")
        }
        return try JSONDecoder().decode(R.self, from: data)
    }
}

final class MountNotifications {
    private let session: DASession
    private let changed: (String?) -> Void

    init?(changed: @escaping (String?) -> Void) {
        guard let session = DASessionCreate(kCFAllocatorDefault) else { return nil }
        self.session = session
        self.changed = changed
        let context = Unmanaged.passUnretained(self).toOpaque()
        DASessionScheduleWithRunLoop(session, CFRunLoopGetMain(), RunLoop.Mode.default.rawValue as CFString)
        DARegisterDiskAppearedCallback(session, nil, Self.appeared, context)
        DARegisterDiskDisappearedCallback(session, nil, Self.disappeared, context)
    }

    private static let appeared: DADiskAppearedCallback = { _, context in
        guard let context else { return }
        Unmanaged<MountNotifications>.fromOpaque(context).takeUnretainedValue().changed(nil)
    }

    private static let disappeared: DADiskDisappearedCallback = { disk, context in
        guard let context else { return }
        let name = DADiskGetBSDName(disk).map { String(cString: $0) }
        Unmanaged<MountNotifications>.fromOpaque(context).takeUnretainedValue().changed(name)
    }

    deinit {
        DASessionUnscheduleFromRunLoop(session, CFRunLoopGetMain(), RunLoop.Mode.default.rawValue as CFString)
    }
}
