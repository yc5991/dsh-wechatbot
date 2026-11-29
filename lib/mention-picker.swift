import AppKit
import ApplicationServices

func attribute<T>(_ node: AXUIElement, _ name: String) -> T? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(node, name as CFString, &value) == .success else { return nil }
    return value as? T
}

func children(_ node: AXUIElement) -> [AXUIElement] { attribute(node, kAXChildrenAttribute) ?? [] }
func role(_ node: AXUIElement) -> String { attribute(node, kAXRoleAttribute) ?? "" }

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data(message.utf8))
    exit(1)
}

let args = CommandLine.arguments
guard (args.count == 5 || args.count == 6), let x = Double(args[3]), let y = Double(args[4]),
      let front = NSWorkspace.shared.frontmostApplication,
      front.bundleIdentifier?.lowercased() == "com.tencent.xinwechat" else {
    fail("微信窗口未处于前台")
}
let app = AXUIElementCreateApplication(front.processIdentifier)
AXUIElementSetMessagingTimeout(app, 1)
guard let window: AXUIElement = attribute(app, kAXMainWindowAttribute),
      let title: String = attribute(window, kAXTitleAttribute), title == args[2],
      let position: AXValue = attribute(window, kAXPositionAttribute) else {
    fail("无法确认目标群聊窗口")
}
var point = CGPoint.zero
guard AXValueGetValue(position, .cgPoint, &point), abs(point.x - x) < 2, abs(point.y - y) < 2 else {
    fail("目标群聊窗口位置已变化")
}

if args[1] == "draft" {
    guard let field: AXUIElement = attribute(app, kAXFocusedUIElementAttribute),
          role(field) == kAXTextAreaRole,
          let owner: AXUIElement = attribute(field, kAXWindowAttribute), CFEqual(owner, window) else {
        fail("无法读取目标群聊的输入框")
    }
    let value: String? = attribute(field, kAXValueAttribute)
    let rich: NSAttributedString? = value == nil ? attribute(field, kAXValueAttribute) : nil
    guard let text = value ?? rich?.string, let encoded = try? JSONEncoder().encode(text) else {
        fail("微信未提供输入框内容")
    }
    FileHandle.standardOutput.write(encoded)
    exit(0)
}

guard args[1] == "select", args.count == 6 else { fail("未知成员选择操作") }
let name = args[5]
let popupRoles: Set<String> = ["AXPopover", kAXMenuRole]
let rowRoles: Set<String> = [kAXRowRole, kAXCellRole, kAXMenuItemRole, kAXButtonRole]
var candidates: [AXUIElement] = []
var remainingNodes = 500

func find(_ node: AXUIElement, inPopup: Bool) {
    guard remainingNodes > 0 else { return }
    remainingNodes -= 1
    let kind = role(node)
    let popup = inPopup || popupRoles.contains(kind)
    if popup && rowRoles.contains(kind) {
        let labels: [String?] = [attribute(node, kAXTitleAttribute), attribute(node, kAXDescriptionAttribute),
                                 attribute(node, kAXValueAttribute)]
        let childTexts: [String] = children(node).compactMap { child in
            role(child) == kAXStaticTextRole ? attribute(child, kAXValueAttribute) : nil
        }
        if (labels.compactMap { $0 } + childTexts).contains(name) {
            if !candidates.contains(where: { CFEqual($0, node) }) { candidates.append(node) }
            return
        }
    }
    for child in children(node) { find(child, inPopup: popup) }
}

find(window, inPopup: false)
for node in children(app) where popupRoles.contains(role(node)) { find(node, inPopup: true) }
guard remainingNodes > 0, candidates.count == 1, let candidate = candidates.first else {
    fail(candidates.count > 1 ? "群成员候选存在同名，请使用唯一的群昵称" : "未找到可确认的群成员候选")
}
var actions: CFArray?
guard AXUIElementCopyActionNames(candidate, &actions) == .success,
      (actions as? [String])?.contains(kAXPressAction) == true else {
    fail("微信未提供该群成员候选的选择操作")
}
guard NSWorkspace.shared.frontmostApplication?.processIdentifier == front.processIdentifier,
      let current: AXUIElement = attribute(app, kAXMainWindowAttribute), CFEqual(current, window),
      AXUIElementPerformAction(candidate, kAXPressAction as CFString) == .success else {
    fail("未能选中群成员")
}
