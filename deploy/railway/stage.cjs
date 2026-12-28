const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const dest = path.resolve(process.argv[3] || "railway-build");
const api = path.resolve(__dirname, "../..");
const web = path.resolve(process.argv[2] || "../frontend");
fs.mkdirSync(dest);
function stage(root, folder, pattern) {
  const files = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
  }).split("\0");
  for (const f of files) {
    if (!pattern.test(f)) continue;
    const out = path.join(dest, folder, f);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.copyFileSync(path.join(root, f), out);
  }
}
stage(
  api,
  "backend",
  /^(package(-lock)?\.json|tsconfig\.json|deploy\/seed\.cjs|(trust|listings)\/(package\.json|schema\.sql)|((trust|listings)\/)?src\/.+\.(ts|sql))$/,
);
stage(
  web,
  "frontend",
  /^(package(-lock)?\.json|tsconfig\.json|next\.config\.ts|(app|lib|components)\/.+\.(tsx?|svg|css))$/,
);
for (const f of ["Dockerfile", "launch.cjs"])
  fs.copyFileSync(path.join(__dirname, f), path.join(dest, f));
