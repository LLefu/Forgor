// Forgor's ad blocker helper. Reads one JSON request per line on stdin and
// answers one JSON line on stdout (same `id`). Requests:
//
//   {"id":1,"cmd":"init","dir":"<engine folder>","scriptlets":"<scriptlets.js>"}
//   {"id":2,"cmd":"convert","input":"<rules.txt>","json":"<out.json>","advanced":"<out.txt>"}
//   {"id":3,"cmd":"engine","advanced":"<advanced rules.txt>"}
//   {"id":4,"cmd":"lookup","url":"https://…","top":"https://…"|null}
//
// Everything that decides what gets blocked is AdGuard's (SafariConverterLib,
// @adguard/scriptlets); this file only carries requests to it.

import ContentBlockerConverter
import FilterEngine
import Foundation
import JavaScriptCore

setvbuf(stdout, nil, _IOLBF, 0)

var webExtension: WebExtension?
var scriptletContext: JSContext?
var scriptletCode: JSValue?
/// Scriptlet code by name + arguments: the same few run on most pages.
var scriptletCache: [String: String] = [:]

func reply(_ id: Any?, _ fields: [String: Any]) {
    var out = fields
    out["id"] = id ?? NSNull()
    if let data = try? JSONSerialization.data(withJSONObject: out),
       let line = String(data: data, encoding: .utf8)
    {
        print(line)
    }
}

func fail(_ id: Any?, _ message: String) {
    reply(id, ["error": message])
}

func readText(_ path: String) throws -> String {
    var text = try String(contentsOfFile: path, encoding: .utf8)
    text.makeContiguousUTF8()
    return text
}

/// Code for one scriptlet, made by AdGuard's own Scriptlets library.
func codeFor(name: String, args: [String]) -> String? {
    let key = ([name] + args).joined(separator: "\u{0}")
    if let hit = scriptletCache[key] { return hit }
    guard let fn = scriptletCode,
          let value = fn.call(withArguments: [name, args]),
          value.isString,
          let code = value.toString(),
          !code.isEmpty
    else { return nil }
    if scriptletCache.count > 2000 { scriptletCache.removeAll() }
    scriptletCache[key] = code
    return code
}

func handle(_ request: [String: Any]) {
    let id = request["id"]
    switch request["cmd"] as? String {
    case "init":
        guard let dir = request["dir"] as? String, let scriptlets = request["scriptlets"] as? String else {
            return fail(id, "init needs dir and scriptlets")
        }
        do {
            webExtension = try WebExtension(containerURL: URL(fileURLWithPath: dir, isDirectory: true))
            let context = JSContext()!
            var problem: String?
            context.exceptionHandler = { _, error in problem = error?.toString() }
            context.evaluateScript(try readText(scriptlets))
            if let problem = problem { return fail(id, "scriptlets: \(problem)") }
            scriptletContext = context
            scriptletCode = context.objectForKeyedSubscript("forgorScriptletCode")
            if scriptletCode?.isUndefined ?? true { return fail(id, "scriptlets: no forgorScriptletCode") }
            reply(id, ["ok": true, "library": ContentBlockerConverterVersion.library])
        } catch {
            fail(id, "init: \(error)")
        }

    case "convert":
        guard let input = request["input"] as? String,
              let json = request["json"] as? String,
              let advanced = request["advanced"] as? String
        else { return fail(id, "convert needs input, json and advanced") }
        do {
            let lines = try readText(input).components(separatedBy: "\n")
            let result = ContentBlockerConverter().convertArray(
                rules: lines,
                safariVersion: SafariVersion.autodetect(),
                advancedBlocking: true,
                maxJsonSizeBytes: nil,
                progress: nil
            )
            try result.safariRulesJSON.write(toFile: json, atomically: true, encoding: .utf8)
            try (result.advancedRulesText ?? "").write(toFile: advanced, atomically: true, encoding: .utf8)
            reply(id, [
                "rules": result.safariRulesCount,
                "advanced": result.advancedRulesCount,
                "discarded": result.discardedSafariRules,
                "errors": result.errorsCount,
            ])
        } catch {
            fail(id, "convert: \(error)")
        }

    case "engine":
        guard let advanced = request["advanced"] as? String else { return fail(id, "engine needs advanced") }
        guard let ext = webExtension else { return fail(id, "not initialized") }
        do {
            _ = try ext.buildFilterEngine(rules: try readText(advanced))
            scriptletCache.removeAll()
            reply(id, ["ok": true])
        } catch {
            fail(id, "engine: \(error)")
        }

    case "lookup":
        guard let ext = webExtension else { return fail(id, "not initialized") }
        guard let text = request["url"] as? String, let url = URL(string: text) else { return fail(id, "lookup needs url") }
        let top = (request["top"] as? String).flatMap { URL(string: $0) }
        guard let conf = ext.lookup(pageUrl: url, topUrl: top) else {
            return reply(id, ["css": [String](), "extendedCss": [String](), "js": [String](), "scriptlets": [String]()])
        }
        let scriptlets = conf.scriptlets.compactMap { codeFor(name: $0.name, args: $0.args) }
        reply(id, ["css": conf.css, "extendedCss": conf.extendedCss, "js": conf.js, "scriptlets": scriptlets])

    default:
        fail(id, "unknown command")
    }
}

while let line = readLine(strippingNewline: true) {
    if line.isEmpty { continue }
    guard let data = line.data(using: .utf8),
          let request = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else {
        fail(nil, "not JSON")
        continue
    }
    autoreleasepool { handle(request) }
}
