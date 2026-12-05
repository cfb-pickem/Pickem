import Foundation
import CoreGraphics
// CGEvent poster for lockscreen/login.sh. Must run under Terminal.app (Accessibility grant).
// usage: ev move x y | click x y | key code | type "text" | sleep s
let src = CGEventSource(stateID: .hidSystemState)
var a = Array(CommandLine.arguments.dropFirst())
func post(_ e: CGEvent?) { e?.post(tap: .cghidEventTap); usleep(30000) }
while !a.isEmpty {
  let cmd = a.removeFirst()
  switch cmd {
  case "move":
    let x = Double(a.removeFirst())!, y = Double(a.removeFirst())!
    post(CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: CGPoint(x:x,y:y), mouseButton: .left))
  case "click":
    let x = Double(a.removeFirst())!, y = Double(a.removeFirst())!
    let p = CGPoint(x:x,y:y)
    post(CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left))
    post(CGEvent(mouseEventSource: src, mouseType: .leftMouseDown, mouseCursorPosition: p, mouseButton: .left))
    post(CGEvent(mouseEventSource: src, mouseType: .leftMouseUp, mouseCursorPosition: p, mouseButton: .left))
  case "key":
    let k = CGKeyCode(UInt16(a.removeFirst())!)
    post(CGEvent(keyboardEventSource: src, virtualKey: k, keyDown: true))
    post(CGEvent(keyboardEventSource: src, virtualKey: k, keyDown: false))
  case "type":
    for ch in a.removeFirst().utf16 {
      var c = ch
      let d = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: true); d?.keyboardSetUnicodeString(stringLength: 1, unicodeString: &c); post(d)
      let u = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: false); u?.keyboardSetUnicodeString(stringLength: 1, unicodeString: &c); post(u)
    }
  case "sleep":
    usleep(UInt32(Double(a.removeFirst())! * 1_000_000))
  default: break
  }
}
