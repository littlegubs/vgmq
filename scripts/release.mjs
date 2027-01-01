import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkbox, confirm, input, select } from '@inquirer/prompts'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const TARGETS = [
  { name: 'web', paths: ['apps/web'] },
  { name: 'api', paths: ['apps/api', 'packages/db'] },
  { name: 'infra', paths: ['infra'] },
]

export const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/

export function normalizeVersion(raw) {
  return raw.trim().replace(/^v/, '')
}

export function parseLatestVersion(tagsOutput, targetName) {
  const prefix = `${targetName}@v`
  for (const line of tagsOutput.split('\n')) {
    const tag = line.trim()
    if (!tag.startsWith(prefix)) continue
    const version = tag.slice(prefix.length)
    if (SEMVER_RE.test(version)) return version
  }
  return null
}

export function bumpVersion(current, kind) {
  const match = SEMVER_RE.exec(current ?? '0.0.0')
  if (!match) {
    throw new Error(`Invalid semver version: ${current}`)
  }
  const [, major, minor, patch] = match.map(Number)
  if (kind === 'major') return `${major + 1}.0.0`
  if (kind === 'minor') return `${major}.${minor + 1}.0`
  if (kind === 'patch') return `${major}.${minor}.${patch + 1}`
  throw new Error(`Unknown bump kind: ${kind}`)
}

export function validateVersion(raw, existingTags, targetName) {
  const version = normalizeVersion(raw)
  if (!SEMVER_RE.test(version)) {
    return 'Must be X.Y.Z (e.g. 0.26.0)'
  }
  const tag = `${targetName}@v${version}`
  if (existingTags.has(tag)) {
    return `Tag ${tag} already exists`
  }
  return true
}

function git(args) {
  return execFileSync('git', args, {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

async function main() {
  try {
    git(['fetch', 'origin', '--tags', '--quiet'])
  } catch {
    console.warn('Warning: could not fetch from origin — tag list and branch status may be stale.')
  }

  const warnings = []
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'])
  if (branch !== 'main') {
    warnings.push(`Current branch is '${branch}' (not main).`)
  }
  if (git(['status', '--porcelain'])) {
    warnings.push('Working tree has uncommitted changes (tags point to the last commit, not uncommitted files).')
  }
  try {
    const [behind, ahead] = git(['rev-list', '--left-right', '--count', 'origin/main...HEAD']).split(/\s+/).map(Number)
    if (behind > 0) warnings.push(`Local branch is ${behind} commit(s) behind origin/main.`)
    if (ahead > 0) {
      warnings.push(`Local branch has ${ahead} unpushed commit(s) (pushing tags will push those commits too).`)
    }
  } catch {
    warnings.push('Could not compare HEAD with origin/main.')
  }

  if (warnings.length > 0) {
    for (const warning of warnings) {
      console.warn(`Warning: ${warning}`)
    }
    if (!(await confirm({ message: 'Continue anyway?', default: false }))) {
      console.log('Cancelled.')
      return
    }
  }

  const existingTags = new Set(git(['tag', '-l']).split('\n').filter(Boolean))

  const choices = TARGETS.map(({ name, paths }) => {
    const latestVersion = parseLatestVersion(git(['tag', '-l', `${name}@v*`, '--sort=-v:refname']), name)
    const latestTag = latestVersion ? `${name}@v${latestVersion}` : null
    const commits = latestTag ? Number(git(['rev-list', '--count', `${latestTag}..HEAD`, '--', ...paths])) : null
    const status =
      commits === null
        ? '(no tags yet)'
        : commits === 0
          ? '(up to date)'
          : `(${commits} ${commits === 1 ? 'commit' : 'commits'})`
    return {
      name: `${name.padEnd(5)} ${(latestVersion ? `v${latestVersion}` : '—').padEnd(8)} ${status}`,
      short: name,
      value: { name, latestVersion },
      checked: commits !== null && commits > 0,
    }
  })

  const selected = await checkbox({ message: 'What has been changed?', choices, required: true })

  const tagsToCreate = []
  for (const target of selected) {
    const patch = bumpVersion(target.latestVersion, 'patch')
    const minor = bumpVersion(target.latestVersion, 'minor')
    const major = bumpVersion(target.latestVersion, 'major')

    const choice = await select({
      message: `Version for ${target.name} (current: ${target.latestVersion ? `v${target.latestVersion}` : 'none'}):`,
      choices: [
        { name: `patch  -> ${target.name}@v${patch}`, value: patch },
        { name: `minor  -> ${target.name}@v${minor}`, value: minor },
        { name: `major  -> ${target.name}@v${major}`, value: major },
        { name: 'custom -> enter version manually', value: 'custom' },
      ],
    })

    const version =
      choice === 'custom'
        ? normalizeVersion(
            await input({
              message: `${target.name} version (X.Y.Z):`,
              default: patch,
              validate: (raw) => validateVersion(raw, existingTags, target.name),
            }),
          )
        : choice

    const tag = `${target.name}@v${version}`
    if (existingTags.has(tag)) {
      throw new Error(`Tag ${tag} already exists.`)
    }
    tagsToCreate.push(tag)
  }

  console.log(`\nTarget commit: ${git(['log', '-1', '--format=%h %s'])}`)
  console.log(`Tags to create:\n${tagsToCreate.map((tag) => `  - ${tag}`).join('\n')}\n`)

  if (!(await confirm({ message: 'Create and push these tags to origin?', default: false }))) {
    console.log('Cancelled.')
    return
  }

  for (const tag of tagsToCreate) {
    git(['tag', tag])
  }

  try {
    execFileSync('git', ['push', 'origin', ...tagsToCreate], { cwd: ROOT_DIR, stdio: 'inherit' })
  } catch {
    const tagList = tagsToCreate.join(' ')
    console.error('\nFailed to push tags. Local tags were created; retry or delete them:')
    console.error(`  git push origin ${tagList}`)
    console.error(`  git tag -d ${tagList}`)
    process.exit(1)
  }

  console.log(`Pushed ${tagsToCreate.join(', ')}.`)
  if (tagsToCreate.some((tag) => tag.startsWith('infra@'))) {
    console.log(
      'Note: infra@v* runs terraform plan; run Terraform (prod) manually with action = apply from the tag to apply.',
    )
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    if (err?.name === 'ExitPromptError') {
      console.log('\nCancelled.')
      process.exit(0)
    }
    console.error(err?.message || err)
    process.exit(1)
  })
}
