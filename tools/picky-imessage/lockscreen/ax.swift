// Accessibility helper for loginwindow's lock screen. Must run under Terminal.app (it holds Agent's
// Accessibility grant). usage: ax <pid> dump | ax <pid> press <substring of title/description/identifier>
// press exits 0 after pressing the first matching AXPress element, 1 if none matched.
import Foundation
import ApplicationServices

let args = CommandLine.arguments
guard args.count >= 3, let pidv = Int32(args[1]) else { print("usage: ax <pid> dump|press <text>"); exit(2) }
let app = AXUIElementCreateApplication(pid_t(pidv))
let mode = args[2]
let target = args.count > 3 ? args[3].lowercased() : ""
if !AXIsProcessTrusted() { print("not trusted for Accessibility"); exit(3) }

func attr(_ e: AXUIElement, _ n: String) -> AnyObject? {
  var v: AnyObject?
  return AXUIElementCopyAttributeValue(e, n as CFString, &v) == .success ? v : nil
}

func walk(_ e: AXUIElement, _ d: Int) -> Bool {
  if d > 12 { return false }
  let role = attr(e, kAXRoleAttribute) as? String ?? ""
  let title = attr(e, kAXTitleAttribute) as? String ?? ""
  let desc = attr(e, kAXDescriptionAttribute) as? String ?? ""
  let ident = attr(e, "AXIdentifier") as? String ?? ""
  var names: CFArray?
  AXUIElementCopyActionNames(e, &names)
  let acts = (names as? [String]) ?? []
  if mode == "dump" {
    print(String(repeating: "  ", count: d) + "\(role) t='\(title)' d='\(desc)' id='\(ident)' acts=\(acts)")
  } else if acts.contains("AXPress"), [title, desc, ident].contains(where: { $0.lowercased().contains(target) }) {
    let r = AXUIElementPerformAction(e, kAXPressAction as CFString)
    print("pressed '\(ident.isEmpty ? desc : ident)' rc=\(r.rawValue)")
    return r == .success
  }
  for k in (attr(e, kAXChildrenAttribute) as? [AXUIElement]) ?? [] where walk(k, d + 1) { return true }
  return false
}

exit(walk(app, 0) || mode == "dump" ? 0 : 1)
