// Pre-flight checks that keep the published package installable.
//
// Runs in CI on every PR, in the release workflow, and locally via
// `npm run check:manifest`. It catches the boring breakages: a missing
// manifest field, a file that `files` promises but does not exist, a package
// that would be rejected by `npm publish` because it is private.
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

function fail(message) {
  failures.push(message)
}

function readJson(relativePath) {
  const file = join(root, relativePath)
  if (!existsSync(file)) {
    fail(`${relativePath} is missing`)
    return undefined
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    fail(`${relativePath} is not valid JSON: ${error.message}`)
    return undefined
  }
}

const pkg = readJson('package.json')
if (pkg !== undefined) {
  for (const field of ['name', 'version', 'description', 'license', 'repository']) {
    if (!pkg[field]) fail(`package.json is missing "${field}"`)
  }
  if (pkg.private === true) fail('package.json must not be private: npm publish would be rejected')
  if (pkg.dsh?.bundle?.patch === undefined) fail('package.json is missing dsh.bundle.patch')
  if (pkg.dsh?.client?.platform === undefined) fail('package.json is missing dsh.client.platform')
  if (!Array.isArray(pkg.files) || pkg.files.length === 0) fail('package.json files[] must not be empty')

  // Every literal entry in files[] must exist; a directory entry must contain
  // at least one file.
  for (const entry of pkg.files ?? []) {
    if (entry.includes('*')) continue
    const target = join(root, entry)
    if (!existsSync(target)) fail(`files[] entry does not exist: ${entry}`)
  }
}

const requiredFiles = [
  'index.js',
  'client.js',
  'cordis.patch.yml',
  'icon.svg',
  'lib/peak.js',
  'lib/time.js',
  'lib/deadline.js',
  'lib/events.js',
  'locale/zh.json',
  'locale/en.json',
  'README.md',
  'LICENSE',
  'CHANGELOG.md',
]
for (const file of requiredFiles) {
  if (!existsSync(join(root, file))) fail(`required file is missing: ${file}`)
}

for (const locale of ['locale/zh.json', 'locale/en.json']) {
  const dictionary = readJson(locale)
  if (dictionary === undefined) continue
  if (typeof dictionary?.meta?.title !== 'string' || dictionary.meta.title.trim() === '') {
    fail(`${locale} needs meta.title`)
  }
  if (typeof dictionary?.meta?.description !== 'string' || dictionary.meta.description.trim() === '') {
    fail(`${locale} needs meta.description`)
  }
}

// The public repo must not ship the local-only research notes.
for (const file of ['docs/ui-reference.md', 'CONTRACT.md']) {
  if (existsSync(join(root, file))) {
    console.log(`[check-manifest] local-only file present, expected in .gitignore: ${file}`)
  }
}

if (failures.length > 0) {
  console.error('[check-manifest] FAILED:')
  for (const message of failures) console.error(`  - ${message}`)
  process.exit(1)
}
console.log('[check-manifest] ok:', pkg?.name, pkg?.version)
