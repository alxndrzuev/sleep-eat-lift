// selscale — слушатель весов для SEL на Mac (scalectl.js запускает, scale.js разбирает). Только принимает: ищет рекламные
// пакеты Bluetooth со служебными данными весов (0x181B — Mi Body Composition Scale 2, 0x181D — Mi Scale) и печатает в stdout
// по строке JSON: {"t":"state","v":"on|off|unauthorized|unsupported|other"} и {"t":"adv","u":"181B","d":"<hex>","r":-67}.
// Тот же пакет — не чаще раза в секунду. Закрылся stdin (SEL вышел) — выходим.
// Разрешение на Bluetooth macOS спрашивает от имени SEL (NSBluetoothAlwaysUsageDescription в Info.plist SEL).
import Foundation
import CoreBluetooth

setvbuf(stdout, nil, _IOLBF, 0)
func emit(_ obj: [String: Any]) {
  guard let d = try? JSONSerialization.data(withJSONObject: obj), let s = String(data: d, encoding: .utf8) else { return }
  print(s)
}

let UUIDS = [CBUUID(string: "181B"), CBUUID(string: "181D")]

final class Listener: NSObject, CBCentralManagerDelegate {
  var cm: CBCentralManager!
  var last: [String: (String, Date)] = [:]
  override init() { super.init(); cm = CBCentralManager(delegate: self, queue: nil) }

  func centralManagerDidUpdateState(_ c: CBCentralManager) {
    let v: String
    switch c.state {
    case .poweredOn: v = "on"
    case .poweredOff: v = "off"
    case .unauthorized: v = "unauthorized"
    case .unsupported: v = "unsupported"
    default: v = "other"
    }
    emit(["t": "state", "v": v])
    if c.state == .poweredOn { c.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: true]) }
  }

  func centralManager(_ c: CBCentralManager, didDiscover p: CBPeripheral, advertisementData a: [String: Any], rssi: NSNumber) {
    guard let sd = a[CBAdvertisementDataServiceDataKey] as? [CBUUID: Data] else { return }
    for (u, d) in sd where UUIDS.contains(u) {
      let hex = d.map { String(format: "%02x", $0) }.joined()
      let key = u.uuidString, now = Date()
      if let (h, t) = last[key], h == hex, now.timeIntervalSince(t) < 1 { continue }
      last[key] = (hex, now)
      emit(["t": "adv", "u": key, "d": hex, "r": rssi.intValue])
    }
  }
}

let listener = Listener()
DispatchQueue.global().async {                    // stdin закрылся — SEL вышел или остановил слушатель
  while readLine() != nil {}
  exit(0)
}
RunLoop.main.run()
