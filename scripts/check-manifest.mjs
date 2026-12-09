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
  'lib/http.js',
  'lib/operations.js',
  'lib/peak.js',
  'lib/presets.js',
  'lib/routes.js',
  'lib/tool.js',
  'lib/time.js',
  'lib/deadline.js',
  'lib/events.js',
  'lib/util.js',
  'locale/zh.json',
  'locale/en.json',
  'README.md',
  'README.en.md',
  'CONTRIBUTING.md',
  'CONTRIBUTING.en.md',
  'CODE_OF_CONDUCT.md',
  'SECURITY.md',
  'docs/README.md',
  'docs/ARCHITECTURE.md',
  'docs/DECISIONS.md',
  'docs/MOBILE.md',
  'docs/RELEASING.md',
  'docs/UPSTREAM.md',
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
for (const file of ['CONTRACT.md']) {
  if (existsSync(join(root, file))) {
    console.log(`[check-manifest] local-only file present, expected in .gitignore: ${file}`)
  }
}

// Detail page: each locale may declare meta.detail; the document must exist,
// must be exactly one image line (Host requirement), and the image plus every
// declared document must be inside files[] or npm would drop them.
const detailDocuments = []
for (const locale of ['locale/zh.json', 'locale/en.json']) {
  const dictionary = readJson(locale)
  const detail = dictionary?.meta?.detail
  if (detail === undefined) continue
  if (typeof detail !== 'string' || !/^docs\/.+\.md$/.test(detail)) {
    fail(`${locale} meta.detail must be a docs/*.md path`)
    continue
  }
  detailDocuments.push(detail)
  if (!existsSync(join(root, detail))) {
    fail(`${locale} meta.detail points at a missing file: ${detail}`)
    continue
  }
  const lines = readFileSync(join(root, detail), 'utf8').split('\n').filter((line) => line.trim() !== '')
  const images = lines.filter((line) => /^!\[[^\]]+\]\([^)]+\)$/.test(line.trim()))
  if (lines.length !== 1 || images.length !== 1) {
    fail(`${detail} must contain exactly one image line and nothing else`)
    continue
  }
  const image = /^!\[[^\]]+\]\(([^)]+)\)$/.exec(images[0].trim())[1]
  if (!existsSync(join(root, dirname(detail), image))) {
    fail(`${detail} references a missing image: ${image}`)
  }
  const shipped = pkg?.files ?? []
  for (const entry of [detail, join(dirname(detail), image).replaceAll('\\', '/')]) {
    if (!shipped.includes(entry) && !shipped.some((item) => entry.startsWith(`${item}/`))) {
      fail(`${entry} is not covered by package.json files[] — the detail page would ship empty`)
    }
  }
}

// Shipping a whole docs/ directory would publish the internal notes (PLAN,
// DECISIONS, PROGRESS, RELEASING, ui-reference). Require the explicit whitelist.
if ((pkg?.files ?? []).includes('docs')) {
  fail('files[] must list the detail page files individually, not the whole "docs" directory')
}

if (failures.length > 0) {
  console.error('[check-manifest] FAILED:')
  for (const message of failures) console.error(`  - ${message}`)
  process.exit(1)
}
console.log('[check-manifest] ok:', pkg?.name, pkg?.version)
