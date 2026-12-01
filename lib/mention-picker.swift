import AppKit
import ApplicationServices

func attribute<T>(_ node: AXUIElement, _ name: String) -> T? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(node, name as CFString, &value) == .success else { return nil }
    return value as? T
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data(message.utf8))
    exit(1)
}

let args = CommandLine.arguments
guard args.count == 5, let x = Double(args[2]), let y = Double(args[3]),
      let windowID = CGWindowID(args[4]),
      let front = NSWorkspace.shared.frontmostApplication,
      front.bundleIdentifier?.lowercased() == "com.tencent.xinwechat" else {
    fail("微信窗口未处于前台")
}

let app = AXUIElementCreateApplication(front.processIdentifier)
AXUIElementSetMessagingTimeout(app, 1)

func stillFront() -> Bool {
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == front.processIdentifier,
          let main: AXUIElement = attribute(app, kAXMainWindowAttribute),
          let title: String = attribute(main, kAXTitleAttribute), title == args[1],
          let value: AXValue = attribute(main, kAXPositionAttribute) else { return false }
    var position = CGPoint.zero
    return AXValueGetValue(value, .cgPoint, &position) && abs(position.x - x) < 2 && abs(position.y - y) < 2
}

func rect(_ row: [String: Any]) -> CGRect? {
    guard let bounds = row[kCGWindowBounds as String] as? NSDictionary else { return nil }
    return CGRect(dictionaryRepresentation: bounds as CFDictionary)
}

func hasMentionPopup() -> Bool {
    guard let rows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]],
          let chatIndex = rows.firstIndex(where: {
              ($0[kCGWindowNumber as String] as? CGWindowID) == windowID
                  && ($0[kCGWindowOwnerPID as String] as? pid_t) == front.processIdentifier
          }),
          let chat = rect(rows[chatIndex]), abs(chat.minX - x) < 2, abs(chat.minY - y) < 2 else { return false }

    let composerArea = CGRect(x: chat.minX, y: chat.maxY - chat.height * 0.45,
                              width: chat.width, height: chat.height * 0.45)
    // Bare Return selects a candidate while the popup is present. With no
    // popup, leave the literal @name in the same draft for final submission.
    return rows.prefix(upTo: chatIndex).contains { row in
        (row[kCGWindowOwnerPID as String] as? pid_t) == front.processIdentifier
            && (row[kCGWindowLayer as String] as? Int) == 3
            && (row[kCGWindowAlpha as String] as? Double ?? 0) > 0
            && rect(row)?.intersects(composerArea) == true
    }
}

guard stillFront() else { fail("目标群聊窗口已变化") }
for _ in 0..<8 {
    if hasMentionPopup() {
        guard stillFront(),
              let source = CGEventSource(stateID: .hidSystemState),
              let down = CGEvent(keyboardEventSource: source, virtualKey: 0x24, keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: 0x24, keyDown: false) else {
            fail("目标群聊窗口已变化")
        }
        down.flags = []
        up.flags = []
        down.postToPid(front.processIdentifier)
        usleep(24_000)
        up.postToPid(front.processIdentifier)
        usleep(75_000)
        print("true")
        exit(0)
    }
    usleep(40_000)
}
print("false")
