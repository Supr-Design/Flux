#!/usr/bin/env bash
set -euo pipefail

tag=${1:?Expected a release tag}
if [[ ! $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  echo "Expected a version tag such as v1.1.0 or v1.1.0-rc.1" >&2
  exit 1
fi

# Work on distribution copies so version stamping cannot change the checkout.
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
output=${2:?Expected an empty output directory}
mkdir -p "$output"
output=$(cd "$output" && pwd)
if [[ -n $(ls -A "$output") ]]; then
  echo "Release output directory must be empty" >&2
  exit 1
fi

for manifest in packages/*/package.json; do
  source_dir=${manifest%/package.json}
  package_dir="$staging/${source_dir##*/}"
  mkdir -p "$package_dir"
  # npm applies the package's files list and prepack hook in the workspace.
  archive=$(npm pack "./$source_dir" --pack-destination "$staging" --silent)
  tar -xzf "$staging/$archive" -C "$package_dir" --strip-components=1
  (
    cd "$package_dir"
    node - "${tag#v}" <<'JS'
const fs = require('node:fs');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
for (const entry of [pkg.main, pkg.types, 'dist/LICENSE']) fs.accessSync(entry);
pkg.version = process.argv[2];
for (const name of Object.keys(pkg.dependencies || {})) {
  if (name.startsWith('@flux/')) pkg.dependencies[name] = pkg.version;
}
fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
JS
    npm pack --ignore-scripts --pack-destination "$output" --silent
  )
done

(cd "$output" && shasum -a 256 ./*.tgz > SHA256SUMS.txt && shasum -a 256 -c SHA256SUMS.txt)
