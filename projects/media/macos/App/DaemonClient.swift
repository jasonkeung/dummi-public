import DiskArbitration
import Foundation
import Security

struct MediaFailure: LocalizedError {
    let message: String
    var errorDescription: String? { message }
    init(_ message: String) { self.message = message }
}

struct Camera: Decodable, Identifiable {
    var id: String { volume }
    let volume: String
    let name: String
    let paired: Bool
    let cloudDevice: String?
    let autoFree: Bool
    let connectionId: String?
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
        guard let connectionId, state != "disconnected" else { return nil }
        var fields: [String: Any] = ["connectionId": connectionId, "name": name, "state": state]
        fields["completedItems"] = completedItems
        fields["totalItems"] = totalItems
        fields["completedBytes"] = completedBytes
        fields["totalBytes"] = totalBytes
        fields["etaSeconds"] = etaSeconds
        fields["verifiedBytes"] = verifiedBytes
        return fields
    }
}

struct DaemonStatus: Decodable {
    let devices: [Camera]
    let diagnostics: [String]
    let uploadWaiting: Bool?
    let cloudConnected: Bool
}

struct DriveDevice: Decodable, Identifiable {
    let id: String
    let name: String
}

struct ConnectionSettings: Codable {
    let url: String
    let cap: Int64
    let library: String

    static let defaults = ConnectionSettings(
        url: "http://127.0.0.1:8000", cap: 100_000_000_000, library: WebOrigin.trusted.description + "/media"
    )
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
            let read = output.fileHandleForReading
            guard let data = try read.read(upToCount: 4096), data.count < 4096 else {
                throw MediaFailure("The camera service could not start.")
            }
            hello = try JSONDecoder().decode(Hello.self, from: data)
        } catch {
            try? input.fileHandleForWriting.close()
            throw MediaFailure("The camera service could not start.")
        }
        self.process = process
        self.input = input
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
        DASessionScheduleWithRunLoop(session, CFRunLoopGetMain(), kCFRunLoopDefaultMode)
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
        DASessionUnscheduleFromRunLoop(session, CFRunLoopGetMain(), kCFRunLoopDefaultMode)
    }
}
