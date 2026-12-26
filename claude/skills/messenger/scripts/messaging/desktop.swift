import AppKit
import ApplicationServices

// Native AX avoids System Events' slow, fragile Electron traversal. The helper
// ships as source; desktop.mjs compiles it on demand with Apple's toolchain.
struct Request: Decodable {
    let service: String
    let action: String
    let window: String?
    let label: String?
    let text: String?
}
struct Node: Encodable {
    let index: Int
    let parent: Int
    let role: String
    let label: String
    let value: String
    let identifier: String
    let url: String
}
struct Window: Encodable {
    let title: String
    let nodes: [Node]
}
struct Snapshot: Encodable {
    let windows: [Window]
    let truncated: Bool
}
struct Failure: Error {
    let message: String
}
func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
    return value
}
func string(_ element: AXUIElement, _ name: String) -> String {
    if let value = attribute(element, name) as? String { return value }
    if let value = attribute(element, name) as? URL { return value.absoluteString }
    return ""
}
func label(_ element: AXUIElement) -> String {
    let description = string(element, kAXDescriptionAttribute)
    return description.isEmpty ? string(element, kAXTitleAttribute) : description
}
func children(_ element: AXUIElement) -> [AXUIElement] {
    (attribute(element, kAXChildrenAttribute) as? [AXUIElement]) ?? []
}
func elements(_ root: AXUIElement) -> [(AXUIElement, Int)] {
    var result: [(AXUIElement, Int)] = [(root, -1)]
    var index = 0
    while index < result.count && result.count < 6000 {
        for child in children(result[index].0).prefix(6000 - result.count) {
            result.append((child, index))
        }
        index += 1
    }
    return result
}
func editor(_ element: AXUIElement) -> Bool {
    let role = string(element, kAXRoleAttribute)
    return (role == kAXTextAreaRole || role == kAXTextFieldRole) && label(element).hasPrefix("Message ")
}
func run(_ request: Request) throws {
    let bundle: String
    switch request.service {
    case "slack": bundle = "com.tinyspeck.slackmacgap"
    case "discord": bundle = "com.hnc.Discord"
    default: throw Failure(message: "Unsupported desktop service.")
    }
    guard let running = NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first else {
        throw Failure(message: "Desktop app is not running. Open it, sign in and select the chat, or use token login.")
    }
    guard AXIsProcessTrusted() else {
        throw Failure(message: "Enable Accessibility for your terminal in System Settings > Privacy & Security > Accessibility.")
    }
    let app = AXUIElementCreateApplication(running.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 2)
    if request.action != "probe" {
        // Electron sometimes exposes only its shell until screen-reader support is enabled.
        AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
    }
    let windows = (attribute(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    switch request.action {
    case "snapshot", "probe":
        var truncated = false
        let result = windows.map { window in
            let entries = elements(window)
            truncated = truncated || entries.count >= 6000
            return Window(title: string(window, kAXTitleAttribute), nodes: entries.enumerated().map { index, entry in
                Node(index: index, parent: entry.1, role: string(entry.0, kAXRoleAttribute),
                     label: label(entry.0), value: string(entry.0, kAXValueAttribute),
                     identifier: string(entry.0, kAXIdentifierAttribute), url: string(entry.0, kAXURLAttribute))
            })
        }
        print(String(decoding: try JSONEncoder().encode(Snapshot(windows: result, truncated: truncated)), as: UTF8.self))
    case "draft", "clear", "send":
        let matches = windows.filter { string($0, kAXTitleAttribute) == request.window }
        guard matches.count == 1, let window = matches.first else {
            throw Failure(message: "Exact chat window is not uniquely open. Select the intended chat and draft again.")
        }
        let boxes = elements(window).map(\.0).filter { editor($0) && label($0) == request.label }
        guard boxes.count == 1, let box = boxes.first else {
            throw Failure(message: "No unique recognized compose box. This Electron layout is unsupported; use the official API.")
        }
        guard let text = request.text else { throw Failure(message: "Missing approved text.") }
        let current = string(box, kAXValueAttribute)
        switch request.action {
        case "draft":
            guard current.isEmpty || current == text else {
                throw Failure(message: "The compose box has different unsent text. Clear it explicitly first.")
            }
            guard AXUIElementSetAttributeValue(box, kAXValueAttribute as CFString, text as CFString) == .success else {
                throw Failure(message: "This compose box does not support AX text entry. Nothing was sent; use token login.")
            }
            // Electron may reject/normalize AXValue asynchronously: exact readback is required for approval.
            guard string(box, kAXValueAttribute) == text else {
                throw Failure(message: "The compose box did not accept the exact draft. Nothing was sent.")
            }
            print("{\"status\":\"drafted\",\"sent\":false}")
        case "clear":
            guard AXUIElementSetAttributeValue(box, kAXValueAttribute as CFString, "" as CFString) == .success else {
                throw Failure(message: "This compose box cannot be cleared through AX. Clear it manually.")
            }
            print("{\"status\":\"cleared\",\"sent\":false}")
        case "send":
            guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, current == text else {
                throw Failure(message: "Not sent. Compose box does not hold exactly the approved text.")
            }
            guard running.isActive, attribute(box, kAXFocusedAttribute) as? Bool == true else {
                throw Failure(message: "Not sent. Focus the exact chat's compose box in the desktop app, then retry.")
            }
            guard let down = CGEvent(keyboardEventSource: nil, virtualKey: 36, keyDown: true),
                  let up = CGEvent(keyboardEventSource: nil, virtualKey: 36, keyDown: false) else {
                throw Failure(message: "Cannot create Enter event. Nothing was sent.")
            }
            // PID-targeted Enter only; never global keystrokes, button searches or automatic retries.
            down.postToPid(running.processIdentifier)
            up.postToPid(running.processIdentifier)
            print("{\"status\":\"submitted\",\"sent\":null}")
        default: throw Failure(message: "Unsupported compose action.")
        }
    default: throw Failure(message: "Unsupported desktop action.")
    }
}
do {
    let request = try JSONDecoder().decode(Request.self, from: FileHandle.standardInput.readDataToEndOfFile())
    try run(request)
} catch {
    let message = (error as? Failure)?.message ?? "Desktop helper input or output failed."
    let data = try JSONSerialization.data(withJSONObject: ["error": message])
    print(String(decoding: data, as: UTF8.self))
    exit(1)
}
