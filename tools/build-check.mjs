// Builds dist/check: the public trust-check page, directory and scoreboard. Static, free to host anywhere.
import fs from "node:fs"; import path from "node:path";
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const out = path.join(root, "dist/check"); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const cp = (a, b) => { fs.mkdirSync(path.dirname(path.join(out, b)), { recursive: true }); fs.cpSync(path.join(root, a), path.join(out, b), { recursive: true }); };
const O = JSON.parse(fs.readFileSync(path.join(root, "sites.json"), "utf8"))[process.argv.includes("--env") ? process.argv[process.argv.indexOf("--env") + 1] : "prod"];
fs.writeFileSync(path.join(out, "check.js"), fs.readFileSync(path.join(root, "src/check/check.js"), "utf8").replaceAll("{{DESK}}", O.desk));
fs.writeFileSync(path.join(out, "index.html"), fs.readFileSync(path.join(root, "src/check/index.html"), "utf8").replaceAll("{{DESK}}", O.desk));
cp("src/desk/lint.js", "lint.js"); cp("src/trust", "trust"); cp("src/desk/style.css", "style.css"); cp("dist/desk/favicon.svg", "favicon.svg");
cp("data/scoreboard.json", "data/scoreboard.json");
fs.writeFileSync(path.join(out, "_headers"), "/*\n  Access-Control-Allow-Origin: *\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n");
console.log("built dist/check");
