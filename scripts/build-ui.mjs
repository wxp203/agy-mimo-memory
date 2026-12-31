import * as fs from "node:fs"
import * as path from "node:path"
import { fileURLToPath } from "node:url"
import * as esbuild from "esbuild"

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const entryFile = path.join(rootDir, "src", "ui", "app.ts")
const templateFile = path.join(rootDir, "src", "ui", "template.html")
const outFile = path.join(rootDir, "assets", "settings-app.html")

const result = await esbuild.build({
  entryPoints: [entryFile],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  write: false,
})

const bundleCode = result.outputFiles?.[0]?.text
if (!bundleCode) {
  throw new Error("esbuild produced empty output")
}

const template = fs.readFileSync(templateFile, "utf8")
if (!template.includes("/* __APP_BUNDLE__ */")) {
  throw new Error("template.html is missing /* __APP_BUNDLE__ */ placeholder")
}

// Escape closing script tag just in case a string literal in bundled deps contains </script>
const safeBundle = bundleCode.replace(/<\/script/gi, "<\\/script")
const html = template.replace("/* __APP_BUNDLE__ */", () => safeBundle)

fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, html, "utf8")

console.log(`Built ${outFile} (${Buffer.byteLength(html, "utf8")} bytes)`)
